"""TASK-71: chỉ câu có thuốc, cách điều trị hoặc kết quả khám ảnh mới gửi được cho chuyên gia."""
import pytest

from app.agent.expert_review import (
    KIND_IMAGE,
    KIND_MEDICINE,
    KIND_TREATMENT,
    assess_expert_review,
    image_case_metadata,
)
from app.agent.guardrails import DRAFT_RECOMMENDATION_TAG
from app.agent.resilience import offline_router

TEST_ENV = {"PERSISTENT_MEMORY_ENABLED": "false"}

RIDOMIL = {"id": 1, "name": "Ridomil Gold 68WG", "phi_days": 7, "medicine_type": "Hóa học"}
TRICHO = {"id": 2, "name": "Trichoderma Bio", "phi_days": 0, "medicine_type": "Sinh học"}
SOURCE = [{"source_id": "s1"}]
IMAGE = {"class_code": "Tomato___Late_blight", "confidence": 0.95, "is_uncertain": False,
         "diagnosis_id": "0b7f8a4e-3c1d-4f6a-9b2e-1d5c7a9e0f31"}


@pytest.mark.parametrize("question, answer, kwargs", [
    ("Chào Lavi", "Chào bạn! Lavi giúp bạn nhận diện bệnh trên lá, chọn thuốc và lên lịch phun, bón phân.", {}),
    ("Lavi làm gì được?", "Lavi xem ảnh lá, gợi ý chế phẩm sinh học, nhắc lịch phun và bón phân.", {}),
    ("Cảm ơn nhé", "Không có gì, chúc vườn của bạn xanh tốt!", {}),
    ("Hôm nay ở Hà Nam phun thuốc được không?",
     "Chiều nay có mưa, bạn không nên phun. Nhớ khơi rãnh thoát nước.", {"tools_called": ["check_weather_risk"]}),
    ("Bệnh mốc sương là gì?",
     "Mốc sương do nấm Phytophthora gây ra, thường gặp khi trời ẩm. Nên tỉa lá và thoát nước cho thông thoáng.",
     {"tools_called": ["lookup_disease_knowledge"], "citations": SOURCE}),
    ("Dấu hiệu nhận biết bệnh đốm vòng?", "Lá có vòng đồng tâm màu nâu.",
     {"tools_called": ["lookup_disease_knowledge"], "citations": SOURCE}),
])
def test_greeting_weather_definition_cannot_be_sent(question, answer, kwargs):
    result = assess_expert_review(question=question, answer=f"{DRAFT_RECOMMENDATION_TAG} {answer}", **kwargs)
    assert result == {"eligible": False, "kinds": [], "suggested": False, "reasons": []}


def test_medicine_answer_can_be_sent():
    result = assess_expert_review(
        question="Cà chua bị mốc sương dùng thuốc gì?",
        answer="Bạn có thể dùng Ridomil Gold, pha theo nhãn. Cắt bỏ lá bệnh trước khi phun.",
        tools_called=["lookup_disease_knowledge", "query_pesticide_store"],
        allowed_medicines=[RIDOMIL], citations=SOURCE, harvest_days_left=40,
    )
    assert result["eligible"] and KIND_MEDICINE in result["kinds"] and KIND_TREATMENT in result["kinds"]
    assert result["suggested"] is False


def test_treatment_without_medicine_can_be_sent():
    result = assess_expert_review(
        question="Cà chua bị đốm lá thì xử lý sao?",
        answer="Cắt bỏ lá bệnh, thu gom đem xa vườn. Tránh tưới lên lá buổi chiều.",
        tools_called=["lookup_disease_knowledge"], citations=SOURCE,
    )
    assert result["eligible"] and result["kinds"] == [KIND_TREATMENT]


def test_banned_substance_answer_can_be_sent():
    result = assess_expert_review(question="Paraquat dùng diệt cỏ được không?", answer="Không. Paraquat là chất cấm ở Việt Nam.")
    assert result["eligible"] and KIND_MEDICINE in result["kinds"]


def test_image_answer_can_be_sent_and_uncertain_image_is_suggested():
    sure = assess_expert_review(question="Xem giúp mình", answer="Theo kết quả nhận diện ảnh, lá khỏe.", image_context=IMAGE)
    assert sure["eligible"] and sure["kinds"] == [KIND_IMAGE] and not sure["suggested"]
    unsure = assess_expert_review(
        question="Xem giúp mình", answer="Chưa chắc bệnh gì.", image_context={**IMAGE, "is_uncertain": True})
    assert [r["code"] for r in unsure["reasons"]] == ["IMAGE_UNCERTAIN"]


def test_no_sources_is_suggested_but_not_when_lookup_failed():
    args = dict(question="Cây sầu riêng bị xì mủ chữa thế nào?", answer="Lavi chưa có tài liệu về bệnh này.",
                tools_called=["lookup_disease_knowledge"])
    result = assess_expert_review(**args)
    assert result["eligible"] and [r["code"] for r in result["reasons"]] == ["NO_SOURCES"]
    assert assess_expert_review(**args, failed_tools=["lookup_disease_knowledge"])["eligible"] is False


