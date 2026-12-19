"""
Tạo trace GIẢ để demo tab "Giám sát" (TASK-43). CHỈ dùng ở local.

- Ghi vào một thư mục tạm (`--base-dir` hoặc `AGENT_DATA_DIR`), file `<dir>/observability/traces.db`.
- TỪ CHỐI chạy nếu:
  * không chỉ định thư mục (tránh rơi về `app/data` mặc định);
  * thư mục trỏ vào data thật của repo (`backend/agent-service/app/data`), đường dẫn volume
    trong container (`/app/app/data`) hoặc có chữ `agent_data` (tên volume Docker);
  * có biến môi trường production (`ENVIRONMENT`, `APP_ENV`, `ASPNETCORE_ENVIRONMENT`,
    `NODE_ENV`, `AGENT_ENV` = production/prod);
  * `traces.db` ở đó đã có trace KHÔNG phải `prompt_version="seed-demo"`.
- Mọi trace giả có `prompt_version="seed-demo"` để không lẫn với trace thật.
- Số liệu sinh ra là GIẢ, không được ghi vào báo cáo như số thật.

Dữ liệu: ~30 ngày, nhịp ngày/đêm theo giờ Việt Nam, nhiều tool, có cache hit, offline, PHI-blocked,
một sự cố cũ (12 ngày trước) và một "sự cố" dựng sẵn ngay trước thời điểm chạy (khoảng 20 phút,
P95 vọt ~9 s, 25% offline) để banner cảnh báo hiện.

Ví dụ:
    python scripts/seed_fake_traces.py --base-dir "%TEMP%\\lavitree-seed" --reset
"""

from __future__ import annotations

import argparse
import math
import os
import random
import sqlite3
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.normpath(os.path.join(SCRIPT_DIR, ".."))
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

SEED_PROMPT_VERSION = "seed-demo"
SEED_MODEL_NAME = "seed-demo-model"
REAL_DATA_DIR = os.path.normpath(os.path.join(SERVICE_DIR, "app", "data"))
_PRODUCTION_ENV_VARS = ("ENVIRONMENT", "APP_ENV", "ASPNETCORE_ENVIRONMENT", "NODE_ENV", "AGENT_ENV")
_VN_OFFSET = 7 * 3600


class SeedRefused(RuntimeError):
    """Từ chối ghi vì đích có thể là dữ liệu thật."""


def _norm(path: str) -> str:
    return os.path.normcase(os.path.normpath(os.path.abspath(path)))


def ensure_safe_target(base_dir: Optional[str], env: Optional[Dict[str, str]] = None) -> str:
    """Kiểm tra đích ghi; trả đường dẫn tuyệt đối hoặc ném `SeedRefused`."""
    env = dict(os.environ if env is None else env)
    for name in _PRODUCTION_ENV_VARS:
        if (env.get(name) or "").strip().lower() in ("production", "prod"):
            raise SeedRefused(f"Đang có biến môi trường production ({name}). Không seed dữ liệu giả.")

    if not base_dir or not base_dir.strip():
        raise SeedRefused("Phải chỉ định --base-dir hoặc AGENT_DATA_DIR trỏ vào một thư mục tạm.")

    target = _norm(base_dir)
    real = _norm(REAL_DATA_DIR)
    if target == real or target.startswith(real + os.sep):
        raise SeedRefused(f"Đích trỏ vào data thật của agent-service ({REAL_DATA_DIR}).")
    raw_lower = base_dir.replace("\\", "/").lower()
    if "agent_data" in raw_lower or raw_lower.rstrip("/").startswith("/app/app/data"):
        raise SeedRefused("Đích giống volume Docker `agent_data` / `/app/app/data`. Không seed vào volume thật.")

    db_path = os.path.join(target, "observability", "traces.db")
    if os.path.exists(db_path):
        conn = sqlite3.connect(db_path)
        try:
            row = conn.execute(
                "SELECT COUNT(*) FROM agent_traces WHERE prompt_version != ?", (SEED_PROMPT_VERSION,)
            ).fetchone()
        except sqlite3.Error:
            row = (0,)
        finally:
            conn.close()
        if row and row[0]:
            raise SeedRefused(f"{db_path} đã có {row[0]} trace không phải seed-demo. Không ghi đè dữ liệu thật.")
    return target


# --------------------------------------------------------------------------- sinh dữ liệu

