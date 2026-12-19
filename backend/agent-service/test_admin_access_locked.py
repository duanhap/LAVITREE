"""Admin bị khóa / hạ quyền không đọc được dữ liệu quan sát dù vé JWT còn hạn."""
import httpx
import pytest
from fastapi import HTTPException
from starlette.requests import Request

from app.agent import admin_access


class _Resp:
    def __init__(self, code, body=None):
        self.status_code = code
        self._body = body or {}

    def json(self):
        return self._body


@pytest.mark.parametrize(
    "code,body,expected",
    [
        (200, {"role": "ADMIN"}, True),
        (200, {"role": "FARMER"}, False),
        (401, None, False),
        (404, None, False),
        (500, None, None),
    ],
)
def test_fetch_status_maps_core_answer(monkeypatch, code, body, expected):
    monkeypatch.setattr(httpx, "get", lambda *a, **k: _Resp(code, body))
    assert admin_access._fetch_from_core("Bearer x") is expected


def test_network_error_is_unknown_and_not_cached(monkeypatch):
    calls = []

    def boom(header):
        calls.append(header)
        return None

    monkeypatch.setattr(admin_access, "fetch_admin_status", boom)
    assert admin_access.admin_still_active("Bearer a") is None
    assert admin_access.admin_still_active("Bearer a") is None
    assert len(calls) == 2


def test_answer_is_cached_per_token(monkeypatch):
    calls = []

    def fake(header):
        calls.append(header)
        return header.endswith("ok")

    monkeypatch.setattr(admin_access, "fetch_admin_status", fake)
    assert admin_access.admin_still_active("Bearer ok") is True
    assert admin_access.admin_still_active("Bearer ok") is True
    assert admin_access.admin_still_active("Bearer locked") is False
    assert calls == ["Bearer ok", "Bearer locked"]


def _request(token):
    return Request({"type": "http", "headers": [(b"authorization", f"Bearer {token}".encode())]})


def test_locked_admin_gets_403_and_core_down_gets_503(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "get_user_context", lambda req: type("U", (), {"role": "ADMIN"})())
    monkeypatch.setattr(admin_access, "fetch_admin_status", lambda h: False)
    with pytest.raises(HTTPException) as e:
        main.require_admin_or_internal(_request("t1"))
    assert e.value.status_code == 403

    admin_access.clear_cache()
    monkeypatch.setattr(admin_access, "fetch_admin_status", lambda h: None)
    with pytest.raises(HTTPException) as e:
        main.require_admin_or_internal(_request("t2"))
    assert e.value.status_code == 503

    monkeypatch.setattr(admin_access, "fetch_admin_status", lambda h: True)
    assert main.require_admin_or_internal(_request("t3")) is True
