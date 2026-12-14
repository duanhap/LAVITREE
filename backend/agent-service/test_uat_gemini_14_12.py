"""
UAT Gemini 14/12/2026 (loi-code/20), các mục P0:
1. Ảnh mẫu theo bệnh của KẾT LUẬN cuối, không theo bệnh tra đầu tiên; bỏ ảnh trùng chú thích.
2. Bộ nhớ ghi bệnh kết luận; người dùng nêu tên bệnh thì ghi đè; tra kho thuốc theo bệnh đang hỏi.
3. Bộ lọc thời gian cách ly không để trơ "2."; hệ thống tự viết câu cấm cho từng thuốc bị chặn, không kèm liều.
4. Hỏi về lô khác thì không mang ngày thu hoạch nhỏ nhất của lô cũ sang lượt đó.
"""

import re
import sys
import unittest
import uuid
from pathlib import Path
from unittest.mock import MagicMock

CURRENT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(CURRENT_DIR))

from app.agent.disease_mentions import (
    disease_from_text,
    final_disease_code,
    mentioned_suffixes,
    pick_reference_images,
)
from app.agent.guardrails import (
    PHI_WARNING_TITLE,
    _DOSE_PATTERN,
    _remove_flagged_segments,
    answer_body,
    post_filter_response,
    split_stream_ready_segments,
)
from app.agent.harvest_text import mentions_other_lot
from app.agent.memory import stm_memory
from app.agent.resilience import circuit_breaker
from app.mcp.schema import MCPCallResponse
from test_react_guardrails import MockPart, gemini_reply, run_agent, tool_call

EARLY = "Tomato___Early_blight"
LATE = "Tomato___Late_blight"
NAMES = {EARLY: "Bệnh đốm vòng (Early blight)", LATE: "Bệnh mốc sương (Late blight)"}

RIDOMIL = {"id": 1, "name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl-M 40g/kg + Mancozeb 640g/kg",
           "medicine_type": "Hóa học", "dosage_instruction": "Pha 50g cho bình 16L", "phi_days": 7, "is_allowed": True}
SCORE = {"id": 4, "name": "Thuốc trừ nấm Score 250EC", "active_ingredient": "Difenoconazole 250g/L",
         "medicine_type": "Hóa học", "dosage_instruction": "Pha 10ml cho bình 16L", "phi_days": 14, "is_allowed": True}
TRICHO = {"id": 3, "name": "Chế phẩm Trichoderma", "active_ingredient": "Trichoderma spp.",
          "medicine_type": "Sinh học", "dosage_instruction": "Pha 30g cho bình 16L", "phi_days": 0, "is_allowed": True}


def kb_tool(tool_name, arguments):
    code = arguments.get("disease_code")
    if tool_name == "lookup_disease_knowledge":
        short = "dv" if code == EARLY else "ms"
        return MCPCallResponse(tool=tool_name, result={
            "disease_code": code,
            "disease_name": NAMES[code],
            "citations": [],
            "reference_images": [
                {"image_url": f"https://img.test/{short}-1.jpg", "caption": f"Lá {short} mặt trên"},
                {"image_url": f"https://img.test/{short}-2.jpg", "caption": f"Lá {short} mặt trên"},
                {"image_url": f"https://img.test/{short}-3.jpg", "caption": f"Lá {short} mặt dưới"},
            ],
        })
    if tool_name == "query_pesticide_store":
        # Kho thật: Score chỉ trị đốm vòng, Ridomil trị mốc sương
        items = [SCORE, TRICHO] if code == EARLY else [RIDOMIL, TRICHO]
        return MCPCallResponse(tool=tool_name, result={"disease_code": code, "total": len(items), "is_fallback": False,
                                                       "items": [dict(i) for i in items]})
    return MCPCallResponse(tool=tool_name, result={})


class TestDiseaseMentions(unittest.TestCase):
    def test_names_and_synonyms(self):
        self.assertEqual(disease_from_text("bị mốc sương thì dùng thuốc gì", EARLY), LATE)
        self.assertEqual(disease_from_text("lá cà chua bị sương mai"), LATE)
        self.assertEqual(disease_from_text("cà chua bị cháy lá sớm", LATE), EARLY)
        self.assertEqual(disease_from_text("đốm vòng trên khoai tây"), "Potato___Early_blight")
        self.assertEqual(disease_from_text("ngô bị gỉ sắt"), "Corn_(maize)___Common_rust_")

    def test_ambiguous_keeps_current(self):
        self.assertIsNone(disease_from_text("mốc sương hay đốm vòng vậy?", LATE))
        self.assertIsNone(disease_from_text("bị mốc sương"))  # không biết cây nào
        self.assertIsNone(disease_from_text("lá bị đốm nâu, mốc trắng mặt dưới"))
        self.assertEqual(mentioned_suffixes("không phải mốc sương, là đốm vòng"), ["Early_blight"])

    def test_final_disease_prefers_conclusion(self):
        answer = "Cây của bạn nhiều khả năng bị **mốc sương**, không phải đốm vòng."
        self.assertEqual(final_disease_code(None, [EARLY, LATE], NAMES, answer), LATE)
        self.assertEqual(final_disease_code(None, [LATE, EARLY], NAMES, answer), LATE)
        self.assertEqual(final_disease_code(None, [EARLY, LATE], NAMES, "Chưa kết luận được."), LATE)
        self.assertEqual(final_disease_code(EARLY, [LATE], NAMES, answer), EARLY)  # mã chính của lượt thắng
        self.assertEqual(final_disease_code(None, [], NAMES, "Cà chua bị mốc sương."), LATE)

    def test_pick_images_dedupes_captions(self):
        imgs = {LATE: [
            {"image_url": "u1", "caption": "Lá mặt trên"},
            {"image_url": "u2", "caption": "lá  mặt trên"},
            {"image_url": "u1", "caption": "khác"},
            {"image_url": "u3", "caption": "Lá mặt dưới"},
        ]}
        self.assertEqual([i["image_url"] for i in pick_reference_images(imgs, LATE)], ["u1", "u3"])
        self.assertEqual(pick_reference_images(imgs, EARLY), [])