TOOLS = {
    # tên tool: (trung vị ms, độ lệch log, xác suất được gọi)
    "lookup_disease_knowledge": (620.0, 0.45, 0.55),
    "check_weather_risk": (340.0, 0.5, 0.30),
    "query_pesticide_store": (260.0, 0.4, 0.28),
    "verify_phi_safety": (130.0, 0.35, 0.22),
    "lookup_farmer_history": (210.0, 0.4, 0.12),
}
# Câu hỏi đi kèm đúng mã bệnh và đúng cây (không để "lúa đốm nâu" gắn mã bệnh cà chua).
# Câu hỏi chung (thời tiết, thời gian cách ly) không gắn mã bệnh.
SCENARIOS = [
    ("Lá cà chua có vết úng nước màu nâu xám, là bệnh gì?", "Tomato___Late_blight"),
    ("Thuốc sinh học nào trị mốc sương cà chua?", "Tomato___Late_blight"),
    ("Liều pha thuốc trị đốm vòng cà chua cho bình 16 lít?", "Tomato___Early_blight"),
    ("Lá cà chua già có đốm tròn viền vàng, vòng đồng tâm, xử lý sao?", "Tomato___Early_blight"),
    ("Mặt dưới lá cà chua có lớp mốc xanh ô liu, là bệnh gì?", "Tomato___Leaf_Mold"),
    ("Cửa hàng còn thuốc trị sương mai khoai tây không?", "Potato___Late_blight"),
    ("Khoai tây bị cháy lá sau mấy ngày mưa, phun gì?", "Potato___Late_blight"),
    ("Ruộng ngô bị gỉ sắt, xử lý thế nào?", "Corn___Common_rust"),
    ("Lúa bị đốm nâu có lây không?", "Rice___Brown_spot"),
    ("Hôm nay ở Hà Nam có mưa không, có nên phun thuốc?", None),
    ("Còn 5 ngày thu hoạch thì dùng thuốc gì an toàn?", None),
]
DISEASES = sorted({code for _, code in SCENARIOS if code})
# Tỷ lệ stream_final_mismatch khi stream thật bật: dữ liệu thật quan sát khoảng 30–45%.
STREAM_MISMATCH_RATE = 0.38


def _hour_weight(vn_hour: int) -> float:
    """Nhịp ngày/đêm: đêm rất thấp, cao điểm sáng sớm và chiều."""
    if vn_hour < 5:
        return 0.08
    if vn_hour < 6:
        return 0.35
    if vn_hour < 10:
        return 1.6
    if vn_hour < 12:
        return 1.0
    if vn_hour < 14:
        return 0.55
    if vn_hour < 16:
        return 0.9
    if vn_hour < 20:
        return 1.4
    if vn_hour < 22:
        return 0.6
    return 0.2


def _lognormal(rng: random.Random, median: float, sigma: float) -> float:
    return median * math.exp(rng.gauss(0.0, sigma))