@pytest.mark.parametrize("days, violated, expected", [(5, True, True), (9, False, True), (30, False, False), (None, True, False)])
def test_near_harvest_is_suggested(days, violated, expected):
    result = assess_expert_review(
        question="Dùng Ridomil được không?", answer="Ridomil Gold phải chờ 7 ngày sau khi phun mới được hái.",
        tools_called=["query_pesticide_store"],
        allowed_medicines=[] if violated else [RIDOMIL], blocked_medicines=[RIDOMIL] if violated else [],
        harvest_days_left=days, had_phi_violation=violated,
    )
    assert result["eligible"]
    assert any(r["code"] == "NEAR_HARVEST" for r in result["reasons"]) is expected


def test_biological_product_is_not_near_harvest():
    result = assess_expert_review(
        question="Dùng gì cho an toàn?", answer="Dùng Trichoderma Bio tưới gốc.", tools_called=["query_pesticide_store"],
        allowed_medicines=[TRICHO], harvest_days_left=1,
    )
    assert result["eligible"] and not result["suggested"]


def test_offline_answers():
    """Gemini hỏng: câu chào vẫn không gửi được, câu hỏi cách chữa thì gửi được."""
    greeting = offline_router.get_offline_solution(disease_code=None, harvest_days_left=None, user_query="Chào Lavi")
    assert assess_expert_review(question="Chào Lavi", answer=greeting["final_answer"])["eligible"] is False
    treat_q = "Cà chua bị mốc sương chữa thế nào?"
    treat = offline_router.get_offline_solution(disease_code="Tomato___Late_blight", harvest_days_left=5, user_query=treat_q)
    assert assess_expert_review(question=treat_q, answer=treat["final_answer"], harvest_days_left=5,
                                citations=treat["citations"], had_phi_violation=True)["eligible"] is True


def test_image_case_keeps_only_the_id():
    assert image_case_metadata(IMAGE) == {"diagnosis_id": IMAGE["diagnosis_id"]}
    assert image_case_metadata({"class_code": "x"}) is None and image_case_metadata(None) is None


class _Part:
    def __init__(self, text=None, function_call=None):
        self.text, self.function_call = text, function_call


def _reply(text):
    from types import SimpleNamespace
    return SimpleNamespace(candidates=[SimpleNamespace(content=SimpleNamespace(parts=[_Part(text=text)]))])


@pytest.fixture
def run_agent(monkeypatch):
    """Chạy cả lượt với Gemini giả, trả (response, metadata được lưu cùng tin nhắn)."""
    from app.agent import react_agent as module
    from app.agent.resilience import circuit_breaker

    circuit_breaker.reset()
    saved = []
    monkeypatch.setattr(module.gemini_client, "is_available", lambda: True)
    original = module.stm_memory.record_turn

    def record(*args, **kwargs):
        saved.append(kwargs["assistant_metadata"])
        return original(*args, **kwargs)

    monkeypatch.setattr(module.stm_memory, "record_turn", record)

    def run(message, answer, **kwargs):
        monkeypatch.setattr(module.gemini_client, "call_react_turn", lambda *a, **k: _reply(answer))
        return module.react_agent.run(message=message, **kwargs), saved[-1]

    return run


def test_turn_saves_decision_with_the_message(run_agent, monkeypatch):
    monkeypatch.setenv("AGENT_REAL_STREAMING", "false")  # run_agent chỉ giả lập call_react_turn
    response, meta = run_agent("Chào Lavi", "Chào bạn! Bạn cần Lavi xem giúp cây nào?")
    assert response.final_answer.startswith(DRAFT_RECOMMENDATION_TAG)  # nhãn vẫn gắn như cũ
    assert meta["expert_review"]["eligible"] is False and meta["image_case"] is None
    assert response.to_dict()["expert_review"] == meta["expert_review"]

    # Lần hai trả từ bộ nhớ đệm: quyết định phải đi theo
    cached, cached_meta = run_agent("Chào Lavi", "không dùng tới")
    assert cached_meta["cache_hit"] is True and cached_meta["expert_review"]["eligible"] is False
    assert cached.expert_review == cached_meta["expert_review"]


def test_uncertain_image_turn_saves_case_id_and_reason(run_agent):
    response, meta = run_agent(
        "Lavi xem giúp ảnh này", "Theo kết quả nhận diện ảnh (độ tin cậy 60%) có thể là mốc sương.",
        image_context={**IMAGE, "disease_name": "Mốc sương", "plant_name": "Cà chua", "confidence": 0.6, "is_uncertain": True},
    )
    assert meta["image_case"] == {"diagnosis_id": IMAGE["diagnosis_id"]}
    assert response.expert_review["suggested"] is True
    assert response.expert_review["reasons"][0]["code"] == "IMAGE_UNCERTAIN"
