"""loi-code 15 + 08: hết lượt trả 429 có header X-Lavi-Quota để web báo đúng; tài khoản có hạn mức ngày."""
import pytest
from fastapi import HTTPException

from app.agent import auth
from app.agent.auth import GuestRateLimiter, UserContext, enforce_guest_quota


def ctx(**kw):
    base = dict(user_id=None, email=None, role="GUEST", is_guest=True, client_ip="10.0.0.9")
    base.update(kw)
    return UserContext(**base)


def test_guest_quota_429_has_header(monkeypatch):
    monkeypatch.setattr(auth, "guest_limiter", GuestRateLimiter(limit=2))
    enforce_guest_quota(ctx()); enforce_guest_quota(ctx())
    with pytest.raises(HTTPException) as e:
        enforce_guest_quota(ctx())
    assert e.value.status_code == 429
    assert e.value.headers == {"X-Lavi-Quota": "guest-daily"}
    assert "đăng nhập" in e.value.detail


def test_user_daily_quota(monkeypatch):
    monkeypatch.setattr(auth, "user_limiter", GuestRateLimiter(limit=3, quota_kind="user-daily"))
    farmer = ctx(user_id="u1", role="FARMER", is_guest=False)
    for _ in range(3):
        enforce_guest_quota(farmer)
    with pytest.raises(HTTPException) as e:
        enforce_guest_quota(farmer)
    assert e.value.headers == {"X-Lavi-Quota": "user-daily"}
    assert "Ngày mai" in e.value.detail
    # Người khác và cùng IP vẫn hỏi được: đếm theo tài khoản, không theo IP
    enforce_guest_quota(ctx(user_id="u2", role="FARMER", is_guest=False))


def test_admin_expert_exempt_and_zero_disables(monkeypatch):
    monkeypatch.setattr(auth, "user_limiter", GuestRateLimiter(limit=1, quota_kind="user-daily"))
    for role in ("ADMIN", "EXPERT", "admin"):
        for _ in range(3):
            enforce_guest_quota(ctx(user_id="a", role=role, is_guest=False))
    monkeypatch.setattr(auth, "user_limiter", GuestRateLimiter(limit=0, quota_kind="user-daily"))
    for _ in range(5):
        enforce_guest_quota(ctx(user_id="u9", role="FARMER", is_guest=False))


def test_default_user_limit_is_generous():
    assert auth.USER_DAILY_LIMIT >= 100
