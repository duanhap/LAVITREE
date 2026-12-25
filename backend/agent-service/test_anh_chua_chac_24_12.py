"""Web thật 24/12: ảnh nho bị đoán khoai tây (chưa chắc), câu hỏi sau Lavi vẫn chỉ cách chữa khoai tây."""
import pytest

import test_knowledge_prefetch as prefetch
from app.agent import unsure_photo
from app.agent.memory import stm_memory
from app.agent.resilience import circuit_breaker
from test_task41_real_streaming import MockChunk, MockPart

TEST_ENV = prefetch.TEST_ENV
GUESS = "Potato___Early_blight"
WHO = {"conversation_id": "anh-chua-chac", "owner_id": "guest:anh"}


def _photo(uncertain=True):
    return {"class_code": GUESS, "disease_name": "Bệnh đốm vòng khoai tây", "plant_name": "Khoai tây",
            "confidence": 0.878, "is_uncertain": uncertain, "top3": []}


@pytest.fixture(autouse=True)
def _fresh():
    circuit_breaker.reset()
    stm_memory.clear(WHO["conversation_id"])
    unsure_photo.remember(WHO["conversation_id"], WHO["owner_id"], None)
    yield
    circuit_breaker.reset()


def _turn(message, **kwargs):
    events, prompts, calls = prefetch._run(
        [[MockChunk([MockPart(text="Bạn chụp lại lá nhé.")])]], prefetch._both(prefetch._store()), message=message,
        **{"disease_code": None, **WHO, **kwargs}
    )
    text = prompts[0][-1]["parts"][0]["text"] if prompts else ""
    return dict(events)["final_answer"]["answer"], text, calls


def _remembered():
    return stm_memory.get_session_context(WHO["conversation_id"], owner_id=WHO["owner_id"])["disease_code"]


def test_follow_up_does_not_treat_the_guessed_disease():
    _turn("lá này bị bệnh gì, chữa sao", disease_code=GUESS, image_context=_photo())
    assert _remembered() is None
    for ask in ("thế giờ phun thuốc gì cho khỏi", "chữa sao"):
        answer, prompt, calls = _turn(ask)
        assert "chưa chắc là bệnh gì" in answer and "Chụp lại" in answer and "chuyên gia" in answer
        assert not prompt and not calls  # không gọi mô hình, không tra kho
    assert _remembered() is None


def test_general_question_still_answered_without_the_guess():
    _turn("lá này bị bệnh gì", disease_code=GUESS, image_context=_photo())
    _, prompt, _ = _turn("Phun thuốc xong bao lâu thì được hái?")
    assert "ẢNH GỬI TRƯỚC ĐÓ CHƯA CHẮC BỆNH" in prompt


def test_naming_the_disease_or_a_sure_photo_ends_it():
    _turn("lá này bị bệnh gì", disease_code=GUESS, image_context=_photo())
    answer, prompt, _ = _turn("cà chua bị mốc sương thì phun thuốc gì")
    assert "chưa chắc là bệnh gì" not in answer and "CHƯA CHẮC BỆNH" not in prompt
    assert "CHƯA CHẮC BỆNH" not in _turn("thế phun thuốc gì")[1]

    _turn("lá này bị bệnh gì", disease_code=GUESS, image_context=_photo())
    _turn("còn lá này", disease_code=GUESS, image_context=_photo(uncertain=False))
    answer, prompt, _ = _turn("thế giờ phun thuốc gì")
    assert "chưa chắc là bệnh gì" not in answer and prompt
    assert _remembered() == GUESS


@pytest.mark.parametrize("text,yes", [
    ("thế giờ phun thuốc gì cho khỏi", True), ("chữa sao", True), ("chua the nao", True), ("giờ làm sao đây", True),
    ("có thuốc nào trị không", True), ("Phun thuốc xong bao lâu thì được hái?", False), ("mai có mưa không", False),
    ("lá nho này phun thuốc gì", False), ("Mancozeb phun được không", False), ("lá bị đốm nâu thì trị sao", False),
    ("10 ngày nữa hái, phun thuốc gì", False), ("mua thuốc ở đâu", False), ("cảm ơn", False),
    ("cây chưa ra hoa", False), ("trời gió có phun được không", False),
])
def test_asks_cure_only(text, yes):
    assert unsure_photo.asks_cure_only(text) is yes
