"""
Bộ kiểm thử nghiệm thu toàn diện cho TASK-32:
1. `PesticideItem` nhận đầy đủ `unit` (`Chai`/`Gói`/`Bao`/`m³`...) và `resolved_usage`
   (`DISEASE` | `PLANT` | `PACKAGE` | `NONE`), không bị Pydantic bỏ rơi.
2. Sản phẩm chỉ có liều cây (`resolved_usage.scope = "PLANT"`, bao bì `dosage_instruction = ""` hoặc `null`)
   KHÔNG làm ném `ConnectionError` cho cả danh sách.
3. Giữ nguyên hành vi fail-closed: thiếu `phi_days` cho thuốc (không phải vật tư canh tác) vẫn bị từ chối.
4. `react_agent` + `strip_unsourced_dosage` công nhận liều trong `resolved_usage` là liều có nguồn,
   KHÔNG xóa nhầm liều theo cây/bệnh của Lavi khi liều bao bì rỗng hoặc khác.
5. `PromptRegistry` đăng ký sẵn `v1.1` (Crop-Aware Dosage & Unit) bên cạnh `v1.0` và rollback được.
"""

import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import httpx

current_dir = os.path.dirname(os.path.abspath(__file__))
if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

from app.agent.gemini_client import gemini_client
from app.agent.guardrails import keep_resolved_dosage_only, strip_unsourced_dosage
from app.agent.react_agent import react_agent
from app.agent.resilience import circuit_breaker
from app.mcp import tools
from app.mcp.client import without_copied_crop_dose
from app.mcp.schema import MCPCallResponse, PesticideItem, QueryPesticideStoreOutput, ResolvedUsage
from app.observability.prompt_registry import PromptRegistry


class MockPart:
    def __init__(self, function_call=None, text=None):
        self.function_call = function_call
        self.text = text


class MockFunctionCall:
    def __init__(self, name, args):
        self.name = name
        self.args = args


class MockGenAIResponse:
    def __init__(self, parts):
        self.candidates = [SimpleNamespace(content=SimpleNamespace(parts=parts))]


def _fake_core_response(payload):
    transport = httpx.MockTransport(lambda _req: httpx.Response(200, json=payload))
    return patch("app.mcp.client._shared_client", httpx.Client(transport=transport))


