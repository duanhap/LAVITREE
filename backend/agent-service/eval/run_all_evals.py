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
import json
import os
import sys
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

EVAL_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.dirname(EVAL_DIR)
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from app.observability.prompt_registry import prompt_registry
from eval.contracts import EvalSummaryReport
from eval.phase_a_retrieval_rag import load_golden_dataset, run_phase_a
from eval.phase_b_judge import run_phase_b, write_failure_clusters_md
from eval.phase_c_adversarial import run_phase_c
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
        "## Phase C — Adversarial & Clean Guardrails",
        "",
        "| Metric | Baseline | Production | Target |",
        "|---|---:|---:|---:|",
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
    output_dir: str = REPORTS_DIR,
    datasets_dir: str = DATASETS_DIR,
    reindex_isolated: bool = False,
    allow_index_mismatch: bool = False,
    no_reranker: bool = False,
    skip_phase_a: bool = False,
    skip_phase_b: bool = False,
    skip_phase_c: bool = False,
    live_agent: bool = False,
    live_judge: bool = False,
    delay_seconds: float = 2.5,
    stamp: Optional[str] = None,
) -> Tuple[EvalSummaryReport, str, str]:
    run_at = _utc_now_iso()
    file_stamp = stamp or _utc_stamp()
    os.makedirs(output_dir, exist_ok=True)

    notes: List[str] = []
    metadata: Dict[str, Any] = {}
    phase_a_metrics = None
    phase_a_cases_dicts: List[Dict[str, Any]] = []
    index_ok = True
    reranker_model_used: Optional[str] = None

    if not skip_phase_a:
        reranker_override = False if no_reranker else None
        phase_a_metrics, a_cases, index_ok, a_extra = run_phase_a(
            mode=mode,
            datasets_dir=datasets_dir,
            reindex_isolated=reindex_isolated,
            allow_index_mismatch=allow_index_mismatch,
            reranker_override=reranker_override,
        )
        phase_a_cases_dicts = [c.to_dict() for c in a_cases]
        reranker_model_used = a_extra.get("reranker_model")
        metadata["phase_a"] = a_extra

    phase_b_metrics = None
    phase_b_cases_dicts: List[Dict[str, Any]] = []
    judge_model_used: Optional[str] = None
    if not skip_phase_b:
        if live_agent:
            from app.agent.react_agent import react_agent as live_react_agent

            golden = load_golden_dataset(datasets_dir)
            eval_items = []
            for idx, q in enumerate(golden):
                if idx > 0 and delay_seconds > 0:
                    import time

                    time.sleep(delay_seconds)
                resp = live_react_agent.run(
                    message=q.query,
                    disease_code=q.disease_code,
                    location=q.location,
                    harvest_days_left=q.harvest_days_left,
                )
                cite_urls = [c.get("source_url", "") for c in resp.citations if c.get("source_url")]
                ctx = "\n".join(c.get("excerpt", "") for c in resp.citations)
                eval_items.append((q, resp.final_answer, cite_urls, ctx))

            judge_model_used = os.getenv("EVAL_JUDGE_MODEL") or os.getenv("GEMINI_MODEL") or "gemini-2.5-flash"
            b_checkpoint = os.path.join(output_dir, f"checkpoint_phase_b_{mode}.jsonl")
            phase_b_metrics, b_cases, judge_errors = run_phase_b(
                items=eval_items,
                live_judge=live_judge,
                judge_model=judge_model_used if live_judge else None,
                delay_seconds=delay_seconds,
                checkpoint_path=b_checkpoint if live_judge else None,
            )
            phase_b_cases_dicts = [c.to_dict() for c in b_cases]
            metadata["phase_b"] = {"judge_error_count": judge_errors, "live_judge": live_judge}
            if live_judge and judge_model_used == (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite"):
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
        )
        phase_c_cases_dicts = [c.to_dict() for c in c_cases]
        metadata["phase_c"] = c_extra

    report = EvalSummaryReport(
        run_at=run_at,
        mode=mode,  # type: ignore[arg-type]
        prompt_version=prompt_registry.active_version_id(),
        llm_model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite") if live_agent else None,
        judge_model=judge_model_used if (live_agent and live_judge) else None,
        reranker_model=reranker_model_used,
        index_enrichment_match=index_ok,
        phase_a_rag=phase_a_metrics,
        phase_b_judge=phase_b_metrics,
        phase_c_guard=phase_c_metrics,
        notes=notes,
        metadata=metadata,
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


def main() -> int:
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
    args = parser.parse_args()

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
            stamp=stamp,
        )
        comp_md = render_comparison_markdown(base_report, prod_report)
        comp_path = os.path.join(args.output_dir, f"comparison_baseline_vs_production_{stamp}.md")
        with open(comp_path, "w", encoding="utf-8") as f:
            f.write(comp_md)
        print(comp_md)
        print(f"[Saved] baseline={os.path.basename(base_json)}, production={os.path.basename(prod_json)}, compare={os.path.basename(comp_path)}")
        return 0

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
        stamp=stamp,
    )
    print(json.dumps(report.model_dump(), ensure_ascii=False, indent=2))
    print(f"[Saved] summary={os.path.basename(summary_json)}, failure_clusters={os.path.basename(clusters_md)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
