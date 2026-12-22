"""Nhờ Lavi tạo kế hoạch thì lượt đó phải gọi công cụ tạo thẻ, không được chỉ trả lời chung chung."""
import uuid
from unittest.mock import MagicMock, patch

import pytest

from app.agent.plan_intent import (
    CREATE_PLAN_REMINDER,
    PLAN_LOGIN_NOTE,
    PLAN_NOT_CREATED_NOTE,
    PLAN_OFFLINE_NOTE,
    wants_new_plan,
)
from app.mcp import tools as plan_tools
from app.agent.resilience import circuit_breaker
from app.agent.react_agent import ReActAgent
from app.mcp.schema import MCPCallResponse
from test_react_guardrails import MockPart, gemini_reply, run_agent, tool_call

ASK = "Tạo kế hoạch tên Vườn thử, cây cà chua, bệnh mốc sương, thu hoạch ngày 20/01/2027, ngày mai cắt tỉa lá "
OWNER = "user:9b7632fc-e958-46ac-b508-9692d3cdac77"
GENERIC = gemini_reply(MockPart(text="Bạn nên vệ sinh vườn và cắt tỉa lá bệnh."))
DONE = gemini_reply(MockPart(text="Lavi đã tạo thẻ đề xuất, bạn bấm Áp dụng nhé."))
CREATE = gemini_reply(tool_call("propose_care_plan_change", operations=[{"op": "create_plan", "title": "Vườn thử"}]))


@pytest.fixture(autouse=True)
def _reset():
    circuit_breaker.reset()
    with patch("app.agent.react_agent._is_real_streaming_enabled", return_value=False):
        yield


def _proposed(tool_name, arguments):
    return MCPCallResponse(tool=tool_name, result={"status": "PROPOSED", "proposal_id": "p1", "operations": []})


def _run(replies, tool=_proposed, message=ASK, **kwargs):
    kwargs.setdefault("owner_id", OWNER)
    return run_agent(replies, tool=tool, message=message, conversation_id=f"conv-{uuid.uuid4().hex[:8]}", **kwargs)


@pytest.mark.parametrize("text, expected", [
    (ASK, True),
    ("Giúp mình lập một kế hoạch chăm vườn cho cây nho", True),
    ("lên kế hoạch chăm cà chua đi", True),
    ("tao ke hoach cho cay ngo", True),
    ("Tạo kế hoạch như thế nào?", False),
    ("Chỉ mình cách tạo kế hoạch", False),
    ("Đừng tạo kế hoạch, chỉ trả lời thôi", False),
    ("Kế hoạch lô A còn bước nào?", False),
    ("Cà chua bị mốc sương thì làm gì?", False),
])
def test_wants_new_plan(text, expected):
    assert wants_new_plan(text) is expected


def test_generic_answer_is_not_accepted_until_plan_tool_is_called():
    resp, sent, calls = _run([GENERIC, CREATE, DONE])
    assert calls == 1 and len(resp.plan_proposals) == 1
    assert sent[1][-1]["parts"][0]["text"] == CREATE_PLAN_REMINDER
    assert "vệ sinh vườn" not in resp.final_answer


def test_reminds_only_once_so_lavi_can_ask_back():
    ask_back = gemini_reply(MockPart(text="Bạn trồng cây gì?"))
    resp, sent, calls = _run([ask_back], message="Tạo kế hoạch giúp mình, ngày mai cắt tỉa lá")
    assert calls == 0 and len(sent) == 2
    assert "Bạn trồng cây gì?" in resp.final_answer and PLAN_NOT_CREATED_NOTE not in resp.final_answer


def test_says_plainly_when_the_plan_could_not_be_created():
    failed = lambda name, args: MCPCallResponse(tool=name, is_error=True, error_code="VALIDATION", error_message="lỗi")
    resp, _, _ = _run([CREATE, DONE], tool=failed)
    assert PLAN_NOT_CREATED_NOTE in resp.final_answer


def test_normal_question_is_not_reminded():
    _, sent, _ = _run([GENERIC], message="Cà chua bị mốc sương thì làm gì?")
    assert len(sent) == 1


def test_plan_request_never_uses_the_response_cache():
    with patch("app.agent.react_agent.response_cache") as cache:
        _run([CREATE, DONE])
    cache.get.assert_not_called()
    cache.put.assert_not_called()


def test_harvest_date_of_the_new_plan_beats_old_number_in_garden_context():
    _, sent, _ = _run([CREATE, DONE], harvest_days_left=3)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "kỳ thu hoạch: 3 ngày" not in prompt
    # Câu hỏi thường vẫn giữ nguyên tắc an toàn: lấy số ngày ngắn hơn
    _, sent, _ = _run([GENERIC], harvest_days_left=3, message="Còn 30 ngày nữa thu hoạch thì phun thuốc gì?")
    assert "kỳ thu hoạch: 3 ngày" in sent[0][-1]["parts"][0]["text"]


def test_garden_preferences_reach_the_model_and_skip_the_shared_cache():
    with patch("app.agent.react_agent.response_cache") as cache:
        _, sent, _ = _run([GENERIC], message="Cà chua bị mốc sương thì làm gì?", is_organic=True)
    prompt = sent[0][-1]["parts"][0]["text"]
    assert "ưu tiên sinh học" in prompt and "VietGAP" not in prompt
    cache.get.assert_not_called()
    cache.put.assert_not_called()


def test_expired_login_is_told_that_no_plan_was_created():
    resp, _, _ = _run([GENERIC], owner_id="guest:abc")
    assert PLAN_LOGIN_NOTE in resp.final_answer


