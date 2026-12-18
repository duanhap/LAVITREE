"""Tóm tắt giám sát trả kèm bảng giá đang dùng để UI hiện căn cứ tính chi phí."""
from app.observability.metrics import compute_observability_summary


def _summary(prices):
    return compute_observability_summary([], 24, "v1", "gemini-3.5-flash-lite", prices=prices)


def test_pricing_echoed_when_configured():
    s = _summary({"input": 0.30, "output": 2.50, "cached": 0.03})
    assert s["pricing"] == {"input_per_1m_usd": 0.30, "output_per_1m_usd": 2.50, "cached_per_1m_usd": 0.03}
    assert s["active_model"] == "gemini-3.5-flash-lite"


def test_pricing_none_when_not_configured():
    assert _summary(None)["pricing"] is None
