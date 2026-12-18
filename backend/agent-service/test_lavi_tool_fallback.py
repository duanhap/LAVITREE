"""
fix/lavi-tool-fallback (UAT 14/12):
1. Một công cụ lỗi (thời tiết, kho thuốc...) không xóa cả câu trả lời; chỉ khi mô hình AI lỗi mới ra câu "Lavi đang bận".
   Không tra thời tiết cho "Việt Nam" / cả miền.
2. Câu trả lời soạn sẵn khi AI bận: chưa rõ ngày hái thì không liệt kê thuốc hóa học; chế phẩm sinh học không bị
   ghi "cách ly 7 ngày", thời gian cách ly lấy đúng từ dữ liệu, 0 hoặc trống thì không ghi.
3. Câu trả lời cho nông dân không còn chữ "PHI".
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

os.environ.setdefault("PERSISTENT_MEMORY_ENABLED", "false")

from app.agent.guardrails import (
    StreamFilterContext,
    filter_stream_segment,
    rewrite_phi_jargon,
)
from app.agent.react_agent import (
    ReActAgent,
    append_tool_outage_note,
    is_vague_location,
    resolve_weather_location,
)
from app.agent.resilience import CACHE_FILE_PATH, OfflineRouter, _phi_suffix, circuit_breaker
from app.mcp.schema import MCPCallResponse

WEATHER_NOTE = "Chưa lấy được dự báo thời tiết lúc này."


class _Part:
    def __init__(self, text=None, function_call=None):
        self.text = text
        self.function_call = function_call


class _Call:
    def __init__(self, name, args):
        self.name = name
        self.args = args


def _reply(*parts):
    content = MagicMock()
    content.parts = list(parts)
    return MagicMock(candidates=[MagicMock(content=content)])


def _run(turns, tool, **run_kwargs):
    """turns: các lượt Gemini lần lượt trả về; tool: hàm giả cho mcp_server.call_tool."""
    circuit_breaker.reset()
    queue = list(turns)
    tool_mock = MagicMock(side_effect=tool)
    with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
         patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=lambda **kw: queue.pop(0)), \
         patch("app.agent.react_agent.mcp_server.call_tool", tool_mock):
        resp = ReActAgent(max_iterations=4).run(**run_kwargs)
    return resp, tool_mock


def _weather_down(tool_name, args):
    return MCPCallResponse(tool=tool_name, is_error=True, result=None,
                           error_code="UPSTREAM_UNAVAILABLE", error_message="Core API /api/v1/weather failed with status 503")


# ---------------- 1. Công cụ lỗi vẫn ra câu trả lời bình thường ----------------

class TestToolFailureKeepsAnswer:
    def test_weather_error_gives_normal_answer_with_one_short_line(self):
        resp, _ = _run(
            [
                _reply(_Part(function_call=_Call("check_weather_risk", {"location": "Đà Lạt"}))),
                _reply(_Part(text="Bạn cắt bỏ lá bệnh và phun chế phẩm sinh học vào sáng sớm.")),
            ],
            _weather_down,
            message="Cà chua bị mốc sương, mai phun được không?",
            location="Đà Lạt",
            harvest_days_left=30,
        )
        assert resp.is_offline_fallback is False
        assert "Bạn cắt bỏ lá bệnh" in resp.final_answer
        assert resp.final_answer.count(WEATHER_NOTE) == 1
        assert "Lavi đang bận" not in resp.final_answer
        assert "503" not in resp.final_answer
        assert circuit_breaker.consecutive_failures == 0

    def test_no_duplicate_line_when_answer_already_says_it(self):
        text = "Chưa lấy được dự báo thời tiết lúc này, bạn xem trời trước khi phun nhé."
        assert append_tool_outage_note(text, ["check_weather_risk"]) == text

    def test_no_line_when_answer_says_weather_is_missing_in_its_own_words(self):
        text = "Do hiện tại chưa có dữ liệu thời tiết cụ thể, bạn nên phun lúc sáng sớm."
        assert append_tool_outage_note(text, ["check_weather_risk"]) == text

    def test_only_one_line_for_several_failed_tools(self):
        out = append_tool_outage_note("Trả lời.", ["check_weather_risk", "query_pesticide_store"])
        assert out.count("lúc này") == 1
        assert "kho thuốc" in out

    def test_llm_failure_still_goes_to_busy_reply(self):
        circuit_breaker.reset()
        with patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=RuntimeError("Gemini 500")):
            resp = ReActAgent(max_iterations=2).run(message="Cà chua bị mốc sương", harvest_days_left=30)
        assert resp.is_offline_fallback is True
        assert "Lavi đang bận" in resp.final_answer


class TestWeatherLocation:
    @pytest.mark.parametrize("place", ["Việt Nam", "Viet Nam", "VN", "cả nước", "Miền Bắc", "Tây Nguyên", "", None])
    def test_vague(self, place):
        assert is_vague_location(place)

    @pytest.mark.parametrize("place", ["Đà Lạt", "Hà Nội", "Đức Trọng, Lâm Đồng", "Hà Nội, Việt Nam"])
    def test_specific(self, place):
        assert not is_vague_location(place)

    def test_resolve_prefers_known_place_over_country(self):
        assert resolve_weather_location("Việt Nam", "Đức Trọng, Lâm Đồng") == "Đức Trọng, Lâm Đồng"
        assert resolve_weather_location("Hà Nội", "Đà Lạt") == "Hà Nội"
        assert resolve_weather_location("Việt Nam", None) is None
        assert resolve_weather_location(None, "Miền Nam") is None

    def test_country_level_weather_is_never_called_without_known_place(self):
        resp, tool_mock = _run(
            [
                _reply(_Part(function_call=_Call("check_weather_risk", {"location": "Việt Nam"}))),
                _reply(_Part(text="Bạn cho Lavi biết vườn ở tỉnh nào để xem thời tiết nhé.")),
            ],
            _weather_down,
            message="Mai phun thuốc được không?",
            harvest_days_left=30,
        )
        tool_mock.assert_not_called()
        assert resp.is_offline_fallback is False
        assert WEATHER_NOTE not in resp.final_answer

    def test_country_level_weather_uses_plan_or_profile_place(self):
        ok = lambda name, args: MCPCallResponse(tool=name, is_error=False, result={"location": args["location"], "rain_probability": 0.1})
        _, tool_mock = _run(
            [
                _reply(_Part(function_call=_Call("check_weather_risk", {"location": "Việt Nam"}))),
                _reply(_Part(text="Trời khô, có thể phun.")),
            ],
            ok,
            message="Mai phun thuốc được không?",
            location="Đà Lạt",
            harvest_days_left=30,
        )
        tool_mock.assert_called_once()
        assert tool_mock.call_args[0][1]["location"] == "Đà Lạt"


# ---------------- 2. Câu trả lời soạn sẵn khi AI bận ----------------

CHEMICALS = ("Ridomil", "Antracol", "Score 250EC")


class TestOfflineTemplate:
    def test_unknown_harvest_lists_no_chemical_product(self):
        answer = OfflineRouter().get_offline_solution("Tomato___Late_blight", None, "cà chua mốc sương")["final_answer"]
        for name in CHEMICALS:
            assert name not in answer
        assert "CHƯA NÊN DÙNG THUỐC HÓA HỌC" in answer
        assert "Trichoderma" in answer

    def test_known_harvest_keeps_real_phi_from_data(self):
        answer = OfflineRouter().get_offline_solution("Tomato___Late_blight", 30, "cà chua mốc sương")["final_answer"]
        assert "Ridomil Gold 68WG" in answer
        assert "(thời gian cách ly: 7 ngày)" in answer

    def test_biological_product_shows_store_withdrawal(self):
        # 18/12/2026: người dùng chốt theo kho, Trichoderma Bacillus cách ly 7 ngày (trước đây tệp ghi 0)
        answer = OfflineRouter().get_offline_solution("Tomato___Late_blight", 30, "cà chua mốc sương")["final_answer"]
        bio_line = next(line for line in answer.splitlines() if "Trichoderma Bacillus" in line)
        assert "cách ly: 7 ngày" in bio_line
        bio_section = answer.split("Biện pháp sinh học")[1].split("Thuốc hóa học")[0]
        assert "Trichoderma Bacillus" in bio_section

    def test_stale_data_with_biological_in_chemical_list(self, tmp_path: Path):
        cache = {
            "Tomato___Late_blight": {
                "disease_code": "Tomato___Late_blight", "disease_name_vi": "Mốc sương", "plant_name": "Cà chua",
                "pathogen": "Nấm", "cultural_measures": ["Cắt lá bệnh."], "biological_measures": [], "citations": [],
                "chemical_measures": [
                    {"product_name": "Chế phẩm sinh học Trichoderma Bacillus", "active_ingredient": "Trichoderma spp.",
                     "medicine_type": "Sinh học", "dosage": "Pha 30g cho bình 16L", "phi_days": None, "is_allowed": True},
                ],
            }
        }
        path = tmp_path / "cache.json"
        path.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        answer = OfflineRouter(cache_path=path).get_offline_solution("Tomato___Late_blight", None, "x")["final_answer"]
        assert "Biện pháp sinh học" in answer
        assert "Trichoderma Bacillus** (Trichoderma spp.): Pha 30g cho bình 16L." in answer

    @pytest.mark.parametrize("phi,expected", [(0, ""), (None, ""), ("", ""), (7, " (thời gian cách ly: 7 ngày)")])
    def test_phi_suffix_never_invents_numbers(self, phi, expected):
        assert _phi_suffix({"phi_days": phi}) == expected

    def test_shipped_cache_matches_core_seed(self):
        data = json.loads(Path(CACHE_FILE_PATH).read_text(encoding="utf-8"))
        for disease in data.values():
            for med in disease["chemical_measures"]:
                assert "sinh học" not in med["product_name"].lower(), med
            for med in disease["biological_measures"]:
                assert med["medicine_type"] == "Sinh học"
        # Số cách ly trong tệp khớp kho và seed của Core (người dùng chốt 18/12/2026)
        phi = {m["product_name"]: m["phi_days"] for d in data.values()
               for m in d["chemical_measures"] + d["biological_measures"]}
        assert phi["Thuốc trừ nấm Score 250EC"] == 7
        assert phi["Chế phẩm sinh học Trichoderma Bacillus"] == 7


# ---------------- 3. Bỏ chữ "PHI" trong câu trả lời ----------------

class TestPhiRewrite:
    @pytest.mark.parametrize(
        "text,expected",
        [
            ("thời gian cách ly (PHI) ngắn hơn", "thời gian cách ly ngắn hơn"),
            ("các thuốc có PHI 7 ngày", "các thuốc có thời gian cách ly 7 ngày"),
            ("PHI: 7 ngày", "thời gian cách ly: 7 ngày"),
            ("thời gian cách ly PHI tối đa 7 ngày", "thời gian cách ly tối đa 7 ngày"),
            ("thời gian cách ly (PHI - Pre-Harvest Interval) ngắn", "thời gian cách ly ngắn"),
            ("Ridomil (PHI) 7 ngày", "Ridomil (thời gian cách ly) 7 ngày"),
            ("thời gian PHI là 7 ngày", "thời gian cách ly là 7 ngày"),
            ("phí vận chuyển 20.000đ, phi công", "phí vận chuyển 20.000đ, phi công"),
        ],
    )
    def test_rewrite(self, text, expected):
        assert rewrite_phi_jargon(text) == expected

    def test_stream_segment_is_rewritten(self):
        ctx = StreamFilterContext(
            effective_harvest_days=30, allowed_terms=frozenset(), phi_terms=frozenset(), banned_terms=frozenset(),
            forbidden_terms=frozenset(), sourced_doses=frozenset(), disease_names={},
        )
        decision, out = filter_stream_segment("Thuốc này có PHI 7 ngày.", ctx)
        assert decision == "emit" and out == "Thuốc này có thời gian cách ly 7 ngày."

    def test_agent_final_answer_has_no_phi(self):
        resp, _ = _run(
            [_reply(_Part(text="Bạn còn 30 ngày nên đủ thời gian cách ly (PHI) của các thuốc trị mốc sương."))],
            _weather_down,
            message="1 tháng nữa mới hái, phun được không",
            harvest_days_left=30,
        )
        assert "PHI" not in resp.final_answer
        assert "đủ thời gian cách ly của các thuốc" in resp.final_answer
