"""Khung "bước tra cứu" cho nông dân: câu suy nghĩ, dòng hành động và câu tóm tắt kết quả theo từng công cụ."""
from __future__ import annotations

import json
import os
import sys
import time
from unittest.mock import patch

import jwt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Dùng chung môi trường test cách ly của TASK-08 (conftest áp TEST_ENV + apply_module_patches cho file này)
from test_task08_streaming_trace import (  # noqa: E402
    TEST_ENV,  # noqa: F401
    MockFunctionCall,
    MockGenAIResponse,
    MockPart,
    apply_module_patches,  # noqa: F401
)

from app.agent.trace_explain import (  # noqa: E402
    GENERIC_SUMMARY,
    GENERIC_THOUGHT,
    build_thought,
    clean_model_thought,
    describe_action,
    guard_text,
    summarize_observation,
)

RIDOMIL = {"name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl-M + Mancozeb", "phi_days": 7, "medicine_type": "Hóa học"}
TRICHO = {"name": "Chế phẩm Trichoderma", "active_ingredient": "Trichoderma spp.", "phi_days": 0, "medicine_type": "Sinh học"}
CTX = {
    "disease_code": "Tomato___Late_blight",
    "location": "Hà Nội",
    "harvest_days": 14,
    "disease_names": {},
    "allowed_medicines": [RIDOMIL, TRICHO],
    "blocked_medicines": [],
}


def _ctx(**over):
    c = dict(CTX)
    c.update(over)
    return c


class TestThought:
    def test_builds_one_sentence_from_planned_tools_in_order(self):
        calls = [
            {"fn_name": "lookup_disease_knowledge", "fn_args": {"disease_code": "Tomato___Late_blight"}},
            {"fn_name": "check_weather_risk", "fn_args": {"location": "Hà Nội", "forecast_hours": 120}},
            {"fn_name": "query_pesticide_store", "fn_args": {"disease_code": "Tomato___Late_blight"}},
        ]
        assert build_thought(calls, CTX) == (
            "Bạn hỏi về cà chua bị mốc sương ở Hà Nội, còn 14 ngày nữa hái. "
            "Lavi sẽ tra sổ tay cách chữa, xem mưa 5 ngày tới, rồi tìm thuốc kịp cách ly."
        )

    def test_unknown_parts_are_left_out(self):
        calls = [{"fn_name": "query_pesticide_store", "fn_args": {}}]
        thought = build_thought(calls, _ctx(location="Việt Nam", harvest_days=None))
        assert thought == "Bạn hỏi về cà chua bị mốc sương. Lavi sẽ tìm thuốc trong cửa hàng."

    def test_later_turns_say_lavi_looks_further(self):
        calls = [{"fn_name": "verify_phi_safety", "fn_args": {"phi_days": 7, "harvest_days_left": 14}}]
        assert build_thought(calls, CTX, first_turn=False) == (
            "Lavi tra tiếp: kiểm tra thuốc có kịp cách ly trước ngày hái không."
        )

    def test_no_calls_falls_back(self):
        assert build_thought([], CTX) == GENERIC_THOUGHT

    def test_model_text_is_kept_after_cleaning(self):
        assert clean_model_thought("**Kiểm tra** thời tiết ở  Hà Nội trước", CTX) == "Kiểm tra thời tiết ở Hà Nội trước"

    def test_model_text_with_function_name_dose_or_blocked_drug_is_dropped(self):
        assert clean_model_thought("Gọi check_weather_risk cho Hà Nội", CTX) is None
        assert clean_model_thought("Pha 50g thuốc cho bình 16 lít", CTX) is None
        blocked = _ctx(harvest_days=3, allowed_medicines=[TRICHO], blocked_medicines=[RIDOMIL])
        assert clean_model_thought("Lavi sẽ khuyên dùng Ridomil Gold cho nhanh", blocked) is None


