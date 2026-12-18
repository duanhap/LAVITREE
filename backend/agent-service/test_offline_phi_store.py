"""UAT3-12 (loi-code/26): câu trả lời dự phòng phải dùng số ngày cách ly của kho, không dùng số cũ trong tệp."""

import json

from app.agent.resilience import OfflineRouter, _product_key, _with_store_phi


def test_ten_thuoc_so_khop_bo_chu_thuoc_tru_nam():
    assert _product_key("Thuốc trừ nấm Score 250EC") == _product_key("Score 250EC") == "score 250ec"


def test_dung_so_cua_kho_va_khong_sua_tep_goc():
    meds = [{"product_name": "Thuốc trừ nấm Score 250EC", "phi_days": 14}, {"product_name": "Antracol 70WP", "phi_days": 7}]
    out = _with_store_phi(meds, {"score 250ec": 7})
    assert out[0]["phi_days"] == 7
    assert out[1]["phi_days"] == 7
    assert meds[0]["phi_days"] == 14


def test_cau_tra_loi_du_phong_ghi_cach_ly_theo_kho():
    calls = []

    def lookup(code):
        calls.append(code)
        return {"score 250ec": 7}

    answer = OfflineRouter(phi_lookup=lookup).get_offline_solution(
        "Corn_(maize)___Common_rust_", 30, "ngô gỉ sắt")["final_answer"]
    assert calls == ["Corn_(maize)___Common_rust_"]
    assert "cách ly: 7 ngày" in answer
    assert "14 ngày" not in answer


def test_kho_loi_thi_giu_so_trong_tep(tmp_path):
    cache = {"Corn_(maize)___Common_rust_": {
        "disease_code": "Corn_(maize)___Common_rust_", "disease_name_vi": "Gỉ sắt", "plant_name": "Ngô",
        "pathogen": "Nấm", "cultural_measures": ["Cắt lá bệnh."], "biological_measures": [], "citations": [],
        "chemical_measures": [{"product_name": "Thuốc X", "active_ingredient": "A", "dosage": "10ml/16L",
                               "phi_days": 14, "medicine_type": "Hóa học", "is_allowed": True}]}}
    path = tmp_path / "cache.json"
    path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    answer = OfflineRouter(cache_path=path, phi_lookup=lambda code: {}).get_offline_solution(
        "Corn_(maize)___Common_rust_", 30, "ngô gỉ sắt")["final_answer"]
    assert "cách ly: 14 ngày" in answer
