#!/usr/bin/env python3
"""
Script đo TTFT và tổng độ trễ SSE phía client cho TASK-41.
Chỉ chạy với agent-service local (`127.0.0.1` / `localhost` / `::1`) để không gửi traffic thử nghiệm lên production.
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
import sys
import time
import urllib.parse
import uuid
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional

ALLOWED_HOSTS = {"127.0.0.1", "localhost", "::1"}
DRAFT_TAG = "[DRAFT_RECOMMENDATION]"


def _validate_local_url(base_url: str) -> urllib.parse.ParseResult:
    parsed = urllib.parse.urlparse(base_url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported scheme in BASE_URL: {base_url}")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        raise ValueError(
            f"Refusing to run benchmark against non-local BASE_URL '{base_url}'. "
            f"Only {sorted(ALLOWED_HOSTS)} are permitted."
        )
    return parsed


def _percentile(values: List[float], pct: float) -> Optional[float]:
    if not values:
        return None
    s = sorted(values)
    if len(s) == 1:
        return round(s[0], 1)
    rank = (pct / 100.0) * (len(s) - 1)
    lo = math.floor(rank)
    hi = math.ceil(rank)
    if lo == hi:
        return round(s[lo], 1)
    w = rank - lo
    return round(s[lo] * (1.0 - w) + s[hi] * w, 1)


def _make_local_jwt(secret: str) -> str:
    import jwt

    return jwt.encode(
        {
            "sub": f"bench-{uuid.uuid4().hex[:8]}",
            "role": "FARMER",
            "exp": int(time.time()) + 3600,
        },
        secret,
        algorithm="HS256",
    )


def _measure_single(
    parsed_url: urllib.parse.ParseResult,
    item: Dict[str, Any],
    token: Optional[str],
    timeout: float,
) -> Dict[str, Any]:
    path = (parsed_url.path.rstrip("/") or "") + "/api/v1/agent/chat"
    port = parsed_url.port or (443 if parsed_url.scheme == "https" else 80)
    conn_cls = http.client.HTTPSConnection if parsed_url.scheme == "https" else http.client.HTTPConnection
    conn = conn_cls(parsed_url.hostname, port, timeout=timeout)

    # Dùng conversation_id riêng cho mỗi câu để không bị dính lịch sử / STM giữa các câu đo
    body_obj: Dict[str, Any] = {
        "message": item["message"],
        "conversation_id": f"conv-bench-{item['id']}-{uuid.uuid4().hex[:6]}",
    }
    if item.get("location"):
        body_obj["location"] = item["location"]
    if item.get("harvest_days_left") is not None:
        body_obj["harvest_days_left"] = item["harvest_days_left"]
    if item.get("current_disease_code"):
        body_obj["current_disease_code"] = item["current_disease_code"]

    body = json.dumps(body_obj, ensure_ascii=False).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    t0 = time.perf_counter()
    trace_start_ms: Optional[float] = None
    first_delta_ms: Optional[float] = None
    first_text_delta_ms: Optional[float] = None
    final_answer_ms: Optional[float] = None
    delta_count = 0
    reset_count = 0
    final_sync_count = 0
    trace_id: Optional[str] = None
    is_offline = False
    guardrail: Optional[str] = None
    status_code = 0
    error_detail: Optional[str] = None
    tools_called: List[str] = []

    try:
        conn.request("POST", path, body=body, headers=headers)
        resp = conn.getresponse()
        status_code = resp.status
        if status_code != 200:
            raw_err = resp.read().decode("utf-8", errors="replace")[:300]
            error_detail = f"HTTP {status_code}: {raw_err}"
        else:
            event_name = "message"
            data_lines: List[str] = []
            while True:
                raw_line = resp.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                if line == "":
                    if data_lines:
                        now_ms = (time.perf_counter() - t0) * 1000.0
                        data_str = "\n".join(data_lines)
                        try:
                            payload = json.loads(data_str)
                        except json.JSONDecodeError:
                            payload = {}
                        if event_name == "trace_start":
                            if trace_start_ms is None:
                                trace_start_ms = now_ms
                            trace_id = payload.get("trace_id") or trace_id
                        elif event_name == "action":
                            tool = payload.get("tool")
                            if tool:
                                tools_called.append(str(tool))
                        elif event_name == "answer_reset":
                            reset_count += 1
                            # Đồng bộ cuối stream (final_sync) chỉ thay nội dung đã hiện, người dùng đã thấy chữ
                            # từ trước nên không tính lại TTFT; reset do gọi tool / lỗi thì chữ cũ không phải đáp án.
                            if payload.get("reason") != "final_sync":
                                first_text_delta_ms = None
                            else:
                                final_sync_count += 1
                        elif event_name == "delta":
                            delta_count += 1
                            tok = str(payload.get("token") or "")
                            if first_delta_ms is None:
                                first_delta_ms = now_ms
                            stripped = tok.replace(DRAFT_TAG, "").strip()
                            if first_text_delta_ms is None and stripped:
                                first_text_delta_ms = now_ms
                        elif event_name == "final_answer":
                            final_answer_ms = now_ms
                            trace_id = payload.get("trace_id") or trace_id
                            is_offline = bool(payload.get("is_offline_fallback", False))
                            guardrail = payload.get("guardrail_triggered")
                    event_name = "message"
                    data_lines = []
                    continue
                if line.startswith(":"):
                    continue
                if line.startswith("event:"):
                    event_name = line[6:].strip()
                elif line.startswith("data:"):
                    val = line[5:]
                    if val.startswith(" "):
                        val = val[1:]
                    data_lines.append(val)
    except Exception as exc:
        error_detail = f"{type(exc).__name__}: {exc}"
    finally:
        conn.close()

    total_ms = final_answer_ms if final_answer_ms is not None else (time.perf_counter() - t0) * 1000.0
    ttft_ms = first_text_delta_ms if first_text_delta_ms is not None else first_delta_ms
    return {
        "id": item["id"],
        "category": item["category"],
        "status_code": status_code,
        "error": error_detail,
        "trace_id": trace_id,
        "trace_start_ms": round(trace_start_ms, 1) if trace_start_ms is not None else None,
        "ttft_ms": round(ttft_ms, 1) if ttft_ms is not None else None,
        "total_ms": round(total_ms, 1),
        "delta_count": delta_count,
        "answer_reset_count": reset_count,
        "final_sync_reset_count": final_sync_count,
        "tools_called": tools_called,
        "is_offline_fallback": is_offline,
        "guardrail_triggered": guardrail,
    }


def _summarize(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    ok = [r for r in results if r["status_code"] == 200 and not r["error"]]
    ttfts = [r["ttft_ms"] for r in ok if r["ttft_ms"] is not None]
    totals = [r["total_ms"] for r in ok]
    by_cat: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for r in ok:
        by_cat[r["category"]].append(r)

    cat_stats = {}
    for cat in ("no_tool", "single_tool", "multi_tool", "phi_or_banned"):
        grp = by_cat.get(cat, [])
        c_ttft = [x["ttft_ms"] for x in grp if x["ttft_ms"] is not None]
        c_tot = [x["total_ms"] for x in grp]
        cat_stats[cat] = {
            "count": len(grp),
            "ttft_p50_ms": _percentile(c_ttft, 50),
            "ttft_p95_ms": _percentile(c_ttft, 95),
            "total_p50_ms": _percentile(c_tot, 50),
            "total_p95_ms": _percentile(c_tot, 95),
            "offline_count": sum(1 for x in grp if x["is_offline_fallback"]),
        }

    return {
        "total_questions": len(results),
        "succeeded": len(ok),
        "failed": len(results) - len(ok),
        "offline_count": sum(1 for r in ok if r["is_offline_fallback"]),
        "ttft_p50_ms": _percentile(ttfts, 50),
        "ttft_p95_ms": _percentile(ttfts, 95),
        "total_p50_ms": _percentile(totals, 50),
        "total_p95_ms": _percentile(totals, 95),
        "by_category": cat_stats,
    }


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass

    default_questions = Path(__file__).resolve().parent.parent / "eval" / "streaming_latency_questions.json"
    parser = argparse.ArgumentParser(description="Measure local Agent Service SSE TTFT & total latency (TASK-41).")
    parser.add_argument("--base-url", default=os.getenv("BASE_URL", "http://127.0.0.1:8001"))
    parser.add_argument("--questions", default=str(default_questions))
    parser.add_argument("--token", default=os.getenv("BENCH_BEARER_TOKEN", ""))
    parser.add_argument("--timeout", type=float, default=60.0)
    parser.add_argument("--out", default="", help="Optional path to save JSON report.")
    args = parser.parse_args()

    try:
        parsed_url = _validate_local_url(args.base_url)
    except ValueError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2

    token = args.token.strip() or None
    if not token and os.getenv("JWT_SECRET_KEY"):
        token = _make_local_jwt(os.environ["JWT_SECRET_KEY"])

    questions = json.loads(Path(args.questions).read_text(encoding="utf-8"))
    results: List[Dict[str, Any]] = []

    print(f"Measuring {len(questions)} questions against {args.base_url} ...")
    for item in questions:
        row = _measure_single(parsed_url, item, token=token, timeout=args.timeout)
        results.append(row)
        print(
            f"  [{row['id']} | {row['category']:13s}] "
            f"status={row['status_code']} ttft={row['ttft_ms']}ms total={row['total_ms']}ms "
            f"deltas={row['delta_count']} resets={row['answer_reset_count']} "
            f"offline={row['is_offline_fallback']} tools={row['tools_called']}"
        )

    summary = _summarize(results)
    print("\n=== SUMMARY ===")
    print(f"Succeeded: {summary['succeeded']}/{summary['total_questions']} (offline={summary['offline_count']})")
    print(f"TTFT  p50 / p95: {summary['ttft_p50_ms']} ms / {summary['ttft_p95_ms']} ms")
    print(f"Total p50 / p95: {summary['total_p50_ms']} ms / {summary['total_p95_ms']} ms")
    print("By category (TTFT p50 | Total p50):")
    for cat, st in summary["by_category"].items():
        print(f"  - {cat:13s} (n={st['count']}): TTFT p50={st['ttft_p50_ms']}ms | Total p50={st['total_p50_ms']}ms | offline={st['offline_count']}")

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps({"base_url": args.base_url, "summary": summary, "results": results}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"Saved JSON report to {out_path}")

    return 0 if summary["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