def _make_record(
    rng: random.Random,
    epoch: float,
    now: float,
    kind: str,
    latency_factor: float = 1.0,
) -> Dict[str, Any]:
    trace_id = f"seed-{uuid.UUID(int=rng.getrandbits(128)).hex[:20]}"
    query, disease = rng.choice(SCENARIOS)
    record: Dict[str, Any] = {
        "trace_id": trace_id,
        "conversation_id": f"seed-conv-{rng.randint(1, 900)}",
        "timestamp": datetime.fromtimestamp(epoch, tz=timezone.utc).isoformat(),
        "created_epoch": epoch,
        "query": query,
        "disease_code": disease,
        "prompt_version": SEED_PROMPT_VERSION,
        "model_name": SEED_MODEL_NAME,
        "cache_hit": False,
        "is_offline_fallback": False,
        "guardrail_triggered": None,
        "error_code": None,
        "tools_called": [],
        "tool_durations": [],
        "steps": [],
        "waterfall_steps": [],
        "safety_audit": {"seed_demo": True},
    }
    # Stream thật coi như bật từ 7 ngày trước: trace cũ hơn không có cờ (NULL), đúng như dữ liệu thật
    stream_known = epoch >= now - 7 * 86400

    if kind == "cache":
        dur = rng.uniform(35.0, 160.0)
        record.update(
            cache_hit=True, ttft_ms=round(dur, 2), total_duration_ms=round(dur, 2),
            input_tokens=0, output_tokens=0, total_tokens=0,
            waterfall_steps=[{"phase": "Guardrail_phi_safe_response_cache", "type": "guardrail_check", "duration_ms": round(dur, 2)}],
        )
        return record

    if kind == "offline":
        code = rng.choices(
            ["GEMINI_UPSTREAM_ERROR", "CIRCUIT_OPEN_OR_UNAVAILABLE", "MCP_CHECK_WEATHER_RISK_FAILED", "MCP_QUERY_PESTICIDE_STORE_FAILED"],
            weights=[5, 3, 1, 1],
        )[0]
        dur = rng.uniform(350.0, 1400.0) * latency_factor
        tool_durations = []
        if code.startswith("MCP_"):
            tool = code[4:-7].lower()
            tool_durations = [{"tool": tool, "duration_ms": round(rng.uniform(2500.0, 6000.0), 2)}]
            record["tools_called"] = [tool]
            dur += tool_durations[0]["duration_ms"]
        record.update(
            is_offline_fallback=True, error_code=code, ttft_ms=round(dur, 2), total_duration_ms=round(dur, 2),
            input_tokens=None, output_tokens=None, total_tokens=None, tool_durations=tool_durations,
            waterfall_steps=[{"phase": "Guardrail_circuit_breaker_resilience", "type": "guardrail_check", "duration_ms": round(dur, 2)}],
        )
        return record

    # Lượt đi qua Gemini thật (có thể kèm tool)
    tools = [name for name, (_, _, prob) in TOOLS.items() if rng.random() < prob][:3]
    tool_durations = [
        {"tool": t, "duration_ms": round(_lognormal(rng, TOOLS[t][0], TOOLS[t][1]) * latency_factor, 2)} for t in tools
    ]
    ttft = _lognormal(rng, 850.0, 0.35) * latency_factor
    turns = 1 + (1 if tools else 0)
    llm_time = ttft + sum(_lognormal(rng, 650.0, 0.35) * latency_factor for _ in range(turns - 1))
    generation = _lognormal(rng, 420.0, 0.4)
    total = llm_time + sum(t["duration_ms"] for t in tool_durations) + generation
    in_tok = sum(rng.randint(1800, 4200) for _ in range(turns))
    cached = int(in_tok * rng.uniform(0.3, 0.6)) if rng.random() < 0.45 else 0
    out_tok = rng.randint(140, 520)
    thoughts = rng.randint(0, 120) if rng.random() < 0.5 else 0

    waterfall = [{"phase": "Thought_1", "type": "thought", "duration_ms": round(ttft, 2)}]
    for t in tool_durations:
        waterfall.append({"phase": f"Tool_{t['tool']}", "type": "action", "duration_ms": t["duration_ms"]})
    waterfall.append({"phase": "Final_Answer", "type": "final_answer", "duration_ms": round(total - ttft - sum(t["duration_ms"] for t in tool_durations), 2)})

    record.update(
        # Nông dân thấy chữ đầu tiên sau khi các lượt gọi công cụ xong, không phải ngay ở lượt đầu
        ttft_ms=round(total - generation, 2), total_duration_ms=round(total, 2),
        input_tokens=in_tok, output_tokens=out_tok, total_tokens=in_tok + out_tok + thoughts,
        cached_tokens=cached or None, thoughts_tokens=thoughts or None,
        tools_called=tools, tool_durations=tool_durations, waterfall_steps=waterfall,
        stream_final_mismatch=(rng.random() < STREAM_MISMATCH_RATE) if stream_known else None,
    )
    if kind == "phi":
        record["guardrail_triggered"] = "phi_safety_guardrail"
    return record


INCIDENT_MODES = ("full", "latency", "none")


