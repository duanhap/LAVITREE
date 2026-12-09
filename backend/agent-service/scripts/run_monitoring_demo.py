"""
Chạy agent-service CHỈ ĐỂ XEM tab "Giám sát" với trace seed (TASK-43), ở local.

- Không nạp model embedding, không chạy reindex RAG (giống cách test làm), nên khởi động nhanh và
  không cần DB tri thức. Chat thật vẫn gọi được nhưng RAG trả rỗng: KHÔNG dùng cho việc khác.
- `AGENT_DATA_DIR` bắt buộc và phải qua cùng chốt an toàn với `seed_fake_traces.py`
  (từ chối data thật trong repo, volume `agent_data`, biến môi trường production).
- Đơn giá Gemini để demo chi phí chỉ đặt bằng biến môi trường của tiến trình này, không ghi vào file.

Ví dụ (PowerShell):
    $env:AGENT_DATA_DIR = "$env:TEMP\\lavitree-seed"
    $env:JWT_SECRET_KEY = "<khóa JWT local, trùng với Core local>"
    $env:INTERNAL_API_SECRET = "<khóa nội bộ local>"
    python scripts/run_monitoring_demo.py --port 18011
"""

from __future__ import annotations

import argparse
import os
import sys
from unittest.mock import MagicMock

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.normpath(os.path.join(SCRIPT_DIR, ".."))
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from seed_fake_traces import SeedRefused, ensure_safe_target  # noqa: E402


def _utf8_console() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def main(argv=None) -> int:
    _utf8_console()
    parser = argparse.ArgumentParser(description="Agent-service chỉ để xem dashboard giám sát với trace seed.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18011)
    args = parser.parse_args(argv)

    try:
        data_dir = ensure_safe_target(os.getenv("AGENT_DATA_DIR"))
    except SeedRefused as exc:
        print(f"[run_monitoring_demo] TỪ CHỐI: {exc}", file=sys.stderr)
        return 2
    os.environ["AGENT_DATA_DIR"] = data_dir
    os.environ.setdefault("RAG_DATA_DIR", os.path.join(data_dir, "rag"))
    os.environ.setdefault("TRACE_EXPORT_DIR", data_dir)
    os.environ.setdefault("PERSISTENT_MEMORY_ENABLED", "false")
    os.environ.pop("AGENT_DB_URL", None)

    from app.rag.reindex_worker import ReindexCoordinator
    from app.rag.vector_retriever import MultilingualEmbeddingFunction

    def _fast_init_model(self):
        self.model = MagicMock()
        self.dimension = 1024

    ReindexCoordinator.request = lambda self: None
    MultilingualEmbeddingFunction._init_model = _fast_init_model
    MultilingualEmbeddingFunction.name = lambda self: "multilingual_bge_m3"
    MultilingualEmbeddingFunction.__call__ = lambda self, input: [[0.01] * 1024 for _ in input]

    import uvicorn
    from app.main import app

    print(f"[run_monitoring_demo] AGENT_DATA_DIR={data_dir} (dữ liệu seed GIẢ) · http://{args.host}:{args.port}")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
    return 0


if __name__ == "__main__":
    sys.exit(main())