def test_offline_answer_says_the_plan_was_not_created():
    resp, _, _ = _run([RuntimeError("429")])
    assert resp.is_offline_fallback and PLAN_OFFLINE_NOTE in resp.final_answer


def test_endless_lookups_end_with_forced_plan_tool_and_a_written_answer():
    choices = []

    def llm(contents, tools_declarations=None, system_instruction=None, tool_choice=None):
        choices.append(tool_choice)
        if tool_choice == "none":
            return DONE
        if tool_choice:
            return CREATE
        return gemini_reply(tool_call("list_my_care_plans", status=f"S{len(choices)}"))

    with patch("app.agent.react_agent.gemini_client.call_react_turn", side_effect=llm), \
            patch("app.agent.react_agent.gemini_client.is_available", return_value=True), \
            patch("app.agent.react_agent.mcp_server.call_tool", MagicMock(side_effect=_proposed)):
        resp = ReActAgent(max_iterations=5).run(message=ASK, conversation_id=f"conv-{uuid.uuid4().hex[:8]}", owner_id=OWNER)
    assert choices == [None, None, ["propose_care_plan_change"], None, "none"]
    assert resp.plan_proposals and "bấm Áp dụng" in resp.final_answer


def _plan():
    spray = lambda i, d, status="TODO": {"id": i, "step_type": "SPRAY", "status": status, "title": i, "scheduled_date": d, "product_phi_days": 7}
    return {"harvest_date": "2027-01-20", "steps": [
        spray("s1", "2026-12-13"), spray("s2", "2026-12-29"), spray("s3", "2027-01-02"), spray("s0", "2027-01-03", "DONE"),
        {"id": "h", "step_type": "HARVEST", "status": "TODO", "title": "Thu hoạch", "scheduled_date": "2027-01-20"},
    ]}


def test_earlier_harvest_drops_only_unsafe_sprays_and_moves_the_harvest_step():
    ops = [{"op": "update_plan", "harvest_date": "2027-01-05"}, {"op": "add_step", "step_type": "NOTE", "title": "Ghi chú"}]
    notes = plan_tools._align_steps_with_harvest(ops, _plan())
    # 29/12 là đúng hạn cuối (05/01 trừ 7 ngày) nên được giữ; bước đã làm không bị xóa
    assert [(o["op"], o.get("step_id")) for o in ops] == [
        ("delete_step", "s3"), ("update_plan", None), ("add_step", None), ("update_step", "h")]
    assert ops[-1]["scheduled_date"] == "2027-01-05" and len(notes) == 2


def test_stop_spraying_note_follows_the_last_spray_that_is_kept():
    plan = _plan()
    plan["steps"].append({"id": "n", "step_type": "NOTE", "status": "TODO", "title": "Ngừng phun thuốc, chờ hết thời gian cách ly",
                          "scheduled_date": "2027-01-04"})
    plan["steps"] = [s for s in plan["steps"] if s["id"] != "s0"]
    ops = [{"op": "update_plan", "harvest_date": "2027-01-05"}]
    plan_tools._align_steps_with_harvest(ops, plan)
    assert {o.get("step_id"): o.get("scheduled_date") for o in ops}["n"] == "2026-12-30"


def test_asking_to_move_a_day_without_any_step_is_asked_back():
    ops = [{"op": "update_step", "step_id": "s2", "scheduled_date": "2026-12-24"}]
    ask = plan_tools._wrong_day_question("Tôi bận ngày 23/12, dời lần phun hôm đó giúp tôi", ops, _plan())
    assert "không có bước nào vào ngày 23/12" in ask and "29/12" in ask
    # Ngày đó có lần phun, hoặc câu không trỏ về ngày vừa nhắc: làm bình thường
    assert plan_tools._wrong_day_question("Tôi bận 29/12, dời lần phun hôm đó", ops, _plan()) is None
    assert plan_tools._wrong_day_question("Dời lần phun cuối sang 24/12", ops, _plan()) is None


def test_later_harvest_keeps_every_spray():
    ops = [{"op": "update_plan", "harvest_date": "2027-02-01"}]
    plan_tools._align_steps_with_harvest(ops, _plan())
    assert [o["op"] for o in ops] == ["update_plan", "update_step"]


def test_step_already_moved_by_the_model_is_not_dropped():
    ops = [{"op": "update_plan", "harvest_date": "2027-01-05"}, {"op": "update_step", "step_id": "s3", "scheduled_date": "2026-12-28"}]
    plan_tools._align_steps_with_harvest(ops, _plan())
    assert [(o["op"], o.get("step_id")) for o in ops] == [("update_step", "s3"), ("update_plan", None), ("update_step", "h")]


def test_repeated_sprays_rejected_by_core_do_not_block_the_harvest_change():
    core = MagicMock()
    core.fetch_farmer_care_plan.return_value = _plan()
    core.create_care_plan_proposal.side_effect = [(422, {"detail": "phạm khoảng cách"}), (201, {"id": "p1"})]
    with patch.object(plan_tools, "CoreApiClient", return_value=core), patch.object(plan_tools, "get_authenticated_user_id", return_value="u"):
        out = plan_tools.propose_care_plan_change(
            operations=[{"op": "update_plan", "harvest_date": "2027-01-05"},
                        {"op": "add_step", "step_type": "SPRAY", "title": "Phun lại", "scheduled_date": "2026-12-14"}],
            summary="Đổi ngày thu hoạch", care_plan_id="11111111-1111-1111-1111-111111111111")
    assert out["status"] == "PROPOSED" and "note" in out
    assert all(op["op"] != "add_step" for op in core.create_care_plan_proposal.call_args.kwargs["operations"])
    assert "bỏ lần phun ngày 02/01" in core.create_care_plan_proposal.call_args.kwargs["summary"]
