"""26/12: đổi thuốc của bước phun mà mô hình quên ghi liều thì thẻ phải lấy liều của chính thuốc mới, không giữ liều thuốc cũ."""
from types import SimpleNamespace as NS

import pytest

from app.mcp.tools import GENERAL_DOSE_LABEL, NO_DOSE_TEXT, _fill_missing_doses

RIDOMIL, ANTRACOL, ANVIL, PHAN = 1, 2, 3, 4
STORE = [NS(id=RIDOMIL, dosage_instruction="50 g / bình 16 lít", resolved_usage=None),
         NS(id=ANTRACOL, dosage_instruction="40 g / bình 16 lít", resolved_usage=None),
         NS(id=ANVIL, dosage_instruction="Xem nhãn", resolved_usage=None),
         NS(id=PHAN, dosage_instruction="1 kg/m²", resolved_usage=None)]
PLAN = {"id": "p", "disease_code": "Potato___Late_blight", "steps": [
    {"id": "s1", "step_type": "SPRAY", "title": "Phun Ridomil", "product_id": RIDOMIL, "dosage_text": "50 g / bình 16 lít", "notes": "Pha thuốc Ridomil lúc chiều mát."},
    {"id": "s2", "step_type": "SPRAY", "title": "Phun", "product_id": RIDOMIL, "dosage_text": None, "notes": "Ruộng phía sau nhà"}]}


class Store:
    def __init__(self, own=None):
        self.own = own or {}

    def search_medicines(self, disease_code=None, **_):
        if not disease_code:
            return NS(items=STORE)
        return NS(items=[NS(id=m.id, dosage_instruction=m.dosage_instruction, resolved_usage=NS(
            scope="DISEASE" if m.id in self.own else "PACKAGE", dose_text=self.own.get(m.id), dosage_instruction=m.dosage_instruction)) for m in STORE])


def _fill(op, plan=PLAN, own=None):
    ops = [dict(op)]
    _fill_missing_doses(ops, plan, (plan or {}).get("disease_code"), Store(own))
    return ops[0]


def _change(product, step="s1", **more):
    return {"op": "update_step", "step_id": step, "product_id": product, **more}


@pytest.mark.parametrize("given", [{}, {"dosage_text": ""}, {"dosage_text": "50 g / bình 16 lít"}])
def test_new_medicine_gets_its_own_dose(given):
    op = _fill(_change(ANTRACOL, **given))
    assert op["dosage_text"] == GENERAL_DOSE_LABEL + "40 g / bình 16 lít"
    assert op["notes"] == ""  # ghi chú cũ nói về Ridomil


def test_dose_for_this_disease_wins():
    assert _fill(_change(ANTRACOL), own={ANTRACOL: "25 g / bình 16 lít"})["dosage_text"] == "25 g / bình 16 lít"


def test_store_without_a_number_says_so():
    assert _fill(_change(ANVIL))["dosage_text"] == NO_DOSE_TEXT


def test_same_medicine_keeps_its_dose_and_note():
    assert _fill(_change(RIDOMIL)) == _change(RIDOMIL)
    assert _fill(_change(RIDOMIL, dosage_text="30 g / bình 16 lít"))["dosage_text"] == "30 g / bình 16 lít"


def test_farmers_own_note_stays():
    assert "notes" not in _fill(_change(ANTRACOL, step="s2"))


def test_new_steps_are_filled_too():
    op = {"op": "create_plan", "disease_code": "Potato___Late_blight", "steps": [
        {"step_type": "SPRAY", "product_id": RIDOMIL, "title": "Phun"}, {"step_type": "FERTILIZE", "product_id": PHAN, "title": "Bón"},
        {"step_type": "CULTURAL", "title": "Tỉa lá"}, {"step_type": "SPRAY", "product_id": ANTRACOL, "dosage_text": "Theo nhãn, hỏi lại chuyên gia"}]}
    doses = [s.get("dosage_text") for s in _fill(op, plan=None)["steps"]]
    assert doses == [GENERAL_DOSE_LABEL + "50 g / bình 16 lít", "1 kg/m²", None, "Theo nhãn, hỏi lại chuyên gia"]


def test_moving_a_step_changes_nothing():
    move = {"op": "update_step", "step_id": "s1", "scheduled_date": "2026-12-30"}
    assert _fill(move) == move