class TestActionLabels:
    def test_plain_words_with_key_args(self):
        assert describe_action("check_weather_risk", {"location": "Hà Nội"}, CTX) == "Xem dự báo thời tiết ở Hà Nội"
        assert describe_action("query_pesticide_store", {"disease_code": "Tomato___Late_blight"}, CTX) == (
            "Tìm thuốc trị mốc sương trong cửa hàng"
        )
        assert describe_action("lookup_disease_knowledge", {"disease_code": "Potato___Early_blight"}, CTX) == (
            "Tra sổ tay cách chữa đốm vòng"
        )
        assert describe_action("verify_phi_safety", {"phi_days": 7, "harvest_days_left": 14}, CTX) == (
            "Kiểm tra thuốc cách ly 7 ngày có kịp trước ngày hái (còn 14 ngày)"
        )

    def test_plan_title_and_fallbacks(self):
        ctx = _ctx(care_plan={"id": "p1", "title": "Luống cà chua sau nhà"})
        assert describe_action("get_care_plan", {"plan_id": "p1"}, ctx) == "Mở kế hoạch “Luống cà chua sau nhà”"
        assert describe_action("get_care_plan", {"plan_id": "p2"}, ctx) == "Mở kế hoạch chăm vườn"
        assert describe_action("check_weather_risk", {"location": "miền Bắc"}, _ctx(location=None)) == (
            "Xem dự báo thời tiết ở vườn"
        )
        assert describe_action("some_new_tool", {"x": 1}, CTX) == "Tra thêm thông tin"


class TestSummaries:
    def test_weather(self):
        rain = {"location": "Hà Nội", "rainfall_probability_percent": 70, "is_rain": True, "humidity_percent": 90,
                "forecast_hours": 72}
        assert summarize_observation("check_weather_risk", {}, rain, CTX) == (
            "3 ngày tới ở Hà Nội có thể mưa (70%), nên chưa phun, độ ẩm cao 90%, nấm bệnh dễ phát"
        )
        humid = {"location": "Đà Lạt", "rainfall_probability_percent": 10, "is_rain": False, "humidity_percent": 94,
                 "forecast_hours": 12}
        assert "khô ráo" not in summarize_observation("check_weather_risk", {}, humid, CTX)
        dry = {"location": "Hà Nội", "rainfall_probability_percent": 10, "is_rain": False, "humidity_percent": 60,
               "forecast_hours": 120}
        assert summarize_observation("check_weather_risk", {}, dry, CTX) == (
            "5 ngày tới ở Hà Nội khô ráo (khả năng mưa 10%)"
        )
        assert summarize_observation("check_weather_risk", {}, {"skipped": True, "note": "x"}, CTX) == (
            "Chưa biết vườn ở đâu nên Lavi chưa xem thời tiết"
        )

    def test_store(self):
        data = {"total": 2, "disease_code": "Tomato___Late_blight", "items": [RIDOMIL, TRICHO]}
        assert summarize_observation("query_pesticide_store", {}, data, _ctx(store_blocked_count=2)) == (
            "Tìm được 4 thuốc, 2 thuốc kịp cách ly trước ngày hái"
        )
        assert summarize_observation("query_pesticide_store", {}, data, _ctx(store_blocked_count=0)) == (
            "Tìm được 2 thuốc, cả 2 thuốc kịp cách ly trước ngày hái"
        )
        none_ok = {"total": 0, "items": []}
        assert summarize_observation("query_pesticide_store", {}, none_ok, _ctx(store_blocked_count=3)) == (
            "Tìm được 3 thuốc, không thuốc nào kịp cách ly trước ngày hái"
        )
        empty = {"total": 0, "disease_code": "Tomato___Late_blight", "items": []}
        assert summarize_observation("query_pesticide_store", {}, empty, CTX) == "Cửa hàng chưa có thuốc trị mốc sương"
        unknown = summarize_observation("query_pesticide_store", {}, {"items": [TRICHO]},
                                        _ctx(harvest_days=None, store_blocked_count=1))
        assert unknown == "Tìm được 2 thuốc; chưa biết ngày hái nên Lavi chỉ giữ 1 thuốc an toàn"

    def test_phi_names_the_drug_only_when_safe_or_with_khong_kip(self):
        ok = {"phi_days": 7, "harvest_days_left": 14, "is_safe": True, "risk_level": "SAFE"}
        assert summarize_observation("verify_phi_safety", {}, ok, _ctx(allowed_medicines=[RIDOMIL])) == (
            "Ridomil Gold 68WG cần cách ly 7 ngày, còn 14 ngày nữa hái: dùng được"
        )
        late = {"phi_days": 7, "harvest_days_left": 3, "is_safe": False, "risk_level": "CRITICAL_VIOLATION"}
        blocked_ctx = _ctx(harvest_days=3, allowed_medicines=[TRICHO], blocked_medicines=[RIDOMIL])
        assert summarize_observation("verify_phi_safety", {}, late, blocked_ctx) == (
            "Ridomil Gold 68WG cần cách ly 7 ngày, còn 3 ngày nữa hái: không kịp, không dùng"
        )
        # Hai thuốc cùng 7 ngày: không đoán tên
        two = _ctx(allowed_medicines=[RIDOMIL, {"name": "Antracol 70WP", "phi_days": 7}])
        assert summarize_observation("verify_phi_safety", {}, ok, two).startswith("Thuốc cần cách ly 7 ngày")

    def test_knowledge_history_and_plans(self):
        rag = {"disease_code": "Tomato___Late_blight", "total_found": 2,
               "citations": [{"organization": "Cục BVTV"}, {"organization": "Cục BVTV"}]}
        assert summarize_observation("lookup_disease_knowledge", {}, rag, CTX) == "Có 2 tài liệu về mốc sương (Cục BVTV)"
        assert summarize_observation("lookup_disease_knowledge", {}, {"total_found": 0, "citations": []},
                                     _ctx(disease_code=None)) == "Chưa tìm thấy tài liệu, Lavi trả lời thận trọng"
        hist = {"is_authenticated": True, "records": [{"disease_name": "Mốc sương cà chua"}, {}]}
        assert summarize_observation("lookup_farmer_history", {}, hist, CTX) == (
            "Có 2 lần khám lá trước, gần nhất: Mốc sương cà chua"
        )
        assert summarize_observation("list_my_care_plans", {}, {"is_authenticated": True, "total": 3}, CTX) == (
            "Bạn có 3 kế hoạch đang theo dõi"
        )
        plan = {"found": True, "plan": {"title": "Vườn thử", "days_to_harvest": 14, "harvest_date": "2026-12-28"}}
        assert summarize_observation("get_care_plan", {}, plan, CTX) == "Đã mở kế hoạch “Vườn thử”, còn 14 ngày nữa hái"
        assert summarize_observation("propose_care_plan_change", {}, {"status": "PROPOSED"}, CTX) == (
            "Đã soạn đề xuất, chờ bạn duyệt"
        )
        sched = {"status": "PROPOSED", "preview": {"steps": [{}, {}, {}]}}
        assert summarize_observation("suggest_care_schedule", {}, sched, CTX) == "Đã xếp 3 việc vào lịch, chờ bạn duyệt"
        assert summarize_observation("edit_care_plan", {}, {"status": "PROPOSAL_REQUIRED"}, CTX) == (
            "Thay đổi này cần bạn duyệt, Lavi soạn đề xuất"
        )

    def test_errors_become_safe_fallback_lines(self):
        assert summarize_observation("check_weather_risk", {}, {"error": "timeout"}, CTX) == (
            "Chưa lấy được dữ liệu thời tiết, Lavi dùng cách an toàn"
        )
        assert summarize_observation("query_pesticide_store", {}, None, CTX, is_error=True) == (
            "Chưa tra được cửa hàng thuốc, Lavi chỉ khuyên cách làm an toàn"
        )
        assert summarize_observation("unknown_tool", {}, {"error": "x"}, CTX) == (
            "Chưa lấy được dữ liệu, Lavi dùng cách an toàn"
        )

    def test_odd_data_falls_back_to_generic(self):
        assert summarize_observation("check_weather_risk", {}, {"forecast_hours": "abc", "location": 5}, CTX)
        assert summarize_observation("new_tool", {}, {"ok": 1}, CTX) == GENERIC_SUMMARY


