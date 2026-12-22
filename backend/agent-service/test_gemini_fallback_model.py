"""Model chính hỏng thì gọi model dự phòng trước khi rơi về câu soạn sẵn."""
from types import SimpleNamespace

import pytest

from app.agent.gemini_client import GeminiAgentClient

MAIN, BACKUP = "gemini-main", "gemini-backup"


class _ApiError(Exception):
    def __init__(self, code):
        super().__init__(f"{code} error")
        self.code = code


class _Models:
    def __init__(self, failures):
        self.failures = {model: list(errors) for model, errors in failures.items()}
        self.calls = []

    def _hit(self, model, config):
        self.calls.append(model)
        self.config = config
        queue = self.failures.get(model)
        if queue:
            raise queue.pop(0)

    def generate_content(self, model, contents, config):
        self._hit(model, config)
        return SimpleNamespace(model_version=model)

    def generate_content_stream(self, model, contents, config):
        self._hit(model, config)
        yield SimpleNamespace(model_version=model)


def _client(failures, fallback=BACKUP):
    client = GeminiAgentClient(api_key="test", model_name=MAIN, fallback_model=fallback, sleep_fn=lambda _s: None)
    models = _Models(failures)
    client._client = SimpleNamespace(models=models)
    return client, models


def _ask(client, streaming):
    if streaming:
        return list(client.stream_react_turn(contents=["hỏi"]))[0]
    return client.call_react_turn(contents=["hỏi"])


@pytest.fixture(params=[False, True], ids=["mot_lan", "stream"])
def streaming(request):
    return request.param


def test_overloaded_main_retries_once_then_uses_backup(streaming):
    client, models = _client({MAIN: [_ApiError(503)] * 5})
    assert _ask(client, streaming).model_version == BACKUP
    assert models.calls == [MAIN, MAIN, BACKUP]
    assert models.config.http_options.timeout == 15_000


@pytest.mark.parametrize("code", [429, 404])
def test_quota_or_retired_model_switches_at_once(streaming, code):
    client, models = _client({MAIN: [_ApiError(code)] * 5})
    _ask(client, streaming)
    assert models.calls == [MAIN, BACKUP]


@pytest.mark.parametrize("error", [_ApiError(400), _ApiError(403), TimeoutError("timed out")])
def test_errors_the_backup_cannot_fix_are_raised(streaming, error):
    client, models = _client({MAIN: [error]})
    with pytest.raises(type(error)):
        _ask(client, streaming)
    assert models.calls == [MAIN]


def test_backup_failure_is_raised_without_looping(streaming):
    client, models = _client({MAIN: [_ApiError(429)], BACKUP: [_ApiError(503)] * 5})
    with pytest.raises(_ApiError):
        _ask(client, streaming)
    assert models.calls == [MAIN, BACKUP]


@pytest.mark.parametrize("fallback", ["", "off", MAIN])
def test_without_backup_main_keeps_all_retries(streaming, fallback):
    client, models = _client({MAIN: [_ApiError(503)] * 5}, fallback=fallback)
    with pytest.raises(_ApiError):
        _ask(client, streaming)
    assert models.calls == [MAIN] * 3


def test_stream_broken_after_first_chunk_does_not_switch():
    client, models = _client({})

    def broken(model, contents, config):
        models.calls.append(model)
        yield SimpleNamespace(model_version=model)
        raise _ApiError(503)

    models.generate_content_stream = broken
    with pytest.raises(_ApiError):
        list(client.stream_react_turn(contents=["hỏi"]))
    assert models.calls == [MAIN]


def test_model_version_picks_the_longest_match():
    client = GeminiAgentClient(api_key="test", model_name="gemini-x-flash-lite", fallback_model="gemini-x-flash")
    assert client.is_fallback_version("gemini-x-flash-001")
    assert not client.is_fallback_version("gemini-x-flash-lite")
    assert not client.is_fallback_version(None)