class TestConclusionDrivesImagesAndMemory(unittest.TestCase):
    def setUp(self):
        circuit_breaker.reset()
        self.conv = f"conv-uat-{uuid.uuid4().hex[:8]}"

    def test_images_and_memory_follow_final_conclusion(self):
        replies = [
            gemini_reply(tool_call("lookup_disease_knowledge", disease_code=EARLY)),
            gemini_reply(tool_call("lookup_disease_knowledge", disease_code=LATE)),
            gemini_reply(MockPart(text="Cây của bạn nhiều khả năng bị mốc sương (sương mai), không phải đốm vòng.")),
        ]
        resp, _, _ = run_agent(replies, tool=kb_tool, message="lá cà chua đốm nâu, mốc trắng mặt dưới",
                               conversation_id=self.conv)
        urls = [img["image_url"] for img in resp.reference_images]
        self.assertEqual(urls, ["https://img.test/ms-1.jpg", "https://img.test/ms-3.jpg"])
        self.assertEqual(stm_memory.get_session_context(self.conv)["disease_code"], LATE)

    def test_user_named_disease_overrides_session_and_pins_store_query(self):
        # Phiên cũ đang nhớ nhầm đốm vòng (lỗi trước khi sửa)
        stm_memory.record_turn(self.conv, "lá cà chua đốm nâu", "Đốm vòng.", disease_code=EARLY)
        calls = []

        def tool(name, args):
            calls.append((name, dict(args)))
            return kb_tool(name, args)

        replies = [
            gemini_reply(tool_call("query_pesticide_store", disease_code=EARLY)),  # mô hình còn nhớ bệnh cũ
            gemini_reply(MockPart(text="Với mốc sương, bạn có thể dùng chế phẩm Trichoderma.")),
        ]
        resp, sent, _ = run_agent(replies, tool=tool, message="bị mốc sương thì dùng thuốc gì",
                                  conversation_id=self.conv, harvest_days_left=30)
        store_calls = [a for n, a in calls if n == "query_pesticide_store"]
        self.assertEqual(store_calls[0]["disease_code"], LATE)
        self.assertIn(f"Mã bệnh chẩn đoán: {LATE}", str(sent[0]))
        self.assertNotIn("Score 250EC", resp.final_answer)
        self.assertFalse(any("Score" in str(p.get("name")) for p in resp.suggested_products))
        self.assertEqual(stm_memory.get_session_context(self.conv)["disease_code"], LATE)


