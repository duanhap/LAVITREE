"""Câu trả lời vỡ chữ (chữ Ả Rập, Thái, Kirin lẫn trong từ tiếng Việt) không được tới tay nông dân."""
import asyncio
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

_DIR = tempfile.mkdtemp(prefix="lavitree_vo_chu_")
TEST_ENV = {
    "AGENT_DATA_DIR": _DIR,
    "RAG_DATA_DIR": _DIR,
    "INTERNAL_API_SECRET": "test_vo_chu_internal_secret_32chars",
    "AGENT_DB_URL": None,
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "PERSISTENT_MEMORY_ENABLED": "false",
    "AGENT_RESPONSE_CACHE_ENABLED": "false",
    "AGENT_KNOWLEDGE_PREFETCH_ENABLED": "false",
    "AGENT_PREFETCH_KNOWLEDGE": "false",
    "STREAM_TOKEN_DELAY_SECONDS": "0",
}

from app.agent.garbled_text import MAX_REWRITES, REWRITE_NOTE, drop_garbled_segments, has_garbled_args, is_garbled, known_letters, must_rewrite, repair
from app.agent.gemini_client import gemini_client
from app.agent.react_agent import ReActAgent
from app.agent.resilience import circuit_breaker

BAD = "Trên lá già:\n- Xuعt hiệف cلc đốm nâu có vòng đồng tâm.\n"
GOOD = "Lá già xuất hiện các đốm nâu có vòng đồng tâm, sau đó vàng và rụng. Bạn nên tỉa bỏ lá bệnh ở gốc cho vườn thoáng."


def _reply(text, call=None):
    parts = [SimpleNamespace(text=text, function_call=call, thought_signature=None)]
    return SimpleNamespace(candidates=[SimpleNamespace(content=SimpleNamespace(role="model", parts=parts))], usage_metadata=None, model_version=None)


class DetectTests(unittest.TestCase):
    def test_seen_in_real_answers(self):
        for text in (
            "- Xuعt hiện các đốm", "Xuด hiện các vùng thối", "Xuشر hiện", "chυyển sang vàng", "mụç tiêᴜ", "đốm nâ\uf075",
            "vòng đồnġ tâm đặc trưnġ trônġ giốnġ", "sớｍ", "màu 黄色",
        ):
            self.assertTrue(is_garbled(text), text)

    def test_normal_text_is_kept(self):
        for text in (
            GOOD, "", None, "Nhiệt độ 25–30 ℃, 28ºC, 5 µm, ½ gói, 10⁹ CFU/g, ≥ 14 ngày → phun", "gene TEF1α và β-glucan",
            "🍅 Cây Cà chua ⚠️ 🌶️", "**Phytophthora infestans** (Mont.) de Bary, Köppen, Müller", "ẮẰẲẴẶ ỄỆ ỖỘ ỠỢ ỮỰ ỲÝỶỸỴ Đđ",
            "Đắk Lắk, Krông Păk, Ea Súp",
        ):
            self.assertFalse(is_garbled(text), text)

    def test_decomposed_vietnamese_is_kept(self):
        import unicodedata
        self.assertFalse(is_garbled(unicodedata.normalize("NFD", GOOD)))

    def test_letters_from_question_or_source_may_be_repeated(self):
        known = known_letters(["Thuốc ghi chữ 代森锰锌 là gì?"])
        self.assertFalse(is_garbled("Chữ 代森锰锌 là Mancozeb.", known))
        self.assertTrue(is_garbled("Xuعt hiện", known))

    def test_tool_arguments(self):
        self.assertTrue(has_garbled_args([SimpleNamespace(args={"operations": [{"title": "Tỉa lá bệnh xuعt"}]})]))
        self.assertFalse(has_garbled_args([SimpleNamespace(args={"disease_code": "Tomato___Late_blight"}), SimpleNamespace(args=None)]))

    def test_drop_keeps_readable_sentences(self):
        out = drop_garbled_segments(f"[DRAFT_RECOMMENDATION] {GOOD}\n- Xuعt hiệف đốm.\n- Tưới vào gốc.")
        self.assertIn("Tưới vào gốc", out)
        self.assertIn(GOOD, out)
        self.assertFalse(is_garbled(out))
        self.assertEqual("", drop_garbled_segments("[DRAFT_RECOMMENDATION] Xuعt hiệف đốm."))


    def test_broken_xuat_hien_is_repaired(self):
        for bad in ("Xuعt hiện", "Xuد hiện", "Xuشر hiện", "Xuดับ hiện", "Xuعn hiện", "Xuด hiện"):
            self.assertEqual("- Xuất hiện các đốm", repair(f"- {bad} các đốm"), bad)
            self.assertFalse(must_rewrite(f"- {bad} các đốm"))
        self.assertEqual("lá xuất hiện đốm", repair("lá xuعt hiện đốm"))
        for same in ("Xuống giống", "xuân hiện", GOOD, "Xuعt hiệف", "Xuعt huyết"):
            self.assertEqual(same, repair(same))

    def test_half_written_word_waits_for_the_rest(self):
        for text in ("- Xuع", "- Xuعt ", "- Xuعt hi", "- Xuعt hiệ"):
            self.assertFalse(must_rewrite(text, partial=True), text)
            self.assertTrue(must_rewrite(text), text)
        self.assertTrue(must_rewrite("- Xuعt hiệف", partial=True))


