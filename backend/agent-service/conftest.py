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
def _reset_response_cache_per_test():
    """Đảm bảo các unit test độc lập không bị ảnh hưởng chéo bởi PHI-Safe Response Cache."""
    from app.agent.response_cache import response_cache

    response_cache.invalidate(reason="pytest_test_setup")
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