class TestRedactionLeavesCleanText(unittest.TestCase):
    BLOCKED = [dict(RIDOMIL)]

    def test_no_orphan_numbering_and_item_with_children_removed(self):
        text = (
            "Cây bị mốc sương. Bạn làm như sau:\n\n"
            "1. **Cắt bỏ lá bệnh** và đem hủy.\n"
            "2. **Ridomil Gold 68WG**: pha 50g cho bình 16 lít.\n"
            "   - Phun ướt đều hai mặt lá.\n"
            "   - Nhắc lại sau 7 ngày.\n"
            "3. Không tưới lên lá buổi chiều.\n\n"
            "**Ridomil Gold**\n"
            "Đừng phun Ridomil Gold lúc này."
        )
        out = post_filter_response(text, 2, True, self.BLOCKED, [], "còn 2 ngày thu hoạch phun Ridomil Gold kịp không")
        body = answer_body(out)
        # UAT2 P1-3: hỏi đích danh thuốc bị chặn -> câu đầu do hệ thống viết là câu duy nhất nêu tên thuốc
        lead, _, body = body.partition("\n\n")
        self.assertTrue(lead.startswith("Không nên dùng Ridomil Gold"))
        self.assertNotIn("Ridomil", body)
        self.assertNotIn("Phun ướt đều", body)
        self.assertNotIn("Nhắc lại sau 7 ngày", body)
        self.assertIn("1. **Cắt bỏ lá bệnh**", body)
        self.assertIn("3. Không tưới lên lá", body)
        for line in body.splitlines():
            if line.strip():
                self.assertRegex(line, r"[^\W\d_]", f"dòng trơ: {line!r}")
        self.assertIn("Không kịp: Ridomil Gold 68WG cần cách ly 7 ngày, còn 2 ngày nữa hái.", out)
        # Câu mở đầu (UAT2 P1-3) và câu trong khối ⛔: không có câu nào khác nêu tên thuốc
        self.assertEqual(out.count("Ridomil Gold 68WG"), 2)

    def test_system_block_never_has_dosage(self):
        out = post_filter_response("Pha Ridomil Gold 50g/16L phun ngay.", 2, True, self.BLOCKED, [], "x")
        block = out[out.index(PHI_WARNING_TITLE):]
        for line in block.splitlines():
            if "Ridomil" in line:
                self.assertIsNone(_DOSE_PATTERN.search(line), line)

    def test_unknown_harvest_and_unknown_phi_sentences(self):
        out = post_filter_response("Phun Ridomil Gold nhé.", None, True, self.BLOCKED, [], "x")
        self.assertIn("Chưa dùng được: Ridomil Gold 68WG cần cách ly 7 ngày mà bạn chưa cho biết ngày hái.", out)
        out = post_filter_response("Pha Daconil phun ngay.", 2)
        self.assertIn("Không dùng: Daconil chưa có dữ liệu thời gian cách ly", out)

    def test_filter_is_idempotent(self):
        out = post_filter_response("2. **Ridomil Gold 68WG**: pha 50g.\n3. Cắt lá.", 2, True, self.BLOCKED, [], "x")
        self.assertEqual(post_filter_response(out, 2, True, self.BLOCKED, [], "x"), out)

    def test_markdown_only_leftovers_dropped(self):
        self.assertEqual(_remove_flagged_segments("**\n- \n2.\nCòn chữ.", lambda s: False), "Còn chữ.")

    def test_stream_keeps_marker_with_item(self):
        ready, _ = split_stream_ready_segments("2. **Ridomil Gold**: pha 50g. Xong.\n", flush=True)
        self.assertEqual(ready[0], "2. **Ridomil Gold**: pha 50g. ")
        ready, _ = split_stream_ready_segments("Pha 0.5 kg. Xong.", flush=True)
        self.assertEqual(ready, ["Pha 0.5 kg. ", "Xong."])


class TestHarvestForOtherLot(unittest.TestCase):
    def setUp(self):
        circuit_breaker.reset()
        self.conv = f"conv-lot-{uuid.uuid4().hex[:8]}"
        # Lượt trước: lô cũ còn 2 ngày thu hoạch
        stm_memory.record_turn(self.conv, "còn 2 ngày thu hoạch phun Ridomil Gold kịp không", "Không kịp.",
                               disease_code=LATE, harvest_days_left=2)

    def _store_turn(self, message):
        replies = [
            gemini_reply(tool_call("query_pesticide_store", disease_code=LATE)),
            gemini_reply(MockPart(text="Gợi ý cho bạn.")),
        ]
        # Web gửi lại số ngày đã nhớ (2) trong thanh ngữ cảnh, như lần thử UAT
        _, sent, _ = run_agent(replies, tool=kb_tool, message=message, conversation_id=self.conv, harvest_days_left=2)
        return str(sent[1][-1])

    def test_phrases(self):
        self.assertTrue(mentions_other_lot("lô cà chua mới còn hơn 2 tuần thu hoạch"))
        self.assertTrue(mentions_other_lot("vườn khác thì sao"))
        self.assertTrue(mentions_other_lot("hỏi cho Cà chua lô B3", ["Cà chua lô B3"], current_title="Dưa leo"))
        self.assertFalse(mentions_other_lot("lô này còn 5 ngày"))
        self.assertFalse(mentions_other_lot("còn hơn 2 tuần thu hoạch thì sao"))
        self.assertFalse(mentions_other_lot("Cà chua lô B3 còn mấy ngày", ["Cà chua lô B3"], current_title="Cà chua lô B3"))

    def test_other_lot_uses_its_own_days(self):
        tool_turn = self._store_turn("lô cà chua mới còn hơn 2 tuần thu hoạch bị mốc sương dùng thuốc gì")
        self.assertIn("Ridomil", tool_turn, "lô mới còn 14 ngày: Ridomil (7 ngày) dùng được")
        # Lô cũ vẫn giữ 2 ngày cho các lượt sau
        self.assertEqual(stm_memory.get_session_context(self.conv)["harvest_days_left"], 2)

    def test_unclear_keeps_conservative_minimum(self):
        tool_turn = self._store_turn("còn hơn 2 tuần thu hoạch bị mốc sương dùng thuốc gì")
        self.assertNotIn("Ridomil", tool_turn, "không nói lô khác: vẫn lấy 2 ngày nhỏ nhất")

    def test_other_lot_without_days_is_unknown_not_old_minimum(self):
        tool_turn = self._store_turn("lô cà chua mới bị mốc sương dùng thuốc gì")
        self.assertNotIn("Ridomil", tool_turn)  # chưa rõ ngày hái: vẫn không thuốc hóa học
        self.assertIn("Trichoderma", tool_turn)


if __name__ == "__main__":
    unittest.main()