class TestNoDoseNoBlockedRule:
    def test_dose_is_never_shown(self):
        assert guard_text("Pha 50g cho bình 16 lít", CTX) is None
        assert guard_text("Dùng 20 ml mỗi bình", CTX) is None

    def test_blocked_or_banned_product_needs_khong_kip_or_bi_cam(self):
        blocked = _ctx(harvest_days=3, allowed_medicines=[TRICHO], blocked_medicines=[RIDOMIL])
        assert guard_text("Có thể dùng Ridomil Gold", blocked) is None
        assert guard_text("Ridomil Gold không kịp cách ly", blocked)
        assert guard_text("Paraquat có trong kho", CTX) is None
        assert guard_text("Paraquat bị cấm ở Việt Nam", CTX)

    def test_history_record_naming_a_banned_product_is_not_shown(self):
        hist = {"is_authenticated": True, "records": [{"disease_name": "Đã phun Paraquat"}]}
        assert summarize_observation("lookup_farmer_history", {}, hist, CTX) == GENERIC_SUMMARY


# ------------------------------------------------------------------------------
# Qua cả luồng SSE
# ------------------------------------------------------------------------------

def _sse(text):
    events = []
    for block in text.strip().split("\n\n"):
        name = data = None
        for line in block.strip().split("\n"):
            if line.startswith("event: "):
                name = line[7:].strip()
            elif line.startswith("data: "):
                data = line[6:].strip()
        if name and data:
            try:
                events.append((name, json.loads(data)))
            except json.JSONDecodeError:
                events.append((name, data))
    return events


