"""Web thật 26/12: Lavi không nhận tên 10/26 bệnh khi nông dân gõ chữ, nên không dùng liều riêng của cây đó."""
import pytest

from app.agent.disease_mentions import _CODES_BY_SUFFIX, disease_from_text
from app.agent.crop_diseases import _NAMES
from app.agent.follow_up import is_general_turn
from app.agent.unsupported import unsupported_subject
from app.rag.disease_codes import canonical_disease_code
from app.rag.pipeline import ALL_38_MODEL_CLASSES

SQUASH, CHERRY = "Squash___Powdery_mildew", "Cherry_(including_sour)___Powdery_mildew"
CITRUS, RUST = "Orange___Haunglongbing_(Citrus_greening)", "Apple___Cedar_apple_rust"
ESCA, LEAF = "Grape___Esca_(Black_Measles)", "Grape___Leaf_blight_(Isariopsis_Leaf_Spot)"


def test_every_disease_has_a_name():
    named = set(_NAMES) | {c for codes in _CODES_BY_SUFFIX.values() for c in codes}
    assert {c for c in ALL_38_MODEL_CLASSES if not c.endswith("healthy")} <= named


@pytest.mark.parametrize("text,code", [
    ("Bí đỏ nhà tôi bị phấn trắng, dùng Antracol 70WP thì pha liều bao nhiêu?", SQUASH),
    ("bi do nha toi bi phan trang pha lieu bao nhieu", SQUASH), ("bệnh phấn trắng trên bí ngô", SQUASH),
    ("cay bi bi phan trang", SQUASH), ("anh dao bi phan trang", CHERRY), ("cherry bị phấn trắng", CHERRY),
    ("táo bị gỉ sắt", RUST), ("tao bi ri sat phun gi", RUST), ("táo bị vảy táo", "Apple___Apple_scab"),
    ("vuon tao bi thoi den", "Apple___Black_rot"), ("nho bị sởi đen", ESCA), ("nho bi soi den", ESCA), ("nho bị cháy lá", LEAF),
    ("dâu bị cháy lá", "Strawberry___Leaf_scorch"), ("dau tay bi chay la", "Strawberry___Leaf_scorch"),
    ("bệnh vàng lá gân xanh chữa được không", CITRUS), ("cam bi vang la gan xanh", CITRUS), ("dao bi dom vi khuan", "Peach___Bacterial_spot"),
    ("Vườn này có phải lo không? Nho bị thối đen rồi", "Grape___Black_rot"),
])
def test_named_disease(text, code):
    assert disease_from_text(text) == code


@pytest.mark.parametrize("text", [
    "bị phấn trắng thì phun gì", "cà chua bị phấn trắng", "ca chua bi phan trang", "cay bi phan trang", "lúa bị cháy lá", "cà chua bị cháy lá",
    "cà chua bị vàng lá gân xanh", "bí đỏ không bị phấn trắng", "bí đỏ có phải bị phấn trắng không", "nho và táo bị thối đen",
    "bí đỏ bị phấn trắng, cà chua bị sương mai", "táo bị đốm vòng", "dâu tằm bị cháy lá",
])
def test_unclear_stays_unclear(text):
    assert disease_from_text(text) is None


def test_follows_the_disease_being_discussed():
    assert disease_from_text("phấn trắng thì pha liều bao nhiêu", SQUASH) == SQUASH
    assert disease_from_text("phấn trắng thì pha liều bao nhiêu", "Tomato___Late_blight") is None


@pytest.mark.parametrize("text,code", [
    ("cà chua bị sương mai", "Tomato___Late_blight"), ("ngô bị gỉ sắt", "Corn_(maize)___Common_rust_"), ("ngô bị cháy lá lớn", "Corn_(maize)___Northern_Leaf_Blight"),
    ("cà chua bị đốm vi khuẩn", "Tomato___Bacterial_spot"), ("cam thay ca chua bi moc la xam, dom vong dong tam corynespora", "Tomato___Target_Spot"),
])
def test_old_names_still_work(text, code):
    assert disease_from_text(text) == code


def test_guessed_code_and_side_uses():
    assert canonical_disease_code("Pumpkin___Powdery_mildew", ALL_38_MODEL_CLASSES) == SQUASH
    assert unsupported_subject("nho bị thối đen với thán thư") is None
    assert not is_general_turn("nho bị thối đen", "ok", [], False, None, None)
