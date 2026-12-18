"""
Admin bị khóa (hoặc bị hạ quyền) không được đọc dữ liệu quan sát nữa.

JWT sống 7 ngày và agent-service chỉ kiểm chữ ký, nên một admin đã bị khóa vẫn cầm vé cũ đọc được
trace (có câu hỏi của nông dân) tới khi vé hết hạn. Ở đây hỏi lại Core (GET /api/v1/auth/me bằng chính vé đó):
Core từ chối tài khoản đã khóa/xóa và vé có quyền khác quyền hiện tại. Kết quả nhớ 30 giây theo từng vé,
cùng nhịp với TokenRevocationCheck của Core. Core không trả lời thì từ chối (thà chặn nhầm admin thật vài giây
còn hơn để lộ dữ liệu).
"""
import hashlib
import logging
import os
import threading
import time
from typing import Dict, Optional, Tuple

import httpx

logger = logging.getLogger("agent.admin_access")

CACHE_SECONDS = 30
FETCH_TIMEOUT_SECONDS = 3.0
_MAX_ENTRIES = 512

_lock = threading.Lock()
_cache: Dict[str, Tuple[float, bool]] = {}


def _fetch_from_core(auth_header: str) -> Optional[bool]:
    """True: còn là admin đang hoạt động. False: Core từ chối. None: không hỏi được Core."""
    base = (os.environ.get("CORE_API_URL") or "http://core-api:8080").rstrip("/")
    try:
        resp = httpx.get(f"{base}/api/v1/auth/me", headers={"Authorization": auth_header}, timeout=FETCH_TIMEOUT_SECONDS)
    except httpx.HTTPError as e:
        logger.warning(f"Không hỏi được Core về quyền admin ({type(e).__name__})")
        return None
    if resp.status_code in (401, 403, 404):
        return False
    if resp.status_code != 200:
        logger.warning(f"Core /auth/me trả HTTP {resp.status_code}")
        return None
    try:
        role = str(resp.json().get("role") or "").upper()
    except (ValueError, AttributeError):
        return None
    return role == "ADMIN"


# Tách tên để test thay được phần gọi mạng mà vẫn thử được hàm thật
fetch_admin_status = _fetch_from_core


def admin_still_active(auth_header: str) -> Optional[bool]:
    key = hashlib.sha256(auth_header.encode("utf-8")).hexdigest()
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
    result = fetch_admin_status(auth_header)
    if result is None:
        return None  # không nhớ lỗi mạng: lần sau hỏi lại
    with _lock:
        if len(_cache) >= _MAX_ENTRIES:
            _cache.clear()
        _cache[key] = (now + CACHE_SECONDS, result)
    return result


def clear_cache() -> None:
    with _lock:
        _cache.clear()
