"""UAT 20/12 lỗi 6 và 7: Đà Lạt bị ghi thành Thái Bình; hỏi mưa mấy ngày tới chỉ được trả lời hiện tại."""
from app.agent.place_text import place_from_text, places_in_text, same_place
from app.agent.react_agent import pin_new_plan_location
from app.mcp.schema import CheckWeatherRiskOutput
from app.mcp.server import mcp_server


def test_nhan_ra_dia_diem_co_dau_va_khong_dau():
    assert place_from_text("Lập kế hoạch cà chua ở Đà Lạt, hái 05/01/2027") == "Đà Lạt"
    assert place_from_text("lap ke hoach ca chua o da lat") == "Đà Lạt"
    assert place_from_text("vườn tôi tại Lâm Đồng") == "Lâm Đồng"
    assert place_from_text("Thừa Thiên Huế") == "Thừa Thiên Huế"


def test_khong_doan_khi_khong_co_hoac_co_hai_noi():
    assert place_from_text("cà chua bị mốc sương xịt gì") is None
    assert place_from_text("chuyển vườn từ Thái Bình lên Đà Lạt") is None
    assert places_in_text("chuyển vườn từ Thái Bình lên Đà Lạt") == ["Thái Bình", "Đà Lạt"]


def test_khong_nham_chu_trong_tu_khac():
    # "nam" (năm, miền nam) không phải "Hà Nam"; "bình" không phải "Thái Bình"
    assert place_from_text("năm nay mưa nhiều, cây bình thường") is None


def test_ke_hoach_moi_lay_noi_nguoi_dung_vua_noi():
    args = {
        "operations": [{"op": "create_plan", "plant_name": "Cà chua", "location": "Thái Bình"}],
        "summary": "Tạo kế hoạch",
    }
    pinned = pin_new_plan_location(args, "Đà Lạt")
    assert pinned["operations"][0]["location"] == "Đà Lạt"
    assert args["operations"][0]["location"] == "Thái Bình"  # không sửa đối tượng gốc


def test_giu_nguyen_khi_da_dung_hoac_khong_phai_tao_moi():
    same = {"operations": [{"op": "create_plan", "location": "TP. Đà Lạt, Lâm Đồng"}]}
    assert pin_new_plan_location(same, "Đà Lạt") is same
    other_op = {"operations": [{"op": "update_plan", "location": "Thái Bình"}]}
    assert pin_new_plan_location(other_op, "Đà Lạt") is other_op
    assert same_place("Đà Lạt", "tp da lat")


def test_thoi_tiet_co_mua_tung_ngay():
    data = {
        "location": "Đà Lạt", "temperature_c": 18, "humidity_percent": 80, "rainfall_probability_percent": 20,
        "rainfall_mm": 0, "is_rain": False, "risk_level": "LOW", "recommendation": "", "forecast_hours": 12,
        "is_simulated": False, "cached_at": "2026-12-21T00:00:00Z",
        "days": [{"date": "2026-12-22", "rain_probability_percent": 70, "rain_mm": 4.2}],
    }
    assert CheckWeatherRiskOutput.model_validate(data).days[0]["rain_probability_percent"] == 70
    data.pop("days")
    assert CheckWeatherRiskOutput.model_validate(data).days == []


def test_mo_ta_cong_cu_thoi_tiet_nhac_tra_loi_tung_ngay():
    tool = next(t for t in mcp_server.list_tools() if t.name == "check_weather_risk")
    assert "từng ngày" in tool.description
