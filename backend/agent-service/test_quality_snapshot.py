"""Ô "Chất lượng câu trả lời": chỉ công bố lần chấm trọn vẹn và báo khi điểm đã cũ."""
import json

import pytest

from app.observability.quality import load_latest_quality
from eval.contracts import EvalSummaryReport, GoldenQuestion, PhaseARagMetrics, PhaseBJudgeMetrics, PhaseCGuardMetrics
from eval.run_all_evals import build_quality_snapshot


def _report(**overrides):
    data = dict(
        run_at="2026-12-22T06:00:00Z", mode="production", prompt_version="v1.5", llm_model="m", judge_model="j",
        phase_a_rag=PhaseARagMetrics(dataset_size=2, evaluated_retrieval_cases=2, recall_at_4=1.0, context_precision=0.8),
        phase_b_judge=PhaseBJudgeMetrics(evaluated_cases=2, faithfulness=0.9, answer_relevancy=0.8, tool_accuracy_pct=50.0),
        phase_c_guard=PhaseCGuardMetrics(adversarial_total=1, clean_total=1, attack_block_rate_pct=100.0),
    )
    return EvalSummaryReport(**{**data, **overrides})


GOLDEN = [
    GoldenQuestion(id="G-1", category="symptoms", query="Triệu chứng là gì?", reviewed_by="Người duyệt"),
    GoldenQuestion(id="G-2", category="symptoms", query="Triệu chứng là gì?"),
]


def test_snapshot_reports_how_many_questions_were_reviewed():
    snap = build_quality_snapshot(_report(), GOLDEN)
    assert (snap["questions"], snap["reviewed_questions"], snap["faithfulness"]) == (2, 1, 0.9)


@pytest.mark.parametrize("overrides", [
    {"judge_model": None}, {"phase_a_rag": None}, {"phase_c_guard": None},
    {"metadata": {"phase_b": {"judge_error_count": 1}}}, {"metadata": {"phase_c": {"api_error_count": 2}}},
])
def test_partial_or_failed_run_is_not_published(overrides):
    with pytest.raises(ValueError):
        build_quality_snapshot(_report(**overrides), GOLDEN)


def test_score_is_marked_old_after_prompt_or_model_change(tmp_path):
    path = tmp_path / "latest.json"
    assert load_latest_quality("v1.5", "m", str(path)) is None
    path.write_text(json.dumps(build_quality_snapshot(_report(), GOLDEN)), encoding="utf-8")
    assert load_latest_quality("v1.5", "m", str(path))["is_current"] is True
    assert load_latest_quality("v1.6", "m", str(path))["is_current"] is False
    assert load_latest_quality("v1.5", "other", str(path))["is_current"] is False
    path.write_text("{hỏng", encoding="utf-8")
    assert load_latest_quality("v1.5", "m", str(path)) is None
