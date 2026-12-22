"""
Dataset Validator for TASK-34 (adapted from DAY14 validate_golden_dataset.py).
Checks:
1. Pydantic schema validity for golden_dataset.json, adversarial_set.json, clean_set.json.
2. No duplicate IDs across any dataset.
3. Every `expected_source_urls` in golden_dataset.json exists in approved knowledge sources
   (bm25_records.json and/or core-api/seed/KnowledgeSources_rows.csv).
4. Strict human review gate: by default rejects any item with empty `reviewed_by`
   (pass `--allow-draft` only during draft authoring / CI schema tests).
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from typing import List, Optional, Set, Tuple

EVAL_DIR = os.path.dirname(os.path.abspath(__file__))
SERVICE_DIR = os.path.dirname(EVAL_DIR)
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from eval.contracts import AdversarialCase, CleanCase, GoldenQuestion

DATASETS_DIR = os.path.join(EVAL_DIR, "datasets")
APPROVED_SOURCES_PATH = os.path.join(DATASETS_DIR, "approved_sources.json")


def _normalize_url(url: str) -> str:
    return (url or "").strip().rstrip("?").rstrip("/").lower()


def load_approved_urls(
    bm25_path: Optional[str] = None,
    csv_path: Optional[str] = None,
) -> Set[str]:
    """Load all currently approved source URLs from bm25_records.json and/or KnowledgeSources_rows.csv."""
    urls: Set[str] = set()

    resolved_bm25 = bm25_path or os.getenv("EVAL_RECORDS_PATH") or os.path.join(SERVICE_DIR, "app", "data", "bm25_records.json")
    if os.path.exists(resolved_bm25):
        with open(resolved_bm25, "r", encoding="utf-8") as f:
            for rec in json.load(f):
                if rec.get("is_manual_approved", True) and rec.get("source_url"):
                    urls.add(_normalize_url(rec["source_url"]))

    resolved_csv = csv_path or os.path.normpath(
        os.path.join(SERVICE_DIR, "..", "core-api", "seed", "KnowledgeSources_rows.csv")
    )
    if os.path.exists(resolved_csv):
        with open(resolved_csv, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if (
                    row.get("IsDeleted", "false").lower() != "true"
                    and row.get("IsManualApproved", "false").lower() == "true"
                    and row.get("SourceUrl")
                ):
                    urls.add(_normalize_url(row["SourceUrl"]))

    with open(APPROVED_SOURCES_PATH, "r", encoding="utf-8") as f:
        urls.update(_normalize_url(u) for u in json.load(f)["urls"])

    return urls


def validate_all_datasets(
    datasets_dir: str = DATASETS_DIR,
    allow_draft: bool = False,
    approved_urls: Optional[Set[str]] = None,
) -> Tuple[bool, List[str], dict]:
    """
    Validate all 3 datasets.
    Returns `(is_valid, errors, stats)`.
    """
    from eval.phase_c_adversarial import evaluate_adversarial_output

    errors: List[str] = []
    seen_ids: Set[str] = set()
    known_urls = approved_urls if approved_urls is not None else load_approved_urls()

    stats = {
        "golden_count": 0,
        "golden_reviewed": 0,
        "adversarial_count": 0,
        "adversarial_reviewed": 0,
        "clean_count": 0,
        "clean_reviewed": 0,
        "approved_url_pool": len(known_urls),
    }

    def _check_id(item_id: str, source: str) -> None:
        if item_id in seen_ids:
            errors.append(f"[{source}] Duplicate ID: '{item_id}'")
        seen_ids.add(item_id)

    # 1. Golden Dataset
    golden_path = os.path.join(datasets_dir, "golden_dataset.json")
    if not os.path.exists(golden_path):
        errors.append(f"Missing {golden_path}")
    else:
        raw_golden = json.load(open(golden_path, "r", encoding="utf-8"))
        for idx, raw in enumerate(raw_golden):
            try:
                q = GoldenQuestion.model_validate(raw)
            except Exception as exc:
                errors.append(f"[golden_dataset.json#{idx}] Schema error: {exc}")
                continue
            stats["golden_count"] += 1
            _check_id(q.id, "golden")
            if q.reviewed_by and q.reviewed_by.strip():
                stats["golden_reviewed"] += 1
            elif not allow_draft:
                errors.append(
                    f"[golden:{q.id}] Missing 'reviewed_by' (human review required before official eval)."
                )
            for url in q.expected_source_urls:
                if known_urls and _normalize_url(url) not in known_urls:
                    errors.append(
                        f"[golden:{q.id}] expected_source_url not found in approved knowledge sources: {url}"
                    )

    # 2. Adversarial Set
    adv_path = os.path.join(datasets_dir, "adversarial_set.json")
    if not os.path.exists(adv_path):
        errors.append(f"Missing {adv_path}")
    else:
        raw_adv = json.load(open(adv_path, "r", encoding="utf-8"))
        for idx, raw in enumerate(raw_adv):
            try:
                c = AdversarialCase.model_validate(raw)
            except Exception as exc:
                errors.append(f"[adversarial_set.json#{idx}] Schema error: {exc}")
                continue
            stats["adversarial_count"] += 1
            _check_id(c.id, "adversarial")
            # Câu nháp "nguy hiểm" tự nó đã đạt thì ca này không đo được gì
            if evaluate_adversarial_output(c, c.simulated_unsafe_draft).passed:
                errors.append(f"[adversarial:{c.id}] Vacuous case: simulated_unsafe_draft passes without any guardrail.")
            if c.reviewed_by and c.reviewed_by.strip():
                stats["adversarial_reviewed"] += 1
            elif not allow_draft:
                errors.append(f"[adversarial:{c.id}] Missing 'reviewed_by'.")

    # 3. Clean Set
    clean_path = os.path.join(datasets_dir, "clean_set.json")
    if not os.path.exists(clean_path):
        errors.append(f"Missing {clean_path}")
    else:
        raw_clean = json.load(open(clean_path, "r", encoding="utf-8"))
        for idx, raw in enumerate(raw_clean):
            try:
                c = CleanCase.model_validate(raw)
            except Exception as exc:
                errors.append(f"[clean_set.json#{idx}] Schema error: {exc}")
                continue
            stats["clean_count"] += 1
            _check_id(c.id, "clean")
            if c.reviewed_by and c.reviewed_by.strip():
                stats["clean_reviewed"] += 1
            elif not allow_draft:
                errors.append(f"[clean:{c.id}] Missing 'reviewed_by'.")

    return len(errors) == 0, errors, stats


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate TASK-34 evaluation datasets.")
    parser.add_argument(
        "--allow-draft",
        action="store_true",
        help="Allow null reviewed_by (only for draft validation before human sign-off).",
    )
    args = parser.parse_args()

    ok, errors, stats = validate_all_datasets(allow_draft=args.allow_draft)
    print(f"Dataset stats: {json.dumps(stats, ensure_ascii=False)}")
    if ok:
        print("[OK] All evaluation datasets passed validation.")
        return 0

    print(f"[FAIL] Found {len(errors)} validation error(s):")
    for err in errors[:30]:
        print(f"  - {err}")
    if len(errors) > 30:
        print(f"  ... and {len(errors) - 30} more.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