def test_sse_events_carry_thought_label_and_summary(monkeypatch):
    monkeypatch.setenv("AGENT_PREFETCH_KNOWLEDGE", "false")  # kiểm câu dựng từ tool do mô hình gọi
    from fastapi.testclient import TestClient

    from app.agent.auth import guest_limiter
    from app.agent.gemini_client import gemini_client
    from app.agent.resilience import circuit_breaker
    from app.main import app
    from app.mcp.schema import MCPCallResponse

    guest_limiter.reset_for_test()
    circuit_breaker.reset()

    def tool(name, args):
        if name == "check_weather_risk":
            return MCPCallResponse(tool=name, result={
                "location": "Hà Nội", "temperature_c": 22.0, "humidity_percent": 70, "rainfall_probability_percent": 80,
                "rainfall_mm": 12.0, "is_rain": True, "risk_level": "HIGH", "recommendation": "Hoãn phun",
                "forecast_hours": 72, "is_simulated": False, "cached_at": "2026-12-14T00:00:00Z",
            })
        return MCPCallResponse(tool=name, is_error=True, result=None, error_code="UPSTREAM_TIMEOUT", error_message="t")

    turns = [
        MockGenAIResponse([
            MockPart(function_call=MockFunctionCall("check_weather_risk", {"location": "Hà Nội", "forecast_hours": 72})),
            MockPart(function_call=MockFunctionCall("query_pesticide_store", {"disease_code": "Tomato___Late_blight"})),
        ]),
        MockGenAIResponse([MockPart(text="Trời sắp mưa, bạn tỉa lá bệnh và chờ trời ráo rồi hãy phun.")]),
    ]
    token = jwt.encode(
        {"sub": "farmer-trace-1", "role": "FARMER", "exp": int(time.time()) + 3600},
        os.environ["JWT_SECRET_KEY"], algorithm="HS256",
    )
    with patch.object(gemini_client, "is_available", return_value=True), \
            patch.object(gemini_client, "call_react_turn", side_effect=turns), \
            patch("app.agent.react_agent.mcp_server.call_tool", side_effect=tool):
        resp = TestClient(app).post("/api/v1/agent/chat", json={
            "message": "Cà chua bị mốc sương, còn 14 ngày nữa hái, có nên phun không?",
            "conversation_id": "conv-trace-explain-1",
            "location": "Hà Nội",
            "harvest_days_left": 14,
            "current_disease_code": "Tomato___Late_blight",
        }, headers={"Authorization": f"Bearer {token}", "Accept": "text/event-stream"})
    assert resp.status_code == 200
    events = _sse(resp.text)
    thought = next(d for n, d in events if n == "thought")["thought"]
    assert thought == (
        "Bạn hỏi về cà chua bị mốc sương ở Hà Nội, còn 14 ngày nữa hái. "
        "Lavi sẽ xem mưa 3 ngày tới, rồi tìm thuốc kịp cách ly."
    )
    labels = [d["label"] for n, d in events if n == "action"]
    assert labels == ["Xem dự báo thời tiết ở Hà Nội", "Tìm thuốc trị mốc sương trong cửa hàng"]
    obs = [d for n, d in events if n == "observation"]
    assert [o["tool"] for o in obs] == ["check_weather_risk", "query_pesticide_store"]
    assert obs[0]["summary"] == "3 ngày tới ở Hà Nội có thể mưa (80%), nên chưa phun"
    assert obs[1]["summary"] == "Chưa tra được cửa hàng thuốc, Lavi chỉ khuyên cách làm an toàn"
    # Dữ liệu thô vẫn còn cho trang quản trị
    assert obs[0]["result"]["rainfall_probability_percent"] == 80


def test_location_comes_from_weather_call_when_request_has_none():
    from app.agent.react_agent import _explain_context

    calls = [{"fn_name": "check_weather_risk", "fn_args": {"location": "Hà Nội"}}]
    ctx = _explain_context({"location": None, "disease_code": "Tomato___Late_blight"}, 14, {}, [], [], calls)
    assert build_thought(calls, ctx).startswith("Bạn hỏi về cà chua bị mốc sương ở Hà Nội, còn 14 ngày nữa hái.")
    vague = [{"fn_name": "check_weather_risk", "fn_args": {"location": "Việt Nam"}}]
    ctx = _explain_context({"location": None, "disease_code": "Tomato___Late_blight"}, None, {}, [], [], vague)
    assert ctx["location"] is None
    ctx = _explain_context({"location": "Hải Dương"}, None, {}, [], [], calls)
    assert ctx["location"] == "Hải Dương"