def generate_fake_traces(
    now: float, days: int = 30, count: int = 4500, seed: int = 43, incident: str = "full"
) -> List[Dict[str, Any]]:
    """`incident`: full = sự cố 4 cảnh báo (mặc định); latency = chỉ P95 chậm (1 cảnh báo); none = không sự cố."""
    if incident not in INCIDENT_MODES:
        raise ValueError(f"incident phải là một trong {INCIDENT_MODES}")
    rng = random.Random(seed)
    start = now - days * 86400 + 3600  # chừa 1 giờ để không bị retention 30 ngày cắt
    hours = int((now - start) // 3600)
    weights = []
    for h in range(hours):
        epoch = start + h * 3600
        vn_hour = int(((epoch + _VN_OFFSET) % 86400) // 3600)
        day_idx = int((epoch + _VN_OFFSET) // 86400)
        weekly = 1.0 + 0.2 * math.sin(day_idx * 2 * math.pi / 7)
        growth = 0.75 + 0.5 * (h / max(1, hours))  # lưu lượng tăng dần theo tháng
        weights.append(_hour_weight(vn_hour) * weekly * growth)
    incident_count = 44
    baseline = count - incident_count
    total_w = sum(weights)

    old_incident_start = now - 12 * 86400 - 5 * 3600  # sự cố cũ: 1 giờ Gemini 429
    records: List[Dict[str, Any]] = []
    for h, w in enumerate(weights):
        expected = baseline * w / total_w
        n = int(expected) + (1 if rng.random() < expected - int(expected) else 0)
        for _ in range(n):
            epoch = start + h * 3600 + rng.uniform(0, 3600)
            if epoch >= now - 25 * 60:
                continue  # 25 phút cuối dành cho kịch bản sự cố
            in_old_incident = old_incident_start <= epoch < old_incident_start + 3600
            roll = rng.random()
            if in_old_incident and roll < 0.4:
                kind = "offline"
            elif roll < 0.003:
                kind = "offline"
            elif roll < 0.13:
                kind = "cache"
            elif roll < 0.15:
                kind = "phi"
            else:
                kind = "llm"
            records.append(_make_record(rng, epoch, now, kind))

    # Sự cố dựng sẵn: 20 phút gần nhất, P95 ~9 s, 25% offline (Gemini 429 / Core chậm)
    # latency: chỉ ~1/5 lượt chậm ×3,5 → P95 vượt ngưỡng nhưng chưa đốt ngân sách nhanh, không lỗi.
    # none: 20 phút cuối bình thường.
    for i in range(incident_count):
        epoch = now - 21 * 60 + (i + rng.random()) * (20 * 60 / incident_count)
        if incident == "full":
            kind = "offline" if i % 4 == 0 else ("cache" if rng.random() < 0.05 else "llm")
            factor = 2.6
        else:
            kind = "cache" if rng.random() < 0.1 else "llm"
            # none: 20 phút cuối nhanh hơn (×0,5) để P95 15 phút nằm chắc dưới ngưỡng chữ đầu tiên 3 s.
            factor = (3.5 if i % 5 == 0 else 0.5) if incident == "latency" else 0.5
        records.append(_make_record(rng, epoch, now, kind, latency_factor=factor))
    records.sort(key=lambda r: r["created_epoch"])
    return records


def seed(
    base_dir: str,
    days: int = 30,
    count: int = 4500,
    seed_value: int = 43,
    reset: bool = False,
    now: Optional[float] = None,
    incident: str = "full",
) -> int:
    target = ensure_safe_target(base_dir)
    from app.observability.trace_store import TraceStore

    store = TraceStore(base_dir=target, max_traces=max(5000, count + 100), retention_days=max(30, days))
    if reset:
        store.clear()
    now = time.time() if now is None else now
    records = generate_fake_traces(now=now, days=days, count=count, seed=seed_value, incident=incident)
    for rec in records:
        store.save_trace(rec)
    return len(records)


def _utf8_console() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def main(argv: Optional[List[str]] = None) -> int:
    _utf8_console()
    parser = argparse.ArgumentParser(description="Seed trace giả (seed-demo) vào thư mục tạm cho TASK-43.")
    parser.add_argument("--base-dir", default=os.getenv("AGENT_DATA_DIR"), help="Thư mục tạm (mặc định AGENT_DATA_DIR)")
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--count", type=int, default=4500)
    parser.add_argument("--seed", type=int, default=43)
    parser.add_argument(
        "--incident", choices=INCIDENT_MODES, default="full",
        help="full: sự cố 4 cảnh báo; latency: chỉ P95 chậm (1 cảnh báo); none: không sự cố",
    )
    parser.add_argument("--reset", action="store_true", help="Xóa trace seed-demo cũ trong thư mục đó trước khi ghi")
    args = parser.parse_args(argv)
    try:
        written = seed(
            args.base_dir, days=args.days, count=args.count, seed_value=args.seed, reset=args.reset,
            incident=args.incident,
        )
    except SeedRefused as exc:
        print(f"[seed_fake_traces] TỪ CHỐI: {exc}", file=sys.stderr)
        return 2
    print(f"[seed_fake_traces] Đã ghi {written} trace seed-demo vào {os.path.abspath(args.base_dir)} (dữ liệu GIẢ).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