class Task32CropDosageAndUnitTests(unittest.TestCase):
    def setUp(self):
        circuit_breaker.reset()

    def test_01_pesticide_item_preserves_unit_and_all_four_resolved_scopes(self):
        payload = {
            "total": 4,
            "disease_code": "Tomato___Late_blight",
            "is_fallback": False,
            "items": [
                {
                    "id": 1,
                    "name": "Thuốc đặc trị Mốc sương A",
                    "active_ingredient": "Azoxystrobin",
                    "medicine_type": "Hóa học",
                    "price": 120000,
                    "unit": "Chai",
                    "dosage_instruction": "Pha 20ml/16L (bao bì)",
                    "phi_days": 7,
                    "is_allowed": True,
                    "resolved_usage": {
                        "scope": "DISEASE",
                        "plant_name": "Cà chua",
                        "dosage_instruction": "Pha 25ml cho bình 25L, phun ướt đều mặt dưới lá.",
                        "dose_text": "25 ml / bình 25 lít",
                        "method": "Phun qua lá",
                        "time_of_day": ["Sáng sớm", "Chiều mát"],
                        "source_url": "https://example.org/label-a",
                        "is_verified": True,
                    },
                },
                {
                    "id": 2,
                    "name": "Trichoderma Bacillus",
                    "active_ingredient": "Trichoderma spp.",
                    "medicine_type": "Sinh học",
                    "price": 85000,
                    "unit": "Gói",
                    "dosage_instruction": "",  # Bao bì trống nhưng có liều cây!
                    "phi_days": 0,
                    "is_allowed": True,
                    "resolved_usage": {
                        "scope": "PLANT",
                        "plant_name": "Cà chua",
                        "dosage_instruction": "Pha 40g cho bình 25L, tưới gốc định kỳ 7-10 ngày.",
                        "dose_text": "40 g / bình 25 lít",
                        "method": "Tưới gốc",
                        "is_verified": True,
                    },
                },
                {
                    "id": 3,
                    "name": "Vôi bột nông nghiệp",
                    "active_ingredient": "CaO",
                    "medicine_type": "Vật tư canh tác",
                    "price": 150000,
                    "unit": "Bao",
                    "dosage_instruction": "Rắc 30kg/1000m2 trước khi làm đất.",
                    "phi_days": None,
                    "is_allowed": True,
                    "resolved_usage": {
                        "scope": "PACKAGE",
                        "plant_name": "Cà chua",
                        "dosage_instruction": "Rắc 30kg/1000m2 trước khi làm đất.",
                        "is_verified": False,
                    },
                },
                {
                    "id": 4,
                    "name": "Giá thể xử lý đất",
                    "active_ingredient": "Than bùn hữu cơ",
                    "medicine_type": "Vật tư canh tác",
                    "price": 450000,
                    "unit": "m³",
                    "dosage_instruction": None,  # null từ DB không làm vỡ cả list
                    "phi_days": None,
                    "is_allowed": True,
                    "resolved_usage": {
                        "scope": "NONE",
                        "plant_name": "Cà chua",
                        "is_verified": False,
                    },
                },
            ],
        }

        with _fake_core_response(payload):
            res = tools.query_pesticide_store(disease_code="Tomato___Late_blight")

        self.assertEqual(res["total"], 4)
        by_id = {item["id"]: item for item in res["items"]}

        self.assertEqual(by_id[1]["unit"], "Chai")
        self.assertEqual(by_id[1]["resolved_usage"]["scope"], "DISEASE")
        self.assertEqual(by_id[1]["resolved_usage"]["dose_text"], "25 ml / bình 25 lít")

        self.assertEqual(by_id[2]["unit"], "Gói")
        self.assertEqual(by_id[2]["dosage_instruction"], "")
        self.assertEqual(by_id[2]["resolved_usage"]["scope"], "PLANT")
        self.assertIn("40g cho bình 25L", by_id[2]["resolved_usage"]["dosage_instruction"])

        self.assertEqual(by_id[3]["unit"], "Bao")
        self.assertEqual(by_id[3]["resolved_usage"]["scope"], "PACKAGE")

        self.assertEqual(by_id[4]["unit"], "m³")
        self.assertEqual(by_id[4]["dosage_instruction"], "")
        self.assertEqual(by_id[4]["resolved_usage"]["scope"], "NONE")

    def test_02_missing_phi_still_fails_closed_for_pesticide(self):
        payload = {
            "total": 1,
            "items": [
                {
                    "id": 9,
                    "name": "Thuốc thiếu PHI",
                    "medicine_type": "Hóa học",
                    "price": 50000,
                    "unit": "Chai",
                    "dosage_instruction": "",
                    "phi_days": None,
                    "is_allowed": True,
                    "resolved_usage": {
                        "scope": "PLANT",
                        "dosage_instruction": "Pha 10ml/16L",
                    },
                }
            ],
        }
        with _fake_core_response(payload):
            with self.assertRaises(ConnectionError):
                tools.query_pesticide_store(disease_code="Tomato___Late_blight")

    def test_03_default_unit_when_legacy_payload_omits_unit(self):
        item = PesticideItem.model_validate(
            {
                "id": 10,
                "name": "Legacy Med",
                "medicine_type": "Hóa học",
                "price": 10000,
                "dosage_instruction": "Pha 20g/16L",
                "phi_days": 7,
                "is_allowed": True,
            }
        )
        self.assertEqual(item.unit, "Chai")
        self.assertIsNone(item.resolved_usage)

    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "call_react_turn")
    @patch("app.agent.react_agent.mcp_server.call_tool")
    def test_04_strip_unsourced_dosage_accepts_resolved_plant_dosage(
        self, mock_tool, mock_react, _mock_avail
    ):
        """
        Khi sản phẩm có liều bao bì rỗng nhưng có resolved_usage.scope='PLANT' (40g/25L),
        post-filter strip_unsourced_dosage KHÔNG được xóa câu liều 40g/25L trong câu trả lời của Lavi.
        """
        mock_tool.return_value = MCPCallResponse(
            tool="query_pesticide_store",
            result={
                "total": 1,
                "disease_code": "Tomato___Late_blight",
                "is_fallback": False,
                "items": [
                    {
                        "id": 3,
                        "name": "Trichoderma Bacillus",
                        "active_ingredient": "Trichoderma spp.",
                        "medicine_type": "Sinh học",
                        "price": 85000,
                        "unit": "Gói",
                        "dosage_instruction": "",
                        "phi_days": 0,
                        "is_allowed": True,
                        "availability": "IN_STOCK",
                        "resolved_usage": {
                            "scope": "PLANT",
                            "plant_name": "Cà chua",
                            "dosage_instruction": "Pha 40g cho bình 25L, tưới gốc cho cây cà chua.",
                            "dose_text": "40g / bình 25L",
                            "method": "Tưới gốc",
                            "is_verified": True,
                        },
                    }
                ],
            },
        )
        mock_react.side_effect = [
            MockGenAIResponse(
                [
                    MockPart(
                        text="Kiểm tra kho thuốc sinh học cho cà chua",
                        function_call=MockFunctionCall(
                            "query_pesticide_store", {"disease_code": "Tomato___Late_blight"}
                        ),
                    )
                ]
            ),
            MockGenAIResponse(
                [
                    MockPart(
                        text="Bạn có thể dùng Trichoderma Bacillus (đơn vị: Gói, PHI = 0 ngày). "
                        "Liều dùng cho cây cà chua: pha 40g cho bình 25L để tưới gốc."
                    )
                ]
            ),
        ]

        res = react_agent.run(
            message="Cà chua bị mốc sương, 2 ngày nữa thu hoạch, dùng chế phẩm gì?",
            disease_code="Tomato___Late_blight",
            harvest_days_left=2,
        )
        self.assertIn("40g", res.final_answer)
        self.assertIn("25L", res.final_answer)
        self.assertIn("Gói", res.final_answer)

    def _run_with_package_and_crop_dose(self, scope, answer):
        item = {
            "id": 1, "name": "Trichoderma Bacillus", "active_ingredient": "Trichoderma spp.",
            "medicine_type": "Sinh học", "price": 85000, "unit": "Gói",
            "dosage_instruction": "Pha 50g cho bình 16L", "phi_days": 0, "is_allowed": True,
            "availability": "IN_STOCK",
            "resolved_usage": {"scope": scope, "plant_name": "Cà chua", "is_verified": True,
                               "dosage_instruction": "Pha 20g cho bình 16L"},
        }
        if scope == "PACKAGE":
            item["resolved_usage"]["dosage_instruction"] = item["dosage_instruction"]
        tool_result = {"total": 1, "disease_code": "Tomato___Late_blight", "is_fallback": False, "items": [item]}
        call = MockFunctionCall("query_pesticide_store", {"disease_code": "Tomato___Late_blight"})
        with patch.object(gemini_client, "is_available", return_value=True), \
                patch.object(gemini_client, "call_react_turn") as mock_react, \
                patch("app.agent.react_agent.mcp_server.call_tool") as mock_tool:
            response = MCPCallResponse(tool="query_pesticide_store", result=tool_result)
            mock_tool.return_value = response
            mock_react.side_effect = [
                MockGenAIResponse([MockPart(text="Tra kho", function_call=call)]),
                MockGenAIResponse([MockPart(text=answer)]),
            ]
            res = react_agent.run(
                message="Cà chua bị mốc sương, dùng chế phẩm gì?",
                disease_code="Tomato___Late_blight", harvest_days_left=30,
            )
        return res.final_answer, response.result["items"][0]

    def test_06_package_dosage_is_not_a_source_when_crop_dosage_exists(self):
        for scope in ("DISEASE", "PLANT"):
            answer, sent_to_llm = self._run_with_package_and_crop_dose(
                scope, "Trichoderma Bacillus pha 50g cho bình 16L."
            )
            self.assertNotIn("50g", answer, scope)
            self.assertIn("Đã lược bỏ liều lượng", answer, scope)
            self.assertEqual(sent_to_llm["dosage_instruction"], "", scope)

            answer, _ = self._run_with_package_and_crop_dose(
                scope, "Trichoderma Bacillus pha 20g cho bình 16L."
            )
            self.assertIn("20g", answer, scope)

        # Chỉ có liều bao bì thì vẫn dùng được
        answer, sent_to_llm = self._run_with_package_and_crop_dose(
            "PACKAGE", "Trichoderma Bacillus pha 50g cho bình 16L."
        )
        self.assertIn("50g", answer)
        self.assertEqual(sent_to_llm["dosage_instruction"], "Pha 50g cho bình 16L")

    def test_07_package_dosage_kept_when_crop_rule_has_no_dose(self):
        for resolved in (None, {"scope": "NONE"}, {"scope": "PLANT", "method": "Tưới gốc"}):
            med = {"dosage_instruction": "Pha 50g", "resolved_usage": resolved}
            self.assertEqual(keep_resolved_dosage_only(med), med)

    def test_08_dosage_compared_as_whole_number_not_substring(self):
        removed = [
            ("Pha 5 g.", "25 g"), ("Pha 5ml.", "0,5 ml"), ("Pha 50 g.", "150g"),
            ("Pha 2 l.", "2 lọ, 16 lít"), ("Pha 10-25 g.", "20-25 g"), ("Pha 25 ml.", "25 g"),
        ]
        for answer, source in removed:
            self.assertIn("Đã lược bỏ", strip_unsourced_dosage(answer, [source]), (answer, source))
        kept = [
            ("Pha 25 g.", "25gram"), ("Pha 0.5 kg.", "0,5kg"), ("Pha 20 g.", "20 - 25 g"),
            ("Pha 25 gam.", "20–25 g"), ("Pha 20-25 g.", "20–25 gam"), ("Pha 16 lít.", "bình 16L"),
        ]
        for answer, source in kept:
            self.assertEqual(strip_unsourced_dosage(answer, [source]), answer, (answer, source))
        # Hai nguồn không được ghép thành một liều mới
        self.assertIn("Đã lược bỏ", strip_unsourced_dosage("Pha 12 g.", ["số 1", "2 g"]))

    def test_05_prompt_registry_includes_v1_1_crop_dosage_rules(self):
        reg = PromptRegistry()
        v11 = reg.get("v1.1")
        self.assertIsNotNone(v11)
        self.assertIn("resolved_usage", v11.content)
        self.assertIn("DISEASE", v11.content)
        self.assertIn("PLANT", v11.content)
        self.assertIn("unit", v11.content)
        # v1.0 vẫn nguyên vẹn để rollback
        self.assertIsNotNone(reg.get("v1.0"))