class RewriteTests(unittest.TestCase):
    def setUp(self):
        circuit_breaker.reset()

    def _ask(self, replies, streaming):
        call = MagicMock(side_effect=replies)
        env = {"AGENT_REAL_STREAMING": "true" if streaming else "false"}

        async def run():
            return [e async for e in ReActAgent(max_iterations=5).run_stream(message="Lá khoai tây bị đốm vòng trông thế nào?")]

        # conftest nối call_react_turn giả vào đường stream thật, cắt chữ thành từng mẩu 7 ký tự
        with patch.dict("os.environ", env), patch.object(gemini_client, "is_available", return_value=True), \
                patch.object(gemini_client, "call_react_turn", call):
            return asyncio.run(run()), call

    def _check(self, events):
        shown = ""
        for name, payload in events:
            if name == "answer_reset":
                shown = ""
            elif name == "delta":
                self.assertFalse(is_garbled(payload["token"]), payload["token"])
                shown += payload["token"]
        final = next(p for n, p in events if n == "final_answer")
        self.assertFalse(is_garbled(final["answer"]))
        self.assertEqual(shown.strip(), final["answer"].strip())
        return final

    def test_rewrites_until_readable(self):
        for streaming in (True, False):
            with self.subTest(streaming=streaming):
                events, call = self._ask([_reply(BAD), _reply(GOOD)], streaming)
                final = self._check(events)
                self.assertIn("xuất hiện các đốm nâu", final["answer"])
                self.assertFalse(final["is_offline_fallback"])
                self.assertEqual(2, call.call_count)
                self.assertNotIn(REWRITE_NOTE, call.call_args_list[0].kwargs["system_instruction"])
                self.assertIn(REWRITE_NOTE, call.call_args_list[1].kwargs["system_instruction"])

    def test_broken_xuat_hien_needs_no_second_call(self):
        for streaming in (True, False):
            for pad in range(8):  # chữ vỡ rơi vào mọi chỗ cắt mẩu
                with self.subTest(streaming=streaming, pad=pad):
                    events, call = self._ask([_reply(f"Lá già{' già' * pad}:\n- Xuشر hiện các đốm nâu có vòng đồng tâm trên lá.")], streaming)
                    self.assertIn("- Xuất hiện các đốm nâu", self._check(events)["answer"])
                    self.assertEqual(1, call.call_count)

    def test_still_garbled_after_rewrites_drops_the_bad_line(self):
        for streaming in (True, False):
            with self.subTest(streaming=streaming):
                events, call = self._ask([_reply(f"{GOOD}\n{BAD}")] * (MAX_REWRITES + 1), streaming)
                final = self._check(events)
                self.assertIn(GOOD, final["answer"])
                self.assertEqual(MAX_REWRITES + 1, call.call_count)

    def test_everything_garbled_never_reaches_farmer(self):
        for streaming in (True, False):
            with self.subTest(streaming=streaming):
                events, _ = self._ask([_reply("Xuعt hiệف cلc đốm.")] * (MAX_REWRITES + 1), streaming)
                self.assertIn("chưa kết luận", self._check(events)["answer"])

    def test_clean_answer_is_called_once(self):
        for streaming in (True, False):
            with self.subTest(streaming=streaming):
                events, call = self._ask([_reply(GOOD)], streaming)
                self._check(events)
                self.assertEqual(1, call.call_count)
                self.assertFalse([n for n, _ in events if n == "answer_reset"])


if __name__ == "__main__":
    unittest.main()
