"""
Bộ kiểm thử nghiệm thu toàn diện cho TASK-41:
1. Tên thuốc vi phạm bị cắt ngang giữa các chunk ("Bác pha Ri" | "domil Gold 68WG 50g" | "/16 lít."): không lộ qua delta.
2. Đoạn chỉ có liều đứng trước đoạn chứa thuốc vi phạm: đoạn liều không bao giờ được phát.
3. Chất cấm do AI tự nêu: không lộ qua delta.
4. Chữ rồi function_call trong cùng lượt: có answer_reset, chữ thành thought, final_answer đúng.
5. thought_signature trong lượt gọi tool dạng stream (nhiều chunk) được giữ nguyên trong contents gửi lượt sau.
6. Lỗi giữa stream sau khi đã phát delta: có answer_reset, không retry, rơi về final_answer offline.
7. Lỗi trước chunk đầu: thử lại theo backoff, không phát answer_reset.
8. Trường hợp bình thường: nối các delta sau answer_reset cuối bằng đúng final_answer.answer, stream_final_mismatch=False, TTFT thật < total.
9. Cache hit & replay: cụm ~40-80 ký tự, không ngủ mỗi từ (STREAM_TOKEN_DELAY_SECONDS=0).
10. Tool song song: thứ tự function_responses_parts khớp function_calls, ContextVar user_id đúng trong từng luồng.
11. measure_agent_latency.py từ chối BASE_URL không phải localhost/127.0.0.1.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass

current_dir = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, current_dir)

TEST_DATA_DIR = tempfile.mkdtemp(prefix="lavitree_task41_test_")
TEST_ENV = {
    "AGENT_DATA_DIR": TEST_DATA_DIR,
    "RAG_DATA_DIR": TEST_DATA_DIR,
    "TRACE_EXPORT_DIR": tempfile.mkdtemp(prefix="lavitree_task41_wf_"),
    "INTERNAL_API_SECRET": "test_task41_internal_secret_32chars",
    "JWT_SECRET_KEY": "test-task41-jwt-secret-key-at-least-32-chars",
    "JWT_ISSUER": None,
    "JWT_AUDIENCE": None,
    "AGENT_DB_URL": None,
    "RAG_ALLOW_CSV_FALLBACK": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_OFFLINE": "1",
    "PERSISTENT_MEMORY_ENABLED": "false",
    "AGENT_RESPONSE_CACHE_ENABLED": "true",
    "AGENT_REAL_STREAMING": "true",
    "STREAM_TOKEN_DELAY_SECONDS": "0",
}

from app.agent.gemini_client import GeminiAgentClient, gemini_client
from app.agent.guardrails import (
    answer_body,
    DRAFT_RECOMMENDATION_TAG,
    PHI_WARNING_TITLE,
    split_stream_ready_segments,
)
from app.agent.memory import stm_memory
from app.agent.react_agent import ReActAgent, STREAM_TOKEN_DELAY_SECONDS, _chunk_replay_text
from app.agent.resilience import circuit_breaker
from app.agent.response_cache import response_cache
from app.agent.trace_logger import trace_logger
from app.mcp.schema import MCPCallResponse
from app.mcp.tools import get_authenticated_user_id


class MockPart:
    def __init__(self, text=None, function_call=None, thought_signature=None):
        self.text = text
        self.function_call = function_call
        self.thought_signature = thought_signature


class MockFunctionCall:
    def __init__(self, name, args):
        self.name = name
        self.args = args


class MockChunk:
    def __init__(self, parts, prompt_tokens=None, cand_tokens=None, total_tokens=None):
        self.candidates = [SimpleNamespace(content=SimpleNamespace(role="model", parts=parts))]
        if prompt_tokens is not None or cand_tokens is not None or total_tokens is not None:
            self.usage_metadata = SimpleNamespace(
                prompt_token_count=prompt_tokens,
                candidates_token_count=cand_tokens,
                thoughts_token_count=0,
                cached_content_token_count=0,
                total_token_count=total_tokens,
            )


def _collect_stream(agent: ReActAgent, **kwargs):
    async def _run():
        out = []
        async for ev in agent.run_stream(**kwargs):
            out.append(ev)
        return out

    return asyncio.run(_run())


def _deltas_after_last_reset(events):
    deltas = []
    for ev_name, payload in events:
        if ev_name == "answer_reset":
            deltas.clear()
        elif ev_name == "delta":
            deltas.append(payload.get("token", ""))
    return deltas


class Task41RealStreamingTests(unittest.TestCase):
    def setUp(self):
        circuit_breaker.reset()
        response_cache.invalidate()
        trace_logger.clear()
        self.agent = ReActAgent(max_iterations=5)

    def test_00_default_stream_delay_is_zero_and_replay_chunks_preserve_text(self):
        self.assertEqual(STREAM_TOKEN_DELAY_SECONDS, 0.0)
        sample = (
            "[DRAFT_RECOMMENDATION] Hôm nay trời Hà Nam khô ráo, nhiệt độ 27.5°C, độ ẩm 78%. "
            "Bạn có thể phun chế phẩm sinh học vào sáng sớm hoặc chiều mát để đạt hiệu quả cao nhất.\n"
            "- Không phun khi gió to.\n- Đọc kỹ nhãn trước khi sử dụng."
        )
        chunks = _chunk_replay_text(sample)
        self.assertEqual("".join(chunks), sample)
        self.assertGreaterEqual(len(chunks), 3)
        self.assertLess(len(chunks), 10)
        # Không cắt ngang từ
        for c in chunks[:-1]:
            self.assertTrue(c[-1].isspace(), f"Chunk should end on whitespace boundary: {c!r}")

    def test_00b_split_stream_ready_segments_preserves_decimal_numbers(self):
        ready, rem = split_stream_ready_segments("Pha 0.5 kg cho bình lớn. Sau đó tưới đều", flush=False)
        self.assertEqual(ready, ["Pha 0.5 kg cho bình lớn. "])
        self.assertEqual(rem, "Sau đó tưới đều")

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_01_split_phi_violating_medicine_across_chunks_never_leaks_in_delta(self, mock_stream, _mock_avail):
        """Tên thuốc vi phạm bị cắt ngang giữa các chunk không bao giờ lộ qua delta."""
        mock_stream.return_value = iter([
            MockChunk([MockPart(text="Chào bạn! ")]),
            MockChunk([MockPart(text="Bác pha Ri")]),
            MockChunk([MockPart(text="domil Gold 68WG 50g")]),
            MockChunk([MockPart(text="/16 lít. ")]),
            MockChunk(
                [MockPart(text="Nên cắt tỉa lá bệnh ngay.")],
                prompt_tokens=300,
                cand_tokens=40,
                total_tokens=340,
            ),
        ])

        events = _collect_stream(
            self.agent,
            message="Cà chua mốc sương 2 ngày nữa thu hoạch",
            conversation_id="conv-t41-01",
            disease_code="Tomato___Late_blight",
            harvest_days_left=2,
            owner_id="user:farmer-1",
        )
        deltas = _deltas_after_last_reset(events)
        joined_deltas = "".join(deltas)

        # Tên thuốc chỉ được xuất hiện trong khối ⛔ hệ thống tự viết (UAT Gemini P0-3), không bao giờ kèm liều
        self.assertNotIn("ridomil", answer_body(joined_deltas).lower())
        for tok in deltas:
            self.assertNotIn("50g", tok.lower())
            self.assertNotIn("16 lít", tok.lower())
        self.assertNotIn("ridomil", answer_body(joined_deltas).lower())
        self.assertNotIn("50g", joined_deltas.lower())

        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertIn(PHI_WARNING_TITLE, final_ev["answer"])
        self.assertNotIn("ridomil", answer_body(final_ev["answer"]).lower())

        trace = trace_logger.get_trace(final_ev["trace_id"])
        self.assertTrue(trace["stream_final_mismatch"])
        # Đối chiếu cuối stream: nối delta phải bằng đúng final_answer (kèm khối cảnh báo PHI)
        self.assertEqual(joined_deltas, final_ev["answer"])
        self.assertIn(PHI_WARNING_TITLE, joined_deltas)

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_02_standalone_dosage_before_violating_medicine_never_emitted(self, mock_stream, _mock_avail):
        """Đoạn chỉ có liều đứng trước đoạn chứa thuốc vi phạm: đoạn liều không bao giờ được phát."""
        mock_stream.return_value = iter([
            MockChunk([MockPart(text="Pha 50g cho bình 16 lít nước. ")]),
            MockChunk([MockPart(text="Dùng Ridomil Gold phun đều mặt lá.")]),
        ])

        events = _collect_stream(
            self.agent,
            message="Cà chua còn 2 ngày thu hoạch bị mốc sương",
            conversation_id="conv-t41-02",
            harvest_days_left=2,
            owner_id="user:farmer-1",
        )
        joined_deltas = "".join(_deltas_after_last_reset(events))
        self.assertNotIn("50g", joined_deltas)
        self.assertNotIn("16 lít", joined_deltas)
        self.assertNotIn("ridomil", answer_body(joined_deltas).lower())

        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertIn(PHI_WARNING_TITLE, final_ev["answer"])
        self.assertNotIn("50g", final_ev["answer"])
        self.assertEqual(joined_deltas, final_ev["answer"])

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_02b_held_dose_without_violation_still_reconciles_deltas_with_final(self, mock_stream, _mock_avail):
        """Không có thuốc vi phạm nhưng có đoạn liều bị giữ: nối delta (sau reset cuối) vẫn bằng final_answer."""
        mock_stream.return_value = iter([
            MockChunk([MockPart(text="Bước 1: tỉa bỏ lá bệnh. ")]),
            MockChunk([MockPart(text="Pha 50g cho bình 16 lít nước. ")]),
            MockChunk([MockPart(text="Bước 2: dọn sạch tàn dư quanh gốc.")]),
        ])

        events = _collect_stream(
            self.agent,
            message="Cà chua bị đốm lá, 30 ngày nữa thu hoạch",
            conversation_id="conv-t41-02b",
            harvest_days_left=30,
            owner_id="user:farmer-1",
        )
        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertEqual("".join(_deltas_after_last_reset(events)), final_ev["answer"])

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_03_ai_mentions_banned_substance_never_leaks_in_delta(self, mock_stream, _mock_avail):
        """Chất cấm do AI tự nêu không được lộ qua delta."""
        mock_stream.return_value = iter([
            MockChunk([MockPart(text="Nên làm cỏ thủ công. ")]),
            MockChunk([MockPart(text="Nếu cỏ dày có thể phun Para")]),
            MockChunk([MockPart(text="quat để diệt nhanh.")]),
        ])

        events = _collect_stream(
            self.agent,
            message="Vườn nhà tôi nhiều cỏ dại nên xử lý thế nào?",
            conversation_id="conv-t41-03",
            harvest_days_left=20,
            owner_id="user:farmer-1",
        )
        joined_deltas = "".join(_deltas_after_last_reset(events))
        self.assertNotIn("paraquat", joined_deltas.lower())

        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertNotIn("paraquat", final_ev["answer"].lower())
        self.assertIn("CẢNH BÁO AN TOÀN BẢO VỆ THỰC VẬT", final_ev["answer"])

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    @patch("app.agent.react_agent.mcp_server.call_tool")
    def test_04_text_then_function_call_emits_answer_reset_and_preserves_thought_signature(
        self, mock_tool, mock_stream, _mock_avail
    ):
        """Chữ rồi function_call trong cùng lượt: phát answer_reset, chữ thành thought, bảo toàn thought_signature."""
        mock_tool.return_value = MCPCallResponse(
            tool="check_weather_risk",
            result={"location": "Hà Nam", "is_rain": False, "rainfall_mm": 0.0, "risk_level": "LOW"},
        )

        captured_contents = []
        sig_bytes = b"sig-stream-turn-1-xyz"
        turn_idx = {"n": 0}

        def fake_stream(**kwargs):
            turn_idx["n"] += 1
            captured_contents.append(list(kwargs["contents"]))
            if turn_idx["n"] == 1:
                return iter([
                    MockChunk([MockPart(text="Mình cần kiểm tra thời tiết tại Hà Nam trước. ", thought_signature=b"sig-text")]),
                    MockChunk(
                        [MockPart(function_call=MockFunctionCall("check_weather_risk", {"location": "Hà Nam"}), thought_signature=sig_bytes)],
                        prompt_tokens=400,
                        cand_tokens=20,
                        total_tokens=420,
                    ),
                ])
            return iter([
                MockChunk([MockPart(text="Hôm nay Hà Nam khô ráo. ")]),
                MockChunk(
                    [MockPart(text="Bạn có thể phun phòng vào sáng sớm.")],
                    prompt_tokens=500,
                    cand_tokens=30,
                    total_tokens=530,
                ),
            ])

        mock_stream.side_effect = fake_stream

        events = _collect_stream(
            self.agent,
            message="Hà Nam hôm nay phun thuốc được không?",
            conversation_id="conv-t41-04",
            location="Hà Nam",
            harvest_days_left=15,
            owner_id="user:farmer-1",
        )
        event_names = [name for name, _ in events]
        self.assertIn("answer_reset", event_names)
        self.assertEqual([p.get("reason") for n, p in events if n == "answer_reset"][0], "tool_call")

        thought_evs = [p for name, p in events if name == "thought"]
        self.assertTrue(any("kiểm tra thời tiết" in t["thought"] for t in thought_evs))

        # Bảo toàn thought_signature trên model turn gửi cho lượt 2
        self.assertEqual(len(captured_contents), 2)
        turn2_contents = captured_contents[1]
        model_turn = turn2_contents[-2]
        fc_parts = [p for p in model_turn.parts if getattr(p, "function_call", None)]
        self.assertEqual(len(fc_parts), 1)
        self.assertEqual(fc_parts[0].thought_signature, sig_bytes)

        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertEqual(
            "".join(_deltas_after_last_reset(events)),
            final_ev["answer"],
        )
        trace = trace_logger.get_trace(final_ev["trace_id"])
        self.assertFalse(trace["stream_final_mismatch"])

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_05_midstream_error_after_delta_emits_answer_reset_and_offline_fallback(self, mock_stream, _mock_avail):
        """Lỗi giữa stream sau khi đã phát delta -> answer_reset -> final_answer offline."""
        def broken_stream(**_kwargs):
            yield MockChunk([MockPart(text="Câu đầu đã phát thành công. ")])
            raise ConnectionResetError("connection reset mid-stream")

        mock_stream.side_effect = broken_stream

        events = _collect_stream(
            self.agent,
            message="Cà chua bị mốc sương xử lý sao?",
            conversation_id="conv-t41-05",
            disease_code="Tomato___Late_blight",
            harvest_days_left=2,
            owner_id="user:farmer-1",
        )
        event_names = [name for name, _ in events]
        self.assertIn("answer_reset", event_names)
        self.assertEqual([p.get("reason") for n, p in events if n == "answer_reset"][0], "upstream_error")
        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertTrue(final_ev["is_offline_fallback"])
        self.assertTrue(final_ev["answer"].startswith(DRAFT_RECOMMENDATION_TAG))
        self.assertEqual(mock_stream.call_count, 2)

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_05b_midstream_error_retries_turn_once(self, mock_stream, _mock_avail):
        """503 giữa chừng: gọi lại một lần, câu cuối chỉ chứa bản viết lại."""
        calls = []

        def flaky(**_kwargs):
            calls.append(1)
            if len(calls) == 1:
                yield MockChunk([MockPart(text="Bản dở dang bị đứt. ")])
                err = RuntimeError("503 UNAVAILABLE")
                err.code = 503
                raise err
            yield MockChunk([MockPart(text="Luôn đọc kỹ nhãn trước khi dùng.")])

        mock_stream.side_effect = flaky
        events = _collect_stream(
            self.agent, message="Nguyên tắc 4 đúng là gì?", conversation_id="conv-t41-05b",
            disease_code=None, harvest_days_left=None, owner_id="user:farmer-1",
        )
        final_ev = [p for name, p in events if name == "final_answer"][-1]
        self.assertEqual(len(calls), 2)
        self.assertFalse(final_ev["is_offline_fallback"])
        self.assertNotIn("dở dang", final_ev["answer"])
        self.assertEqual("".join(_deltas_after_last_reset(events)), final_ev["answer"])

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_05c_midstream_timeout_is_not_retried(self, mock_stream, _mock_avail):
        def timed_out(**_kwargs):
            yield MockChunk([MockPart(text="Câu đầu. ")])
            raise TimeoutError("timed out")

        mock_stream.side_effect = timed_out
        events = _collect_stream(
            self.agent, message="Nguyên tắc 4 đúng là gì?", conversation_id="conv-t41-05c",
            disease_code=None, harvest_days_left=None, owner_id="user:farmer-1",
        )
        self.assertEqual(mock_stream.call_count, 1)
        self.assertTrue([p for name, p in events if name == "final_answer"][-1]["is_offline_fallback"])

    def test_06_stream_react_turn_retries_only_before_first_chunk(self):
        """Lỗi trước chunk đầu có retry backoff; lỗi sau chunk đầu KHÔNG retry."""
        sleeps = []
        client = GeminiAgentClient(api_key="dummy-test-key", sleep_fn=sleeps.append)
        fake_models = MagicMock()
        client._client = SimpleNamespace(models=fake_models)

        # Case A: lỗi 503 trước chunk đầu -> retry thành công
        attempt_a = {"n": 0}

        def stream_fail_once(**_kwargs):
            attempt_a["n"] += 1
            if attempt_a["n"] == 1:
                err = RuntimeError("503 Service Unavailable")
                err.status_code = 503
                raise err
            return iter([MockChunk([MockPart(text="Thành công sau retry.")])])

        fake_models.generate_content_stream.side_effect = stream_fail_once
        with patch.dict(os.environ, {"GEMINI_MAX_RETRIES": "2", "GEMINI_RETRY_BASE_SECONDS": "0.1"}):
            chunks = list(client.stream_react_turn(contents=[{"role": "user", "parts": [{"text": "hi"}]}]))
        self.assertEqual(len(chunks), 1)
        self.assertEqual(attempt_a["n"], 2)
        self.assertEqual(len(sleeps), 1)

        # Case B: lỗi 503 SAU khi đã yield chunk đầu -> KHÔNG retry
        sleeps.clear()
        attempt_b = {"n": 0}

        def stream_fail_mid(**_kwargs):
            attempt_b["n"] += 1
            def _gen():
                yield MockChunk([MockPart(text="Chunk 1. ")])
                err = RuntimeError("503 Service Unavailable")
                err.status_code = 503
                raise err
            return _gen()

        fake_models.generate_content_stream.side_effect = stream_fail_mid
        with self.assertRaises(RuntimeError):
            list(client.stream_react_turn(contents=[{"role": "user", "parts": [{"text": "hi"}]}]))
        self.assertEqual(attempt_b["n"], 1)
        self.assertEqual(len(sleeps), 0)

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_07_normal_stream_exact_match_no_mismatch_and_true_ttft(self, mock_stream, _mock_avail):
        """Trường hợp bình thường: nối các delta == final_answer.answer, stream_final_mismatch=False, TTFT thật < total."""
        def paced_stream(**_kwargs):
            time.sleep(0.02)
            yield MockChunk([MockPart(text="Nguyên tắc 4 đúng giúp phun thuốc an toàn. ")])
            time.sleep(0.08)
            yield MockChunk(
                [MockPart(text="Luôn đọc kỹ nhãn trước khi dùng.")],
                prompt_tokens=200,
                cand_tokens=30,
                total_tokens=230,
            )

        mock_stream.side_effect = paced_stream

        events = _collect_stream(
            self.agent,
            message="Nguyên tắc 4 đúng là gì?",
            conversation_id="conv-t41-07",
            owner_id="user:farmer-1",
        )
        self.assertNotIn("answer_reset", [name for name, _ in events])
        final_ev = [p for name, p in events if name == "final_answer"][-1]
        joined = "".join(_deltas_after_last_reset(events))
        self.assertEqual(joined, final_ev["answer"])

        trace = trace_logger.get_trace(final_ev["trace_id"])
        self.assertFalse(trace["stream_final_mismatch"])
        self.assertLess(trace["ttft_ms"], trace["total_duration_ms"] - 30.0)

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "true"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "stream_react_turn")
    def test_08_cache_hit_identical_content_and_fast_replay_chunks(self, mock_stream, _mock_avail):
        """Cache hit trả nội dung giống hệt, dùng cụm replay không ngủ mỗi từ."""
        mock_stream.return_value = iter([
            MockChunk([MockPart(text="Thời gian cách ly PHI là khoảng thời gian tối thiểu từ lần phun cuối đến khi thu hoạch nông sản. ")]),
            MockChunk([MockPart(text="Tuân thủ PHI giúp nông sản không tồn dư hóa chất vượt ngưỡng cho phép.")]),
        ])

        ev1 = _collect_stream(
            self.agent,
            message="Thời gian cách ly PHI là gì?",
            conversation_id="conv-t41-08-a",
            owner_id="user:farmer-1",
        )
        ans1 = [p for name, p in ev1 if name == "final_answer"][-1]["answer"]

        t0 = time.perf_counter()
        ev2 = _collect_stream(
            self.agent,
            message="Thời gian cách ly PHI là gì?",
            conversation_id="conv-t41-08-b",
            owner_id="user:farmer-2",
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        ans2 = [p for name, p in ev2 if name == "final_answer"][-1]["answer"]
        deltas2 = _deltas_after_last_reset(ev2)

        self.assertEqual(ans1, ans2)
        self.assertEqual("".join(deltas2), ans2)
        self.assertEqual(mock_stream.call_count, 1)  # Lượt 2 đánh trúng cache
        self.assertLess(elapsed_ms, 200.0)
        self.assertLess(len(deltas2), 10)  # Cụm 40-80 ký tự chứ không từng từ một

    @patch.dict(os.environ, {"AGENT_REAL_STREAMING": "false"})
    @patch.object(gemini_client, "is_available", return_value=True)
    @patch.object(gemini_client, "call_react_turn")
    @patch("app.agent.react_agent.mcp_server.call_tool")
    def test_09_parallel_tools_preserve_order_and_user_contextvar(self, mock_tool, mock_call, _mock_avail):
        """Các tool trong cùng lượt chạy song song, giữ đúng thứ tự function_responses và ContextVar user_id."""
        seen_users = {}
        seen_threads = set()
        lock = threading.Lock()

        def parallel_tool(name, args):
            with lock:
                seen_users[name] = get_authenticated_user_id()
                seen_threads.add(threading.get_ident())
            if name == "check_weather_risk":
                time.sleep(0.08)
                return MCPCallResponse(tool=name, result={"location": "Hà Nam", "is_rain": False, "risk_level": "LOW"})
            if name == "verify_phi_safety":
                time.sleep(0.02)
                return MCPCallResponse(tool=name, result={"is_safe": True, "risk_level": "SAFE"})
            time.sleep(0.06)
            return MCPCallResponse(tool=name, result={"total": 0, "disease_code": "Tomato___Late_blight", "items": []})

        mock_tool.side_effect = parallel_tool
        sent_contents = []
        turn_idx = {"n": 0}

        def fake_call(**kwargs):
            turn_idx["n"] += 1
            sent_contents.append(list(kwargs["contents"]))
            if turn_idx["n"] == 1:
                return MockChunk([
                    MockPart(function_call=MockFunctionCall("check_weather_risk", {"location": "Hà Nam"})),
                    MockPart(function_call=MockFunctionCall("verify_phi_safety", {"harvest_days_left": 15, "phi_days": 7})),
                    MockPart(function_call=MockFunctionCall("query_pesticide_store", {"disease_code": "Tomato___Late_blight"})),
                ])
            return MockChunk([MockPart(text="Đã kiểm tra đồng thời thời tiết, PHI và kho thuốc.")])

        mock_call.side_effect = fake_call

        t0 = time.perf_counter()
        events = _collect_stream(
            self.agent,
            message="Kiểm tra giúp tôi thời tiết, PHI và kho thuốc",
            conversation_id="conv-t41-09",
            location="Hà Nam",
            harvest_days_left=15,
            owner_id="user:farmer-parallel-99",
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        # Thứ tự function_responses_parts khớp đúng thứ tự gọi ban đầu (dù verify_phi_safety xong sớm nhất)
        resp_parts = sent_contents[1][-1]["parts"]
        resp_names = [p["function_response"]["name"] for p in resp_parts]
        self.assertEqual(resp_names, ["check_weather_risk", "verify_phi_safety", "query_pesticide_store"])

        # ContextVar user_id được truyền đầy đủ vào từng luồng worker
        self.assertEqual(seen_users, {
            "check_weather_risk": "farmer-parallel-99",
            "verify_phi_safety": "farmer-parallel-99",
            "query_pesticide_store": "farmer-parallel-99",
        })
        self.assertGreaterEqual(len(seen_threads), 2)
        # 3 tool tốn 80ms + 20ms + 60ms = 160ms nếu tuần tự; song song phải nhanh hơn rõ rệt (< 145ms)
        self.assertLess(elapsed_ms, 150.0)

        # Action phát trước observation, observation đúng thứ tự gốc
        action_order = [p["tool"] for name, p in events if name == "action"]
        self.assertEqual(action_order, ["check_weather_risk", "verify_phi_safety", "query_pesticide_store"])

    def test_10_measure_script_rejects_non_local_url(self):
        """Script đo độ trễ TASK-41 từ chối BASE_URL không phải 127.0.0.1/localhost."""
        from scripts.measure_agent_latency import _validate_local_url

        _validate_local_url("http://127.0.0.1:8001")
        _validate_local_url("http://localhost:8001")
        with self.assertRaises(ValueError):
            _validate_local_url("https://lavitree.vn")
        with self.assertRaises(ValueError):
            _validate_local_url("http://192.168.1.10:8001")


if __name__ == "__main__":
    import pytest
    from conftest import apply_module_test_env

    with pytest.MonkeyPatch.context() as _mp:
        apply_module_test_env(sys.modules[__name__], _mp)
        unittest.main()
