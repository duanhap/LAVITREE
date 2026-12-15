"""
TASK-36 (DAY25): PHI-Safe LRU + TTL Response Cache for Lavitree Agri-Agent.

Strict safety invariants:
1. Cache key hashes `(normalized_query, disease_code, harvest_days_bucket, location, prompt_version, model_name)`.
   `harvest_days_left` is ALWAYS part of the key (`UNKNOWN` vs exact integer) so a near-harvest
   query can NEVER hit a cached response computed for a safe harvest window.
2. Only pure single-turn knowledge responses are eligible for caching:
   - Empty conversation history (first turn only)
   - No `image_context`
   - Not an offline fallback & no error
   - Tools called MUST NOT include dynamic/personal tools
     (`check_weather_risk`, `query_pesticide_store`, `lookup_farmer_history`)
3. Invalidated automatically whenever Admin reindexes approved knowledge sources.
"""

from __future__ import annotations

import copy
import hashlib
import logging
import os
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional

logger = logging.getLogger("agent.cache")

NON_CACHEABLE_TOOLS = frozenset({
    "check_weather_risk",
    "query_pesticide_store",
    "lookup_farmer_history",
    # TASK-39: toàn bộ tool đọc/ghi kế hoạch chăm vườn thuộc dữ liệu cá nhân, tuyệt đối không cache
    "list_my_care_plans",
    "get_care_plan",
    "edit_care_plan",
    "propose_care_plan_change",
    # TASK-49: lịch gợi ý phụ thuộc kế hoạch, ngày bận và thời tiết của user
    "suggest_care_schedule",
})

_WS_RE = re.compile(r"\s+")
_PUNCT_TRIM_RE = re.compile(r"^[\s?!.,;:]+|[\s?!.,;:]+$")


def is_response_cache_enabled() -> bool:
    raw = os.getenv("AGENT_RESPONSE_CACHE_ENABLED", "true").strip().lower()
    return raw in ("1", "true", "yes", "on")


def response_cache_ttl_seconds() -> float:
    try:
        return max(10.0, float(os.getenv("AGENT_RESPONSE_CACHE_TTL_SECONDS", "900")))
    except ValueError:
        return 900.0


def response_cache_max_size() -> int:
    try:
        return max(8, int(os.getenv("AGENT_RESPONSE_CACHE_MAX_SIZE", "256")))
    except ValueError:
        return 256


def normalize_query_for_cache(query: str) -> str:
    cleaned = _WS_RE.sub(" ", (query or "").strip().lower())
    return _PUNCT_TRIM_RE.sub("", cleaned)


def build_phi_safe_cache_key(
    query: str,
    disease_code: Optional[str],
    harvest_days_left: Optional[int],
    location: Optional[str],
    prompt_version: str,
    model_name: str,
) -> str:
    """
    Deterministic SHA-256 key strictly partitioned by PHI harvest window, disease,
    location, prompt version and model name.
    """
    harvest_part = "UNKNOWN" if harvest_days_left is None else str(int(harvest_days_left))
    canonical = "|".join([
        normalize_query_for_cache(query),
        (disease_code or "").strip(),
        harvest_part,
        normalize_query_for_cache(location or ""),
        (prompt_version or "").strip(),
        (model_name or "").strip(),
    ])
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def is_eligible_for_cache(
    history: List[Any],
    image_context: Optional[Dict[str, Any]],
    tools_called: Iterable[str],
    is_offline_fallback: bool,
    plan_id: Optional[str] = None,
) -> bool:
    if plan_id:
        return False
    if history:
        return False
    if image_context is not None:
        return False
    if is_offline_fallback:
        return False
    if any(tool in NON_CACHEABLE_TOOLS for tool in tools_called):
        return False
    return True


@dataclass
class CachedAgentPayload:
    final_answer: str
    citations: List[Dict[str, Any]]
    reference_images: List[Dict[str, Any]]
    suggested_products: List[Dict[str, Any]]
    guardrail_triggered: Optional[str]
    rag_diagnostics: List[Dict[str, Any]]
    created_at: float
    expires_at: float
    expert_review: Optional[Dict[str, Any]] = None


class PhiSafeResponseCache:
    """Thread-safe bounded LRU + TTL cache with hit/miss metrics and instant invalidation."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: "OrderedDict[str, CachedAgentPayload]" = OrderedDict()
        self._hits = 0
        self._misses = 0
        self._invalidations = 0

    def get(self, key: str) -> Optional[CachedAgentPayload]:
        if not is_response_cache_enabled():
            return None
        now = time.time()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                self._misses += 1
                return None
            if now >= entry.expires_at:
                del self._entries[key]
                self._misses += 1
                return None
            self._entries.move_to_end(key)
            self._hits += 1
            return copy.deepcopy(entry)

    def put(
        self,
        key: str,
        final_answer: str,
        citations: List[Dict[str, Any]],
        reference_images: List[Dict[str, Any]],
        suggested_products: List[Dict[str, Any]],
        guardrail_triggered: Optional[str],
        rag_diagnostics: List[Dict[str, Any]],
        ttl_seconds: Optional[float] = None,
        expert_review: Optional[Dict[str, Any]] = None,
    ) -> None:
        if not is_response_cache_enabled():
            return
        ttl = ttl_seconds if ttl_seconds is not None else response_cache_ttl_seconds()
        max_size = response_cache_max_size()
        now = time.time()
        payload = CachedAgentPayload(
            final_answer=final_answer,
            citations=copy.deepcopy(citations),
            reference_images=copy.deepcopy(reference_images),
            suggested_products=copy.deepcopy(suggested_products),
            guardrail_triggered=guardrail_triggered,
            rag_diagnostics=copy.deepcopy(rag_diagnostics),
            created_at=now,
            expires_at=now + ttl,
            expert_review=copy.deepcopy(expert_review),
        )
        with self._lock:
            self._entries[key] = payload
            self._entries.move_to_end(key)
            while len(self._entries) > max_size:
                self._entries.popitem(last=False)

    def invalidate(self, reason: str = "manual") -> int:
        with self._lock:
            cleared = len(self._entries)
            self._entries.clear()
            self._invalidations += 1
        if cleared:
            logger.info(f"[ResponseCache] Invalidated {cleared} cached entry/entries (reason={reason}).")
        return cleared

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            total = self._hits + self._misses
            return {
                "enabled": is_response_cache_enabled(),
                "entries": len(self._entries),
                "hits": self._hits,
                "misses": self._misses,
                "hit_rate_pct": round(100.0 * self._hits / total, 2) if total else 0.0,
                "invalidations": self._invalidations,
            }


response_cache = PhiSafeResponseCache()
