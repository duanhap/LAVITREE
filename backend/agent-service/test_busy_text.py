"""Ngày bận nói trong chat. 24/12/2026 là thứ Năm."""
from datetime import date, timedelta

import pytest

from app.agent.busy_text import busy_days
from app.agent.plan_intent import names_task_days
from app.agent.vn_dates import today_vn
from app.mcp.tools import _busy_day_conflict

TODAY = date(2026, 12, 24)


@pytest.mark.parametrize("message, days", [
    ("chiều nay tôi bận ko phun thuốc đc", ["24"]),
    ("mai mốt tôi bận cả ngày, dời lần phun hôm nay sang bữa khác giúp", ["25", "26"]),
    ("tôi bận cả tuần này", ["24", "25", "26", "27"]),
    ("mai bận dời sang 27/12 giúp", ["25"]),
    ("dời lần phun 25/12 sang 28/12 vì mai tôi bận", ["25"]),
    ("tôi bận 25/12 với 27/12", ["25", "27"]),
    ("tôi bận từ 25 đến 27/12", ["25", "26", "27"]),
    ("tôi bận thứ 7 và chủ nhật", ["26", "27"]),
    ("cuối tuần này mình kẹt việc", ["26", "27"]),
    ("bận thứ 2 đến thứ 4 tuần sau", ["28", "29", "30"]),
    ("3 ngày tới tôi đi vắng", ["24", "25", "26", "27"]),
    ("mai toi ban viec khong phun duoc", ["25"]),
    ("mai mot toi ban viec", ["25", "26"]),
    ("mốt tôi bận", ["26"]),
    ("tôi bận một chút", []),
    ("tuần này tôi bận thứ 7", ["26"]),
    ("tuần sau tôi bận", ["28", "29", "30", "31", "01", "02", "03"]),
    ("mai tôi không bận", []),
    ("mai toi ban ca chua", []),
    ("Bạn ơi mai phun được không", []),
    ("cà chua bị sương mai, tôi bận quá", []),
    ("phun ngày 25/12 được không", []),
])
def test_busy_days(message, days):
    assert [f"{d:%d}" for d in busy_days(message, TODAY)] == days


def test_half_day_keeps_the_part():
    assert busy_days("chiều mai tôi bận", TODAY) == {date(2026, 12, 25): "CHIEU_MAT"}


@pytest.mark.parametrize("message, named", [
    ("Lập kế hoạch cà chua bị mốc sương, có phun thuốc, mai tôi bận", False),
    ("Lập kế hoạch cà chua, tôi bận thứ 7", False),
    ("Lập kế hoạch cà chua, mai tôi bận, 28/12 phun", True),
    ("Lập kế hoạch cà chua, ngày mai phun", True),
])
def test_busy_day_is_not_a_task_day(message, named):
    assert names_task_days(message) is named


def test_step_moved_onto_a_busy_day_is_sent_back():
    tomorrow = today_vn() + timedelta(1)
    move = {"op": "update_step", "scheduled_date": tomorrow.isoformat()}
    said = "mai mốt tôi bận, dời lần phun giúp"
    assert (today_vn() + timedelta(3)).isoformat() in _busy_day_conflict(said, [move])
    assert _busy_day_conflict("chiều nay tôi bận", [move]) is None
    assert _busy_day_conflict("chiều mai tôi bận", [{**move, "time_of_day": "SANG_SOM"}]) is None
    assert _busy_day_conflict(said, [{"op": "mark_done"}]) is None
