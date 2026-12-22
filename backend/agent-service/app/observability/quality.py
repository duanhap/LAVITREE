"""Điểm chất lượng câu trả lời của lần chấm gần nhất, do eval/run_all_evals.py --publish ghi ra."""

from __future__ import annotations

import json
import logging
import os
from typing import Any, Dict, Optional

logger = logging.getLogger("agent.observability.quality")

LATEST_EVAL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "latest_eval.json")


def load_latest_quality(active_prompt_version: str, active_model: str, path: str = LATEST_EVAL_PATH) -> Optional[Dict[str, Any]]:
    """None khi chưa từng chấm. `is_current` = false khi web đã đổi prompt hoặc model từ sau lần chấm."""
    if not os.path.exists(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        is_current = data["prompt_version"] == active_prompt_version and data["llm_model"] == active_model
        return {**data, "is_current": is_current}
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.warning("Không đọc được điểm chất lượng %s: %s", path, type(exc).__name__)
        return None
