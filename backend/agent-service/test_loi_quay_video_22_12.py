"""Bốn lỗi gặp khi quay video demo ngày 22/12/2026: số ngày hái, thời tiết, khung đỏ trống, nhãn bệnh của bài."""
import json
from unittest.mock import MagicMock, patch

import pytest

import test_knowledge_prefetch as prefetch
from app.agent.disease_mentions import wants_reference_images
from app.agent.guardrails import PHI_WARNING_TITLE, post_filter_response
from app.agent.memory import refines_harvest_range, stm_memory
from app.agent.react_agent import _asks_weather
from app.agent.resilience import circuit_breaker
from app.rag.pipeline import HybridRagPipeline
from app.rag.schema import SegmentArticleRequest
from test_task41_real_streaming import MockChunk, MockPart

TEST_ENV = {**prefetch.TEST_ENV, "GEMINI_API_KEY": "test-key"}
ASK = "Vườn cà chua ở Đà Lạt bị bệnh, {} Tôi nên làm gì trước, thuốc nào dùng được, mấy ngày tới có mưa không?"
WEATHER = {"location": "Đà Lạt", "is_rain": True, "humidity_percent": 90, "risk_level": "HIGH"}


@pytest.fixture(autouse=True)
def _fresh():
    circuit_breaker.reset()
    yield
    circuit_breaker.reset()


def _turn(message, **kwargs):
    tools = {**prefetch._both(prefetch._store()), "check_weather_risk": prefetch._ok("check_weather_risk", WEATHER)}
    events, prompts, calls = prefetch._run(
        [[MockChunk([MockPart(text="Bạn ngắt bỏ lá bệnh.")])]], tools, message=message, disease_code=prefetch.BLIGHT, **kwargs
    )
    return dict(events)["final_answer"], prompts[0][-1]["parts"][0]["text"], calls


@pytest.mark.parametrize("known,said,expected", [
    (0, 5, True), (7, 10, True), (7, 14, True), (14, 20, True), (30, 60, True),
    (7, 20, False), (14, 40, False), (10, 12, False), (7, 3, False), (7, 7, False), (None, 5, False), (7, None, False),
])
def test_said_days_inside_the_chosen_range_win(known, said, expected):
    assert refines_harvest_range(known, said) is expected


def test_ten_days_typed_beats_one_to_two_weeks_chosen_and_is_remembered():
    conv = "video-harvest"
    stm_memory.clear(conv)
    who = {"conversation_id": conv, "owner_id": "guest:video", "harvest_days_left": 7}
    assert "kỳ thu hoạch: 10 ngày" in _turn(ASK.format("10 ngày nữa hái."), **who)[1]
    assert "kỳ thu hoạch: 10 ngày" in _turn("Thế dùng thuốc gì?", **who)[1]
    # Xa hơn hẳn khoảng đã chọn, hoặc gần hơn: vẫn theo số nhỏ
    stm_memory.clear(conv)
    assert "kỳ thu hoạch: 7 ngày" in _turn("25 ngày nữa hái, dùng thuốc gì?", **who)[1]
    stm_memory.clear(conv)
    assert "kỳ thu hoạch: 3 ngày" in _turn("3 ngày nữa hái, dùng thuốc gì?", **who)[1]


def test_weather_question_is_always_looked_up():
    _, sent, calls = _turn(ASK.format("30 ngày nữa hái."))
    assert sorted(calls) == ["check_weather_risk", "lookup_disease_knowledge", "query_pesticide_store"]
    assert "THỜI TIẾT ĐÃ TRA SẴN" in sent and '"risk_level": "HIGH"' in sent
    assert "check_weather_risk" not in _turn("Vườn ở Đà Lạt, dùng thuốc gì?")[2]
    assert "check_weather_risk" not in _turn("Mấy ngày tới có mưa không?")[2]  # chưa biết vườn ở đâu


@pytest.mark.parametrize("text,yes", [
    ("mấy ngày tới có mưa không?", True), ("Thời tiết tuần này sao", True), ("mai mua ko", True), ("trời sắp mưa chưa", True),
    ("sau mưa lá bị đốm nâu", False), ("mưa nhiều nên lá thối, dùng thuốc gì", False), ("thuốc này bao nhiêu tiền", False),
])
def test_asks_weather(text, yes):
    assert _asks_weather(text) is yes


