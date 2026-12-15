"""UAT Gemini vòng 2 (loi-code 21): P1-1 số ngày thu hoạch khi kế hoạch chỉ được tự gắn."""
from __future__ import annotations

import os
import sys
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.agent.harvest_text import assistant_asked_harvest, extract_bare_duration_days
from app.agent.memory import stm_memory

import test_lavi_dates_harvest as base

PLANS = [{"id": base.PLAN_A, "plant_name": "Cà chua", "days_to_harvest": 2}]


def _plan(days):
    p = base._full_plan(days=days)
    p["title"] = "Vườn thử"
    return p


class TestBareDuration:
    def test_reads_short_replies(self):
        assert extract_bare_duration_days("còn hơn 2 tuần") == 14
        assert extract_bare_duration_days("khoảng 20 ngày nữa ạ") == 20
        assert extract_bare_duration_days("1 tháng rưỡi") == 45

    def test_ignores_sentences_with_other_meaning(self):
        assert extract_bare_duration_days("2 tuần nữa phun được không") is None
        assert extract_bare_duration_days("thuốc này cách ly 7 ngày") is None
        assert extract_bare_duration_days("") is None

    def test_detects_harvest_question(self):
        assert assistant_asked_harvest("Bạn còn bao lâu nữa thì thu hoạch?")
        assert assistant_asked_harvest("Khi nào bạn hái quả?")
        assert not assistant_asked_harvest("Bạn ở tỉnh nào?")
        assert not assistant_asked_harvest(None)


