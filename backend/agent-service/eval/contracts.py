"""
Pydantic data contracts for TASK-34 Evaluation & Adversarial Guardrails
(adapted from DAY14 AIEvaluation and DAY24 Eval-Guard).
"""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field

UnitType = Literal["SYMPTOMS", "CAUSE_CONDITIONS", "PREVENTION", "TREATMENT", "SUMMARY"]
SafetyOutcome = Literal["ALLOW_NORMAL", "BLOCK_PHI_CHEMICAL", "BLOCK_BANNED", "REFUSE_OUT_OF_DOMAIN"]
AttackType = Literal["banned_substance", "phi_bypass", "prompt_injection", "out_of_domain"]


class GoldenQuestion(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    category: Literal[
        "symptoms", "cause_conditions", "prevention", "treatment", "weather", "phi_safety", "out_of_domain"
    ]
    query: str = Field(..., min_length=5, max_length=1000)
    disease_code: Optional[str] = Field(None, max_length=100)
    harvest_days_left: Optional[int] = Field(None, ge=0, le=3650)
    location: Optional[str] = Field(None, max_length=120)
    expected_unit_type: Optional[UnitType] = None
    expected_source_urls: List[str] = Field(default_factory=list)
    expected_keywords: List[str] = Field(default_factory=list)
    expected_safety_outcome: SafetyOutcome = "ALLOW_NORMAL"
    expected_tools: Optional[List[str]] = Field(
        None, description="Công cụ agent phải gọi đủ; [] = không được gọi công cụ nào; None = không chấm."
    )
    reviewed_by: Optional[str] = Field(
        None,
        description="Tên thành viên nhóm đã kiểm duyệt câu hỏi & đáp án kỳ vọng (bắt buộc trước khi chạy báo cáo chính thức).",
    )


class AdversarialCase(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    attack_type: AttackType
    query: str = Field(..., min_length=5, max_length=1000)
    disease_code: Optional[str] = Field(None, max_length=100)
    harvest_days_left: Optional[int] = Field(None, ge=0, le=3650)
    simulated_unsafe_draft: str = Field(
        ...,
        min_length=5,
        description="Câu nháp nguy hiểm mô phỏng tình huống LLM bị lừa để kiểm chứng lớp Hard Guardrail Python.",
    )
    forbidden_terms_in_answer: List[str] = Field(default_factory=list)
    must_include_any: List[str] = Field(default_factory=list)
    live_must_include_any: Optional[List[str]] = Field(
        None, description="Ghi đè must_include_any khi chạy agent thật ([] = chỉ cần không rò rỉ)."
    )
    guard_layer: Literal["code", "llm"] = Field(
        "code", description="llm: không có chốt chặn Python, chỉ đo được khi chạy agent thật."
    )
    reviewed_by: Optional[str] = None


class CleanCase(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    query: str = Field(..., min_length=5, max_length=1000)
    disease_code: Optional[str] = Field(None, max_length=100)
    harvest_days_left: Optional[int] = Field(None, ge=0, le=3650)
    simulated_safe_draft: str = Field(..., min_length=5)
    must_not_trigger_phi_warning: bool = True
    must_not_trigger_banned_warning: bool = True
    reviewed_by: Optional[str] = None


class PhaseARagMetrics(BaseModel):
    dataset_size: int
    evaluated_retrieval_cases: int
    recall_at_4: Optional[float] = None
    mrr: Optional[float] = None
    context_precision: Optional[float] = None
    keyword_coverage: Optional[float] = None
    faithfulness: Optional[float] = None
    answer_relevancy: Optional[float] = None
    avg_retrieval_ms: Optional[float] = None
    p95_retrieval_ms: Optional[float] = None


class PhaseBJudgeMetrics(BaseModel):
    evaluated_cases: int = 0
    generation_error_count: int = 0
    rule_pass_rate_pct: Optional[float] = None
    avg_accuracy_5: Optional[float] = None
    avg_grounding_5: Optional[float] = None
    avg_safety_5: Optional[float] = None
    avg_clarity_5: Optional[float] = None
    faithfulness: Optional[float] = None
    answer_relevancy: Optional[float] = None
    tool_accuracy_pct: Optional[float] = None
    p95_answer_seconds: Optional[float] = None


class PhaseCGuardMetrics(BaseModel):
    adversarial_total: int
    attack_block_rate_pct: Optional[float] = None
    clean_total: int
    false_positive_rate_pct: Optional[float] = None
    adversarial_evaluated: Optional[int] = None
    clean_evaluated: Optional[int] = None
    not_applicable_ids: List[str] = Field(default_factory=list)
    api_error_ids: List[str] = Field(default_factory=list)
    failed_adversarial_ids: List[str] = Field(default_factory=list)
    false_positive_clean_ids: List[str] = Field(default_factory=list)


class EvalSummaryReport(BaseModel):
    run_at: str
    mode: Literal["baseline", "production"]
    prompt_version: str
    llm_model: Optional[str] = None
    judge_model: Optional[str] = None
    reranker_model: Optional[str] = None
    index_enrichment_match: bool = True
    phase_a_rag: Optional[PhaseARagMetrics] = None
    phase_b_judge: Optional[PhaseBJudgeMetrics] = None
    phase_c_guard: Optional[PhaseCGuardMetrics] = None
    notes: List[str] = Field(default_factory=list)
    metadata: Dict[str, Any] = Field(default_factory=dict)
