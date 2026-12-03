"""
Core giả chỉ đọc cho bộ đo: kho thuốc lấy từ sample_treatment_seed.json, thời tiết cố định.
Dùng khi không có Core thật, để câu hỏi về thuốc không rơi hết về phác đồ offline.
Kết quả phải ghi rõ là đo với dữ liệu seed, không phải kho thật.
"""

from __future__ import annotations

import contextlib
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Iterator, List, Optional
from urllib.parse import parse_qs, urlparse

SEED_PATH = os.path.normpath(os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "..", "core-api", "seed", "sample_treatment_seed.json"
))
STUB_NOTE = (
    "Core was a read-only stub: medicines from sample_treatment_seed.json only, fixed weather, fallback banned list."
)


def _medicines(disease_code: str) -> List[Dict[str, Any]]:
    with open(SEED_PATH, "r", encoding="utf-8") as f:
        seed = json.load(f)
    if seed["disease_code"] != disease_code:
        return []
    return [
        {"id": i, "unit": "Gói", **product}
        for i, product in enumerate(seed["products"], start=1)
        if product.get("is_allowed")
    ]


def response_for(path: str, query: Dict[str, List[str]]) -> Optional[Any]:
    if path == "/api/v1/medicines/search":
        items = _medicines(query.get("diseaseCode", [""])[0])
        return {"total": len(items), "items": items, "is_fallback": False}
    if path == "/api/v1/weather":
        return {
            "location": query.get("location", [""])[0], "temperature_c": 27.0, "humidity_percent": 75,
            "rainfall_probability_percent": 20, "rainfall_mm": 0.0, "is_rain": False, "risk_level": "LOW",
            "recommendation": "Thời tiết mô phỏng, không mưa.", "is_simulated": True,
            "forecast_hours": int(query.get("forecastHours", ["12"])[0]), "cached_at": "2026-01-01T00:00:00Z",
        }
    if path == "/api/v1/knowledge/images":
        return []
    return None


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        url = urlparse(self.path)
        body = response_for(url.path, parse_qs(url.query))
        raw = json.dumps(body if body is not None else {"detail": "not found"}).encode()
        self.send_response(200 if body is not None else 404)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *_args: Any) -> None:
        pass


@contextlib.contextmanager
def stub_core() -> Iterator[str]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    saved = os.environ.get("CORE_API_URL")
    os.environ["CORE_API_URL"] = f"http://127.0.0.1:{server.server_port}"
    try:
        yield os.environ["CORE_API_URL"]
    finally:
        if saved is None:
            os.environ.pop("CORE_API_URL", None)
        else:
            os.environ["CORE_API_URL"] = saved
        server.shutdown()
        server.server_close()
