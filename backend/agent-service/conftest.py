"""
Cô lập trạng thái tiến trình giữa các file test của agent-service.

Trước đây mỗi file test tự gán ``os.environ[...]`` và monkeypatch class (embedding giả,
tắt reindex nền) ở cấp module. Pytest import mọi file lúc collect, nên giá trị của file
import sau ghi đè file import trước và các patch rò sang file khác khi chạy chung.

Cách dùng: file test khai báo ở cấp module
  - ``TEST_ENV``: dict biến môi trường; giá trị ``None`` nghĩa là xóa biến đó.
  - ``apply_module_patches(mp)`` (tùy chọn): patch thêm bằng ``pytest.MonkeyPatch``.
Fixture bên dưới chỉ áp dụng chúng trong lúc các test của file đó chạy, khôi phục khi xong
và reset singleton RAG pipeline để file sau không dùng lại chỉ mục / embedding của file trước.
File không khai báo ``TEST_ENV`` không bị ảnh hưởng.
"""
import pytest


def _reset_rag_singletons() -> None:
    # Import muộn: không nạp app trước khi file test kịp cấu hình môi trường.
    from app.rag import pipeline
    from app.agent.response_cache import response_cache

    with pipeline._rag_pipeline_lock:
        pipeline._rag_pipeline_instance = None
    response_cache.invalidate(reason="pytest_module_reset")


@pytest.fixture(autouse=True)
def _admin_core_check_offline(monkeypatch):
    """Test không có Core: coi admin có vé hợp lệ là còn hoạt động (test riêng của admin_access tự patch lại)."""
    from app.agent import admin_access

    admin_access.clear_cache()
    monkeypatch.setattr(admin_access, "fetch_admin_status", lambda header: True)
    yield
    admin_access.clear_cache()


@pytest.fixture(autouse=True)
def _reset_response_cache_per_test():
    """Đảm bảo các unit test độc lập không bị ảnh hưởng chéo bởi PHI-Safe Response Cache."""
    from app.agent.response_cache import response_cache

    from app.agent.auth import tts_limiter, user_limiter

    response_cache.invalidate(reason="pytest_test_setup")
    user_limiter.reset_for_test()
    tts_limiter.reset_for_test()
    from app.agent.tts import audio_cache, voice_health

    audio_cache.clear()
    from app.agent.follow_up import offered_memory

    offered_memory.clear()
    voice_health.clear()
    yield
    response_cache.invalidate(reason="pytest_test_teardown")


def apply_module_test_env(module, mp: pytest.MonkeyPatch) -> None:
    """Áp ``TEST_ENV`` và ``apply_module_patches`` của ``module`` lên ``mp``."""
    for key, value in module.TEST_ENV.items():
        if value is None:
            mp.delenv(key, raising=False)
        else:
            mp.setenv(key, value)
    patcher = getattr(module, "apply_module_patches", None)
    if patcher is not None:
        patcher(mp)
    _reset_rag_singletons()


@pytest.fixture(scope="module", autouse=True)
def _module_isolated_env(request):
    module = request.module
    if getattr(module, "TEST_ENV", None) is None:
        yield
        return
    with pytest.MonkeyPatch.context() as mp:
        apply_module_test_env(module, mp)
        yield
    _reset_rag_singletons()


# ---------------------------------------------------------------------------
# TASK-41: cho test cũ (chỉ giả lập call_react_turn) chạy được qua đường stream thật.
# Chạy toàn bộ suite thêm một lượt với AGENT_REAL_STREAMING=true để mọi chốt chặn
# được kiểm qua bộ lọc từng đoạn, không chỉ qua nhánh replay.
# ---------------------------------------------------------------------------
STREAM_TEST_CHUNK_CHARS = 7


def _install_stream_test_adapter() -> None:
    from types import SimpleNamespace
    from unittest.mock import Mock

    from app.agent.gemini_client import GeminiAgentClient

    original_stream = GeminiAgentClient.stream_react_turn
    if getattr(original_stream, "_lavi_test_adapter", False):
        return

    def adapted_stream(self, contents, tools_declarations=None, system_instruction=None, temperature=None, tool_choice=None):
        # Chỉ chuyển hướng khi test đã giả lập call_react_turn; mọi trường hợp khác (kể cả khóa thật)
        # dùng hàm gốc, để không bao giờ vô tình gọi Gemini thật từ test.
        if not isinstance(self.__dict__.get("call_react_turn"), Mock):
            yield from original_stream(self, contents, tools_declarations, system_instruction, temperature, tool_choice)
            return

        resp = self.call_react_turn(
            contents=contents,
            tools_declarations=tools_declarations,
            system_instruction=system_instruction,
            **({"tool_choice": tool_choice} if tool_choice is not None else {}),
        )
        usage = getattr(resp, "usage_metadata", None)
        cands = getattr(resp, "candidates", None) or []
        content = cands[0].content if cands else None
        parts = list(getattr(content, "parts", None) or []) if content is not None else []
        if not parts:
            yield SimpleNamespace(candidates=[], usage_metadata=usage)
            return
        if any(getattr(p, "function_call", None) for p in parts):
            # Lượt gọi tool: Gemini trả nguyên khối, giữ đúng đối tượng Content (thought_signature)
            yield SimpleNamespace(candidates=[SimpleNamespace(content=content)], usage_metadata=usage)
            return
        pieces = []
        for part in parts:
            text = getattr(part, "text", None)
            if not isinstance(text, str):
                pieces.append(part)
                continue
            for i in range(0, len(text), STREAM_TEST_CHUNK_CHARS):
                pieces.append(SimpleNamespace(text=text[i:i + STREAM_TEST_CHUNK_CHARS], function_call=None))
        for idx, piece in enumerate(pieces):
            yield SimpleNamespace(
                candidates=[SimpleNamespace(content=SimpleNamespace(role="model", parts=[piece]))],
                usage_metadata=usage if idx == len(pieces) - 1 else None,
            )

    adapted_stream._lavi_test_adapter = True
    GeminiAgentClient.stream_react_turn = adapted_stream


@pytest.fixture(scope="session", autouse=True)
def _stream_test_adapter():
    _install_stream_test_adapter()
    yield


@pytest.fixture(autouse=True)
def _no_real_care_plan_list(monkeypatch):
    """
    B2: lượt chat của người đã đăng nhập mà chưa chọn kế hoạch sẽ hỏi Core danh sách kế hoạch để tự gắn.
    Ngoài Docker, tên máy core-api mất vài giây mới báo lỗi DNS, nên test không gọi mạng thật:
    mặc định coi như không đọc được danh sách. Test cần danh sách thì tự patch lại.
    """
    from app.mcp.client import CoreApiClient

    monkeypatch.setattr(CoreApiClient, "list_active_care_plans_quick", lambda self, user_id: None)
    yield


@pytest.fixture(autouse=True)
def _no_real_store_phi(monkeypatch):
    """UAT3-12: câu trả lời dự phòng hỏi Core số ngày cách ly; trong test không gọi mạng thật (lỗi DNS mất vài giây)."""
    from app.agent import resilience

    monkeypatch.setattr(resilience, "_core_phi_lookup", lambda disease_code: {})
    yield