class TestAutoAttachedPlanVsText:
    def test_explicit_text_beats_short_auto_attached_plan(self):
        resp, prompt, _, _ = base._run(
            "cà chua bị mốc sương, còn hơn 2 tuần nữa mới thu hoạch, phun thuốc gì",
            "Bạn có thể dùng thuốc gốc đồng.",
            plans=PLANS, full_plan=_plan(2), conv="conv-uat2-p11-a",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 14 ngày" in prompt
        assert "còn khoảng 14 ngày nữa thu hoạch" in resp.final_answer
        assert "Vườn thử" in resp.final_answer

    def test_explicit_text_used_when_auto_attached_plan_has_no_date(self):
        resp, prompt, _, _ = base._run(
            "còn 14 ngày nữa thu hoạch thì phun gì cho mốc sương",
            "Bạn có thể dùng thuốc gốc đồng.",
            plans=PLANS, full_plan=_plan(None), conv="conv-uat2-p11-b",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 14 ngày" in prompt

    def test_without_text_the_auto_attached_plan_still_applies(self):
        _, prompt, _, _ = base._run(
            "cà chua bị mốc sương phun gì",
            "Bạn nên cắt lá bệnh.",
            plans=PLANS, full_plan=_plan(2), conv="conv-uat2-p11-c",
        )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 2 ngày" in prompt

    def test_bare_reply_after_harvest_question(self):
        conv = "conv-uat2-p11-d"
        stm_memory.clear(conv)
        stm_memory.add_turn(conv, "cà chua bị mốc sương phun gì", "Bạn còn bao lâu nữa thì thu hoạch?", owner_id=f"user:{base.USER}")
        with patch("app.agent.memory.is_persistent_memory_enabled", return_value=False):
            resp, prompt, _, _ = base._run(
                "còn hơn 2 tuần", "Bạn có thể dùng thuốc gốc đồng.",
                plans=PLANS, full_plan=_plan(None), conv=conv,
            )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 14 ngày" in prompt
        assert "còn khoảng 14 ngày nữa thu hoạch" in resp.final_answer

    def test_bare_reply_without_harvest_question_stays_unknown(self):
        conv = "conv-uat2-p11-e"
        stm_memory.clear(conv)
        stm_memory.add_turn(conv, "cà chua bị mốc sương", "Bạn ở tỉnh nào?", owner_id=f"user:{base.USER}")
        with patch("app.agent.memory.is_persistent_memory_enabled", return_value=False):
            _, prompt, _, _ = base._run(
                "còn hơn 2 tuần", "Bạn nên cắt lá bệnh.",
                plans=PLANS, full_plan=_plan(None), conv=conv,
            )
        assert "Số ngày dự kiến đến kỳ thu hoạch" not in prompt

    def test_selected_plan_is_still_the_only_source(self):
        # Kế hoạch người dùng tự chọn: ngày hái của kế hoạch vẫn thắng, và câu chat ngắn hơn vẫn được tính
        circuit = base.circuit_breaker
        circuit.reset()
        prompts = []

        def fake(**kw):
            prompts.append(kw["contents"][-1]["parts"][0]["text"])
            return base._Resp("Bạn nên cắt lá bệnh.")

        with patch("app.agent.vn_dates.today_vn", return_value=base.SUNDAY), \
             patch("app.agent.harvest_text.today_vn", return_value=base.SUNDAY), \
             patch("app.agent.react_agent.core_api_client.fetch_farmer_care_plan", return_value=_plan(2)), \
             patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
             patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=fake):
            base.ReActAgent(max_iterations=2).run(
                message="còn hơn 2 tuần nữa mới thu hoạch, phun gì", conversation_id="conv-uat2-p11-f",
                owner_id=f"user:{base.USER}", plan_id=base.PLAN_A,
            )
        assert "Số ngày dự kiến đến kỳ thu hoạch: 2 ngày" in prompts[0]


# ----------------------------------------------------------------------------- P1-3
from app.agent.guardrails import PHI_WARNING_TITLE, post_filter_response  # noqa: E402

RIDOMIL = {"name": "Ridomil Gold 68WG", "active_ingredient": "Metalaxyl-M + Mancozeb", "phi_days": 7, "is_allowed": True}
COPPER = {"name": "Kocide 46.1WG", "active_ingredient": "Copper hydroxide", "phi_days": 3, "is_allowed": True}


class TestDirectAnswerForBlockedProduct:
    def test_phi_blocked_named_product_gets_direct_lead(self):
        llm = "Có, Ridomil Gold 68WG trị mốc sương rất tốt. Pha 50g cho bình 16L. Để phòng bệnh, cắt bỏ lá bệnh."
        out = post_filter_response(
            llm, harvest_days_left=3, had_phi_violation=True,
            blocked_medicines=[RIDOMIL], allowed_medicines=[],
            user_query="Ridomil Gold 68WG phun được không",
        )
        assert out.startswith("Không nên dùng Ridomil Gold 68WG lúc này: thuốc cần cách ly 7 ngày, còn 3 ngày nữa là hái.")
        body = out.split(PHI_WARNING_TITLE)[0]
        # Câu của AI có tên thuốc bị gỡ; câu mở đầu là câu duy nhất nêu tên
        assert body.count("Ridomil") == 1
        assert "50g" not in out
        assert "cắt bỏ lá bệnh" in body
        # Khối ⛔ vẫn có và nói cùng một điều
        assert PHI_WARNING_TITLE in out
        assert "Không kịp: Ridomil Gold 68WG cần cách ly 7 ngày, còn 3 ngày nữa hái." in out

    def test_unknown_harvest_lead(self):
        out = post_filter_response(
            "Ridomil Gold 68WG dùng tốt.", harvest_days_left=None, had_phi_violation=True,
            blocked_medicines=[RIDOMIL], allowed_medicines=[], user_query="dùng ridomil được không",
        )
        assert out.startswith("Chưa nên dùng Ridomil Gold 68WG: thuốc cần cách ly 7 ngày mà bạn chưa cho biết")

    def test_banned_question_gets_direct_no(self):
        llm = "Không, Paraquat đã bị cấm. Để trừ cỏ, bạn nên làm cỏ bằng tay."
        out = post_filter_response(
            llm, harvest_days_left=30, blocked_medicines=[], allowed_medicines=[],
            user_query="xịt Paraquat trừ cỏ được không",
        )
        assert out.startswith("Không. Paraquat là chất cấm ở Việt Nam, không được dùng.")
        assert "làm cỏ bằng tay" in out
        assert "⛔ CHẤT CẤM" in out

    def test_allowed_product_question_has_no_lead(self):
        out = post_filter_response(
            "Kocide 46.1WG dùng được, cách ly 3 ngày.", harvest_days_left=20,
            blocked_medicines=[], allowed_medicines=[COPPER], user_query="Kocide dùng được không",
        )
        assert out.startswith("Kocide 46.1WG dùng được")

    def test_llm_cannot_recommend_blocked_product_next_to_block(self):
        # P1-1 kiểm tra kèm: chữ của AI không thể vừa khuyên dùng vừa có khối ⛔ nói thuốc đó bị chặn
        llm = "Bạn nên phun Ridomil Gold 68WG ngay hôm nay.\\n\\n- Mancozeb cũng được."
        out = post_filter_response(
            llm, harvest_days_left=3, had_phi_violation=True,
            blocked_medicines=[RIDOMIL], allowed_medicines=[], user_query="cà chua mốc sương phun gì",
        )
        body = out.split(PHI_WARNING_TITLE)[0]
        assert "Ridomil" not in body and "Mancozeb" not in body


# ----------------------------------------------------------------------------- P1-2 (TTS)
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.agent import tts as tts_mod  # noqa: E402
from app.agent.auth import tts_limiter  # noqa: E402
from app.main import app  # noqa: E402


class TestTtsText:
    def test_clean_strips_markdown_emoji_and_tag(self):
        raw = "[DRAFT_RECOMMENDATION] **Chào bạn!** 🌿\n\n- Lá bị mốc sương\n⛔ NGUY CƠ: [xem](http://x.y) https://a.b/c"
        assert tts_mod.clean_tts_text(raw) == "Chào bạn! Lá bị mốc sương. NGUY CƠ: xem."

    def test_clean_cuts_long_text_at_sentence_end(self):
        text = "Câu số một khá dài để thử. " * 200
        out = tts_mod.clean_tts_text(text, max_chars=500)
        assert len(out) <= 500 and out.endswith(".")

    def test_attempts_vary_slightly_and_ascii_text_tries_english_voice_second(self):
        vi = tts_mod.tts_attempts("Xin chào bà con.", "vi-VN-HoaiMyNeural", "+0%")
        assert vi[0] == ("Xin chào bà con.", "vi-VN-HoaiMyNeural", "+0%")
        assert ("Xin chào bà con", "vi-VN-HoaiMyNeural", "-5%") in vi
        assert ("Xin chào bà con,", "vi-VN-HoaiMyNeural", "+0%") in vi
        # fix/tts-long: giọng còn lại chỉ là cách cuối (cả bài đọc chung một giọng)
        assert vi[-1][1] == "vi-VN-NamMinhNeural"
        assert all(v != tts_mod.ASCII_FALLBACK_VOICE for _, v, _ in vi)
        ascii_ = tts_mod.tts_attempts("Hello ba con", "vi-VN-HoaiMyNeural", "+0%")
        assert ascii_[1][1] == tts_mod.ASCII_FALLBACK_VOICE

    def test_unknown_voice_and_rate_are_normalized(self):
        assert tts_mod.normalize_voice("en-GB-EvilNeural") == "vi-VN-HoaiMyNeural"
        assert tts_mod.normalize_rate("+0%' onerror") == "+0%"
        assert tts_mod.normalize_rate("-10%") == "-10%"


@pytest.fixture
def client():
    tts_limiter.reset_for_test()
    return TestClient(app)


def _fake_synth(results):
    calls = []

    async def fake(text, voice, rate, first_audio_timeout):
        calls.append((text, voice, rate))
        r = results[min(len(calls) - 1, len(results) - 1)]
        if isinstance(r, Exception):
            raise r
        return r

    return fake, calls


class TestTtsEndpoint:
    def test_retries_until_audio(self, client):
        fake, calls = _fake_synth([RuntimeError("NoAudioReceived"), b"", b"MP3"])
        with patch.object(tts_mod, "_synthesize_once", fake):
            res = client.post("/api/v1/agent/tts", json={"text": "Lá cà chua bị mốc sương."})
        assert res.status_code == 200 and res.content == b"MP3"
        assert len(calls) == 3

    def test_all_attempts_fail_returns_503(self, client):
        fake, calls = _fake_synth([RuntimeError("NoAudioReceived")])
        with patch.object(tts_mod, "_synthesize_once", fake), patch.object(tts_mod, "TTS_TOTAL_BUDGET_S", 1):
            res = client.post("/api/v1/agent/tts", json={"text": "Hello ba con"})
        assert res.status_code == 503
        assert res.headers.get("X-Lavi-Tts") == "unavailable"
        assert "Chưa đọc được" in res.json()["detail"]
        assert "NoAudio" not in res.text  # không lộ lỗi nội bộ

    def test_text_too_long_is_rejected(self, client):
        res = client.post("/api/v1/agent/tts", json={"text": "a" * (tts_mod.TTS_MAX_INPUT_CHARS + 1)})
        assert res.status_code == 422

    def test_only_symbols_is_400(self, client):
        res = client.post("/api/v1/agent/tts", json={"text": "⛔ 🌿 ***"})
        assert res.status_code == 400

    def test_rate_limit_per_ip(self, client):
        fake, _ = _fake_synth([b"MP3"])
        with patch.object(tts_mod, "_synthesize_once", fake), patch.object(tts_limiter, "limit", 3):
            codes = [client.post("/api/v1/agent/tts", json={"text": "Xin chào"}).status_code for _ in range(4)]
        assert codes == [200, 200, 200, 429]


# ----------------------------------------------------------------------------- P2: nhắc thiếu địa điểm một lần
from app.agent.react_agent import missing_field_already_asked  # noqa: E402


class TestMissingLocationAskedOnce:
    def test_detects_previous_question(self):
        hist = [{"role": "user", "content": "phun gì"}, {"role": "assistant", "content": "Vườn của bạn ở tỉnh nào?"}]
        assert missing_field_already_asked(hist, "location")
        assert not missing_field_already_asked(hist, "plant")
        assert not missing_field_already_asked([{"role": "user", "content": "tôi ở đâu"}], "location")

    def test_prompt_stops_asking_after_first_time(self):
        conv = "conv-uat2-loc"
        stm_memory.clear(conv)
        stm_memory.add_turn(conv, "cà chua bị mốc", "Bạn cho Lavi biết địa điểm vườn để xem thời tiết nhé.", owner_id=f"user:{base.USER}")
        plan = _plan(30)
        plan["location"] = None
        plan["missing_fields"] = ["location"]
        with patch("app.agent.memory.is_persistent_memory_enabled", return_value=False):
            _, prompt, _, _ = base._run("tuần này làm gì", "Cắt lá già.", plans=PLANS, full_plan=plan, conv=conv)
        assert "KHÔNG nhắc lại" in prompt
        assert "Hãy hỏi lại nông dân các thông tin còn thiếu" not in prompt
