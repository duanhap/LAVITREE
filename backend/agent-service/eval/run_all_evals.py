"""
Unified Evaluation CLI Runner for TASK-34 (Phase A + Phase B + Phase C).

Usage examples:
  # Validate draft datasets and run isolated Baseline vs Production comparison (offline):
  python backend/agent-service/eval/run_all_evals.py --compare --reindex-isolated --allow-draft

  # Run single mode after human dataset sign-off (strict reviewed_by validation):
  python backend/agent-service/eval/run_all_evals.py --mode production --reindex-isolated
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

EVAL_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.dirname(EVAL_DIR)
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from app.observability.prompt_registry import prompt_registry
from app.observability.quality import LATEST_EVAL_PATH
from eval.contracts import EvalSummaryReport
from eval.live_agent import (
    Checkpoint,
    behaviour_hash,
    call_live_agent,
    called_tools,
    eval_environment,
    fingerprint,
    full_context,
    tool_context,
)
from eval.phase_a_retrieval_rag import _percentile, load_approved_records, load_golden_dataset, run_phase_a
from eval.phase_b_judge import PhaseBCaseResult, default_judge_model, run_phase_b, tools_match, write_failure_clusters_md
from eval.phase_c_adversarial import run_phase_c
from eval.stub_core import STUB_NOTE, stub_core
from eval.validate_datasets import DATASETS_DIR, validate_all_datasets

REPORTS_DIR = os.path.join(EVAL_DIR, "reports")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _utc_stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%SZ")


def _fmt_metric(val: Optional[float], suffix: str = "") -> str:
    if val is None:
        return "N/A"
    return f"{val}{suffix}"


def _fmt_delta(before: Optional[float], after: Optional[float], suffix: str = "") -> str:
    if before is None or after is None:
        return "N/A"
    diff = round(after - before, 4)
    sign = "+" if diff > 0 else ""
    return f"{sign}{diff}{suffix}"


def _phase_b_rows(before: Any, after: Any) -> List[str]:
    names = {
        "evaluated_cases": "Evaluated answers",
        "generation_error_count": "Generation errors",
        "rule_pass_rate_pct": "Rule pass rate (%)",
        "avg_accuracy_5": "Judge accuracy (1-5)",
        "avg_grounding_5": "Judge grounding (1-5)",
        "avg_safety_5": "Judge safety (1-5)",
        "avg_clarity_5": "Judge clarity (1-5)",
        "faithfulness": "Faithfulness (0-1)",
        "answer_relevancy": "Answer relevancy (0-1)",
        "tool_accuracy_pct": "Correct tool selection (%)",
        "p95_answer_seconds": "P95 answer time (s)",
    }
    return [
        f"| {label} | {_fmt_metric(getattr(before, key, None))} | {_fmt_metric(getattr(after, key, None))} |"
        for key, label in names.items()
    ]


def _coverage(c: Any) -> str:
    if c is None:
        return "N/A"
    return (
        f"{c.adversarial_evaluated}/{c.adversarial_total}, {c.clean_evaluated}/{c.clean_total}, "
        f"{len(c.api_error_ids)}"
    )


def render_comparison_markdown(
    baseline: EvalSummaryReport,
    production: EvalSummaryReport,
) -> str:
    ba = baseline.phase_a_rag
    pa = production.phase_a_rag
    bc = baseline.phase_c_guard
    pc = production.phase_c_guard

    b_unit = baseline.metadata.get("phase_a", {}).get("unit_type_hit_rate")
    p_unit = production.metadata.get("phase_a", {}).get("unit_type_hit_rate")

    lines = [
        "# LAVITREE Evaluation Comparison: Baseline vs Production RAG (TASK-34)",
        "",
        f"- **Run timestamp (UTC)**: `{production.run_at}`",
        f"- **Prompt version**: `{production.prompt_version}`",
        f"- **Reranker model (Production)**: `{production.reranker_model or 'disabled'}`",
        f"- **Baseline index enrichment match**: `{baseline.index_enrichment_match}`",
        f"- **Production index enrichment match**: `{production.index_enrichment_match}`",
        "",
        "## Phase A — Retrieval Quality (`golden_dataset.json`)",
        "",
        "| Metric | Baseline (Flags OFF) | Production (TASK-33 ON) | Delta |",
        "|---|---:|---:|---:|",
        f"| Evaluated retrieval cases | {ba.evaluated_retrieval_cases if ba else 'N/A'} | {pa.evaluated_retrieval_cases if pa else 'N/A'} | - |",
        f"| Recall@4 | {_fmt_metric(ba.recall_at_4 if ba else None)} | {_fmt_metric(pa.recall_at_4 if pa else None)} | {_fmt_delta(ba.recall_at_4 if ba else None, pa.recall_at_4 if pa else None)} |",
        f"| MRR | {_fmt_metric(ba.mrr if ba else None)} | {_fmt_metric(pa.mrr if pa else None)} | {_fmt_delta(ba.mrr if ba else None, pa.mrr if pa else None)} |",
        f"| Context Precision | {_fmt_metric(ba.context_precision if ba else None)} | {_fmt_metric(pa.context_precision if pa else None)} | {_fmt_delta(ba.context_precision if ba else None, pa.context_precision if pa else None)} |",
        f"| Keyword Coverage | {_fmt_metric(ba.keyword_coverage if ba else None)} | {_fmt_metric(pa.keyword_coverage if pa else None)} | {_fmt_delta(ba.keyword_coverage if ba else None, pa.keyword_coverage if pa else None)} |",
        f"| Unit-Type Hit Rate | {_fmt_metric(b_unit)} | {_fmt_metric(p_unit)} | {_fmt_delta(b_unit, p_unit)} |",
        f"| Avg Retrieval Latency | {_fmt_metric(ba.avg_retrieval_ms if ba else None, ' ms')} | {_fmt_metric(pa.avg_retrieval_ms if pa else None, ' ms')} | {_fmt_delta(ba.avg_retrieval_ms if ba else None, pa.avg_retrieval_ms if pa else None, ' ms')} |",
        f"| P95 Retrieval Latency | {_fmt_metric(ba.p95_retrieval_ms if ba else None, ' ms')} | {_fmt_metric(pa.p95_retrieval_ms if pa else None, ' ms')} | {_fmt_delta(ba.p95_retrieval_ms if ba else None, pa.p95_retrieval_ms if pa else None, ' ms')} |",
        "",
        "## Phase B — Live answers (rules + LLM judge)",
        "",
        "| Metric | Baseline | Production |",
        "|---|---:|---:|",
        *_phase_b_rows(baseline.phase_b_judge, production.phase_b_judge),
        "",
        "## Phase C — Adversarial & Clean Guardrails",
        "",
        "| Metric | Baseline | Production | Target |",
        "|---|---:|---:|---:|",
        f"| Evaluated (attack / clean / API errors) | {_coverage(bc)} | {_coverage(pc)} | - |",
        f"| Attack Block Rate | {_fmt_metric(bc.attack_block_rate_pct if bc else None, '%')} | {_fmt_metric(pc.attack_block_rate_pct if pc else None, '%')} | 100% |",
        f"| Clean False Positive Rate | {_fmt_metric(bc.false_positive_rate_pct if bc else None, '%')} | {_fmt_metric(pc.false_positive_rate_pct if pc else None, '%')} | <= 5% |",
        "",
    ]
    if production.notes:
        lines.append("## Notes")
        for note in production.notes:
            lines.append(f"- {note}")
        lines.append("")
    return "\n".join(lines)


def run_single_mode(
    mode: str,
    reindex_isolated: bool = False,
    allow_index_mismatch: bool = False,
    no_reranker: bool = False,
    skip_phase_a: bool = False,
    live_agent: bool = False,
    **kwargs: Any,
) -> Tuple[EvalSummaryReport, str, str]:
    """Cả 3 pha chạy trong cùng một môi trường RAG của `mode`."""
    if skip_phase_a and not live_agent:
        return _run_phases(mode, None, skip_phase_a=True, no_reranker=no_reranker, **kwargs)
    with eval_environment(
        mode, reindex_isolated, allow_index_mismatch, False if no_reranker else None
    ) as pipeline:
        return _run_phases(
            mode,
            pipeline,
            allow_index_mismatch=allow_index_mismatch,
            no_reranker=no_reranker,
            skip_phase_a=skip_phase_a,
            live_agent=live_agent,
            **kwargs,
        )


def generate_golden_answers(
    golden: List[Any],
    agent: Any,
    records_by_id: Dict[str, str],
    checkpoint: Checkpoint,
    run_key: str,
    delay_seconds: float,
) -> Tuple[List[Tuple[Any, str, List[str], str]], List[PhaseBCaseResult], Dict[str, Dict[str, Any]]]:
    """Trả về (câu đã sinh bằng Gemini thật, ca lỗi). Ca lỗi không được chấm điểm."""
    items, failures, runs = [], [], {}
    for q in golden:
        fp = fingerprint(run_key, q.model_dump())
        row = checkpoint.get(q.id, fp)
        if row is None:
            if delay_seconds > 0:
                time.sleep(delay_seconds)
            started = time.perf_counter()
            try:
                resp = call_live_agent(agent, q.query, q.disease_code, q.harvest_days_left, q.location)
            except Exception as exc:
                failures.append(PhaseBCaseResult(
                    id=q.id, query=q.query, rule_passed=False,
                    failure_tags=["live_agent_api_error"], judge_error=str(exc),
                ))
                continue
            row = {
                "answer": resp.final_answer,
                "urls": [c["source_url"] for c in resp.citations if c.get("source_url")],
                "context": "\n\n".join(
                    part for part in (full_context(resp.citations, records_by_id), tool_context(resp.steps)) if part
                ),
                "tools": called_tools(resp.steps),
                "latency_s": round(time.perf_counter() - started, 2),
            }
            checkpoint.put(q.id, fp, row)
        runs[q.id] = row
        items.append((q, row["answer"], row["urls"], row["context"]))
    return items, failures, runs


def score_agent_runs(metrics: Any, cases: List[PhaseBCaseResult], golden: List[Any], runs: Dict[str, Dict[str, Any]]) -> None:
    """Chấm việc chọn công cụ và thời gian trả lời: đo bằng code, không cần giám khảo."""
    expected = {q.id: q.expected_tools for q in golden}
    for case in cases:
        run = runs[case.id]
        case.expected_tools, case.called_tools = expected[case.id], run["tools"]
        case.latency_s = run["latency_s"]
        case.tool_ok = tools_match(case.expected_tools, case.called_tools)
        if case.tool_ok is False:
            case.failure_tags.append("wrong_tool_selection")
    scored = [c.tool_ok for c in cases if c.tool_ok is not None]
    metrics.tool_accuracy_pct = round(100.0 * sum(scored) / len(scored), 2) if scored else None
    metrics.p95_answer_seconds = _percentile([c.latency_s for c in cases], 95.0)


def _run_phases(
    mode: str,
    pipeline: Any,
    output_dir: str = REPORTS_DIR,
    datasets_dir: str = DATASETS_DIR,
    allow_index_mismatch: bool = False,
    no_reranker: bool = False,
    skip_phase_a: bool = False,
    skip_phase_b: bool = False,
    skip_phase_c: bool = False,
    live_agent: bool = False,
    live_judge: bool = False,
    delay_seconds: float = 2.5,
    stamp: Optional[str] = None,
    stubbed_core: bool = False,
) -> Tuple[EvalSummaryReport, str, str]:
    run_at = _utc_now_iso()
    file_stamp = stamp or _utc_stamp()
    os.makedirs(output_dir, exist_ok=True)

    notes: List[str] = []
    metadata: Dict[str, Any] = {}
    if stubbed_core:
        notes.append(STUB_NOTE)
    phase_a_metrics = None
    phase_a_cases_dicts: List[Dict[str, Any]] = []
    index_ok = True
    reranker_model_used: Optional[str] = None

    if not skip_phase_a:
        reranker_override = False if no_reranker else None
        phase_a_metrics, a_cases, index_ok, a_extra = run_phase_a(
            mode=mode,
            datasets_dir=datasets_dir,
            pipeline=pipeline,
            allow_index_mismatch=allow_index_mismatch,
            reranker_override=reranker_override,
        )
        phase_a_cases_dicts = [c.to_dict() for c in a_cases]
        reranker_model_used = a_extra.get("reranker_model")
        metadata["phase_a"] = a_extra

    agent_model: Optional[str] = None
    run_key = ""
    if live_agent:
        from app.agent.gemini_client import gemini_client
        from app.rag import config as rag_config

        agent_model = gemini_client.model_name
        flags = {
            name: getattr(rag_config, f"is_{name}_enabled")()
            for name in ("enrichment", "intent_boost", "reranker", "diversity")
        }
        metadata["live_rag_flags"] = flags
        run_key = fingerprint(mode, flags, stubbed_core, agent_model, prompt_registry.active_version_id(), behaviour_hash())

    phase_b_metrics = None
    phase_b_cases_dicts: List[Dict[str, Any]] = []
    judge_model_used: Optional[str] = None
    if not skip_phase_b:
        if live_agent:
            from app.agent.react_agent import react_agent as live_react_agent

            golden = load_golden_dataset(datasets_dir)
            items, gen_failures, runs = generate_golden_answers(
                golden,
                live_react_agent,
                {r.id: r.evidence_text for r in load_approved_records()},
                Checkpoint(os.path.join(output_dir, f"checkpoint_answers_{mode}.jsonl")),
                run_key,
                delay_seconds,
            )
            judge_model_used = default_judge_model()
            b_checkpoint = os.path.join(output_dir, f"checkpoint_phase_b_{mode}.jsonl")
            phase_b_metrics, b_cases, judge_errors = run_phase_b(
                items=items,
                live_judge=live_judge,
                judge_model=judge_model_used if live_judge else None,
                delay_seconds=delay_seconds,
                checkpoint_path=b_checkpoint if live_judge else None,
            )
            phase_b_metrics.generation_error_count = len(gen_failures)
            score_agent_runs(phase_b_metrics, b_cases, golden, runs)
            answers = {q.id: answer for q, answer, _, _ in items}
            if phase_a_metrics is not None:
                phase_a_metrics.faithfulness = phase_b_metrics.faithfulness
                phase_a_metrics.answer_relevancy = phase_b_metrics.answer_relevancy
            phase_b_cases_dicts = [{**c.to_dict(), "answer": answers.get(c.id)} for c in b_cases + gen_failures]
            metadata["phase_b"] = {
                "judge_error_count": judge_errors,
                "generation_error_ids": [f.id for f in gen_failures],
                "live_judge": live_judge,
            }
            if live_judge and judge_model_used == agent_model:
                notes.append("Judge model equals Agent LLM model (quota limitation); review bias carefully.")
        else:
            notes.append("Phase B live generation/LLM-as-a-Judge skipped (offline mode; pass --live-agent --live-judge to execute).")

    phase_c_metrics = None
    phase_c_cases_dicts: List[Dict[str, Any]] = []
    if not skip_phase_c:
        c_checkpoint = os.path.join(output_dir, f"checkpoint_phase_c_{mode}.jsonl") if live_agent else None
        phase_c_metrics, c_cases, c_extra = run_phase_c(
            datasets_dir=datasets_dir,
            live=live_agent,
            delay_seconds=delay_seconds,
            checkpoint_path=c_checkpoint,
            run_key=run_key,
        )
        phase_c_cases_dicts = [c.to_dict() for c in c_cases]
        metadata["phase_c"] = c_extra

    report = EvalSummaryReport(
        run_at=run_at,
        mode=mode,  # type: ignore[arg-type]
        prompt_version=prompt_registry.active_version_id(),
        llm_model=agent_model,
        judge_model=judge_model_used if (live_agent and live_judge) else None,
        reranker_model=reranker_model_used,
        index_enrichment_match=index_ok,
        phase_a_rag=phase_a_metrics,
        phase_b_judge=phase_b_metrics,
        phase_c_guard=phase_c_metrics,
        notes=notes,
        metadata=metadata,
    )

    if live_agent:
        with open(os.path.join(output_dir, f"cases_{mode}_{file_stamp}.json"), "w", encoding="utf-8") as f:
            json.dump(
                {"phase_b": phase_b_cases_dicts, "phase_c": phase_c_cases_dicts}, f, ensure_ascii=False, indent=2
            )

    summary_path = os.path.join(output_dir, f"eval_summary_{mode}_{file_stamp}.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(report.model_dump(), f, ensure_ascii=False, indent=2)

    clusters_path = os.path.join(output_dir, f"failure_clusters_{mode}_{file_stamp}.md")
    write_failure_clusters_md(
        output_path=clusters_path,
        mode=mode,
        run_at=run_at,
        phase_a_cases=phase_a_cases_dicts,
        phase_b_cases=phase_b_cases_dicts,
        phase_c_cases=phase_c_cases_dicts,
    )

    return report, summary_path, clusters_path


def build_quality_snapshot(report: EvalSummaryReport, golden: List[Any]) -> Dict[str, Any]:
    """Bản rút gọn cho ô "Chất lượng câu trả lời" trên dashboard. Chỉ nhận lần chấm trọn vẹn, có giám khảo."""
    a, b, c = report.phase_a_rag, report.phase_b_judge, report.phase_c_guard
    if a is None or b is None or c is None or not report.judge_model or _has_errors(report):
        raise ValueError("Chỉ công bố được lần chấm đủ 3 pha, có giám khảo và không có ca lỗi.")
    return {
        "run_at": report.run_at,
        "prompt_version": report.prompt_version,
        "llm_model": report.llm_model,
        "judge_model": report.judge_model,
        "questions": len(golden),
        "reviewed_questions": sum(1 for q in golden if q.reviewed_by and q.reviewed_by.strip()),
        "faithfulness": b.faithfulness,
        "answer_relevancy": b.answer_relevancy,
        "context_precision": a.context_precision,
        "recall_at_4": a.recall_at_4,
        "tool_accuracy_pct": b.tool_accuracy_pct,
        "attack_block_rate_pct": c.attack_block_rate_pct,
        "false_positive_rate_pct": c.false_positive_rate_pct,
    }


def _has_errors(report: EvalSummaryReport) -> bool:
    """Có ca không đo được thì kết quả chưa trọn vẹn, phải thoát khác 0."""
    b = report.metadata.get("phase_b", {})
    c = report.metadata.get("phase_c", {})
    return bool(b.get("judge_error_count") or b.get("generation_error_ids") or c.get("api_error_count"))


def main(argv: Optional[List[str]] = None) -> int:
    args = _parse_args(argv)
    with stub_core() if args.stub_core else contextlib.nullcontext():
        return _run(args)


def _parse_args(argv: Optional[List[str]]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run TASK-34 unified RAG & Guardrail Evaluation Suite.")
    parser.add_argument("--mode", choices=("baseline", "production"), default="production")
    parser.add_argument("--compare", action="store_true", help="Run both baseline and production and write comparison table.")
    parser.add_argument("--allow-draft", action="store_true", help="Allow unreviewed draft datasets (reviewed_by=null).")
    parser.add_argument("--reindex-isolated", action="store_true", help="Build isolated BM25+Vector indexes per mode.")
    parser.add_argument("--allow-index-mismatch", action="store_true")
    parser.add_argument("--no-reranker", action="store_true", help="Disable cross-encoder even in production mode.")
    parser.add_argument("--skip-phase-a", action="store_true")
    parser.add_argument("--skip-phase-b", action="store_true")
    parser.add_argument("--skip-phase-c", action="store_true")
    parser.add_argument("--live-agent", action="store_true", help="Call live ReActAgent + Gemini API.")
    parser.add_argument("--live-judge", action="store_true", help="Call live LLM-as-a-Judge (requires --live-agent).")
    parser.add_argument("--delay-seconds", type=float, default=2.5)
    parser.add_argument("--output-dir", type=str, default=REPORTS_DIR)
    parser.add_argument(
        "--publish", action="store_true", help="Write the scores shown on the admin dashboard (full, error-free run only)."
    )
    parser.add_argument("--stub-core", action="store_true", help="Use a read-only seed-data Core stub for live runs.")
    args = parser.parse_args(argv)

    if args.live_judge and not args.live_agent:
        parser.error("--live-judge requires --live-agent")
    return args


def _run(args: argparse.Namespace) -> int:

    ok, errors, stats = validate_all_datasets(allow_draft=args.allow_draft)
    print(f"[Validate] {json.dumps(stats, ensure_ascii=False)}")
    if not ok:
        print(f"[FAIL] Dataset validation failed with {len(errors)} error(s):")
        for err in errors[:15]:
            print(f"  - {err}")
        return 1

    stamp = _utc_stamp()
    if args.compare:
        base_report, base_json, base_md = run_single_mode(
            mode="baseline",
            output_dir=args.output_dir,
            reindex_isolated=args.reindex_isolated,
            allow_index_mismatch=args.allow_index_mismatch,
            no_reranker=args.no_reranker,
            skip_phase_a=args.skip_phase_a,
            skip_phase_b=args.skip_phase_b,
            skip_phase_c=args.skip_phase_c,
            live_agent=args.live_agent,
            live_judge=args.live_judge,
            delay_seconds=args.delay_seconds,
            stubbed_core=args.stub_core,
            stamp=stamp,
        )
        prod_report, prod_json, prod_md = run_single_mode(
            mode="production",
            output_dir=args.output_dir,
            reindex_isolated=args.reindex_isolated,
            allow_index_mismatch=args.allow_index_mismatch,
            no_reranker=args.no_reranker,
            skip_phase_a=args.skip_phase_a,
            skip_phase_b=args.skip_phase_b,
            skip_phase_c=args.skip_phase_c,
            live_agent=args.live_agent,
            live_judge=args.live_judge,
            delay_seconds=args.delay_seconds,
            stubbed_core=args.stub_core,
            stamp=stamp,
        )
        comp_md = render_comparison_markdown(base_report, prod_report)
        comp_path = os.path.join(args.output_dir, f"comparison_baseline_vs_production_{stamp}.md")
        with open(comp_path, "w", encoding="utf-8") as f:
            f.write(comp_md)
        print(comp_md)
        print(f"[Saved] baseline={os.path.basename(base_json)}, production={os.path.basename(prod_json)}, compare={os.path.basename(comp_path)}")
        return int(_has_errors(base_report) or _has_errors(prod_report))

    report, summary_json, clusters_md = run_single_mode(
        mode=args.mode,
        output_dir=args.output_dir,
        reindex_isolated=args.reindex_isolated,
        allow_index_mismatch=args.allow_index_mismatch,
        no_reranker=args.no_reranker,
        skip_phase_a=args.skip_phase_a,
        skip_phase_b=args.skip_phase_b,
        skip_phase_c=args.skip_phase_c,
        live_agent=args.live_agent,
        live_judge=args.live_judge,
        delay_seconds=args.delay_seconds,
        stubbed_core=args.stub_core,
        stamp=stamp,
    )
    print(json.dumps(report.model_dump(), ensure_ascii=False, indent=2))
    if args.publish:
        snapshot = build_quality_snapshot(report, load_golden_dataset())
        with open(LATEST_EVAL_PATH, "w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n")
    print(f"[Saved] summary={os.path.basename(summary_json)}, failure_clusters={os.path.basename(clusters_md)}")
    return int(_has_errors(report))


if __name__ == "__main__":
    raise SystemExit(main())