def test_red_box_names_what_was_excluded():
    med = lambda name, phi, ok=True: {"name": name, "active_ingredient": "X", "phi_days": phi, "is_allowed": ok, "medicine_type": "Hóa học"}
    out = post_filter_response("Bạn ngắt lá bệnh.", 10, had_phi_violation=True, name_excluded=True, blocked_medicines=[med("Ridomil Gold", 14)])
    assert PHI_WARNING_TITLE in out and "Không kịp: Ridomil Gold cần cách ly 14 ngày" in out
    many = [med(f"Thuốc số {i}", 14) for i in range(6)]
    out = post_filter_response("Bạn ngắt lá bệnh.", 10, had_phi_violation=True, name_excluded=True, blocked_medicines=many)
    assert out.count("Không kịp:") == 3 and "Và 3 thuốc khác" in out
    banned = post_filter_response("Bạn ngắt lá bệnh.", 10, had_phi_violation=True, name_excluded=True, blocked_medicines=[med("Thuốc lạ", 14, ok=False)])
    assert "Thuốc lạ" not in banned
    unknown = post_filter_response("Bạn ngắt lá bệnh.", None, had_phi_violation=True, name_excluded=True, blocked_medicines=many)
    assert PHI_WARNING_TITLE in unknown and "Thuốc số" not in unknown  # chưa biết ngày hái: không kể tên thuốc nào


def _segment(segments, meta_class, model_class=None):
    payload = {"segments": [
        {"id": f"P{i}", "text": f"Đoạn {i} nói về cách nhận biết bệnh trên lá cây cà chua.", "unit_type": "SYMPTOMS", "model_class": c}
        for i, c in enumerate(segments, 1)
    ], "metadata": {"model_class": meta_class}}
    client = MagicMock()
    client.models.generate_content.return_value = MagicMock(text=json.dumps(payload))
    with patch("google.genai.Client", return_value=client):
        out = HybridRagPipeline.segment_and_label_article(
            MagicMock(), SegmentArticleRequest(article_text="Một số bệnh hại cà chua. " * 5, model_class=model_class))
    return out, client.models.generate_content.call_args.kwargs["contents"]


def test_each_segment_keeps_its_own_disease():
    blight, mosaic = "Tomato___Late_blight", "Tomato___Tomato_mosaic_virus"
    out, prompt = _segment([blight, blight, mosaic, "Bịa_ra", None], mosaic)
    assert [s.model_class for s in out.segments] == [blight, blight, mosaic, None, None]
    assert out.metadata.model_class == blight  # theo số đoạn, không theo mã đoán cho cả bài
    assert blight in prompt and mosaic in prompt  # AI được đưa đúng danh sách mã, không phải tự nhớ
    assert _segment([blight, blight], mosaic, model_class=mosaic)[0].metadata.model_class == mosaic  # Admin đã chọn thì thôi


@pytest.mark.parametrize("text,named,yes", [
    ("Bệnh mốc sương trông thế nào?", "x", True), ("lá cà chua bị đốm nâu", None, True), ("la bi vang la benh gi", None, True),
    ("Tôi phun Ridomil Gold được không?", None, False), ("Lập kế hoạch chăm vườn cho tôi theo các bước đó nhé", None, False),
    # 23/12: ảnh kèm cả khi không hỏi về mặt bệnh
    ("lap ke hoach cham vuon cam sanh o Vinh Long bi vang la gan xanh giup tui", None, False),
    ("cây héo thì tưới bao nhiêu nước", None, False), ("thuốc này có ảnh hưởng tới ong không", None, False),
    ("tình hình mưa tuần này sao", None, False), ("có phải phun lại không", None, False), ("lá vàng thì bón phân gì", None, False),
    ("đốm này có phải là mốc sương không", "x", True), ("cho xem ảnh bệnh đốm vòng", "x", True), ("lá ngô có vết dài màu xám", None, True),
    ("bệnh đốm vòng dùng thuốc gì", "x", False), ("Vườn cà chua bị bệnh mốc sương, tôi nên làm gì trước, có mưa không?", "x", False),
])
def test_reference_images_only_when_they_help(text, named, yes):
    assert wants_reference_images(text, named) is yes