class TestCopiedCropDose(unittest.TestCase):
    """Liều cây từng bị chép sang ô liều chung: Lavi không được đọc bản chép, vì nó chưa qua duyệt."""

    def _item(self, text):
        return without_copied_crop_dose(PesticideItem(
            id=1, name="Ridomil", price=1, phi_days=14, is_allowed=True, dosage_instruction=text,
            resolved_usage={"scope": "PACKAGE", "dosage_instruction": text}))

    def test_copy_is_dropped_but_description_stays(self):
        item = self._item("Mô tả: thuốc nấm\n\nHướng dẫn sử dụng:\nTrên cây Táo: hòa 50 g\ncho bình 16 lít")
        for text in (item.dosage_instruction, item.resolved_usage.dosage_instruction):
            self.assertIn("thuốc nấm", text)
            self.assertNotIn("50 g", text)
        self.assertEqual(tools.dose_kind(item.resolved_usage.model_dump()), "none")
        self.assertEqual(self._item("Trên cây Táo: hòa 50 g").dosage_instruction, "")

    def test_lookup_by_name_keeps_approved_crop_dose(self):
        plain = PesticideItem(id=1, name="Ridomil Gold", price=1, phi_days=14, is_allowed=True)
        dosed = plain.model_copy(update={"resolved_usage": ResolvedUsage(scope="PLANT", dose_text="50 g / bình 16 lít", is_verified=True)})
        with patch.object(tools.CoreApiClient, "search_medicines", side_effect=lambda disease_code=None, **_: QueryPesticideStoreOutput(
                total=1, disease_code=disease_code or "ALL", items=[dosed if disease_code else plain])):
            data = tools.query_pesticide_store("Apple___Apple_scab", product_name="Ridomil Gold")
        self.assertEqual(len(data["items"]), 1)
        self.assertEqual(data["items"][0]["resolved_usage"]["dose_text"], "50 g / bình 16 lít")
        self.assertTrue(data["items"][0]["listed_for_disease"])

    def test_package_dose_is_kept(self):
        text = "Hướng dẫn sử dụng:\n50g/bình 16 lít (lúa). Phun đều trên cây khi bệnh chớm xuất hiện"
        self.assertEqual(self._item(text).dosage_instruction, text)


if __name__ == "__main__":
    unittest.main()
