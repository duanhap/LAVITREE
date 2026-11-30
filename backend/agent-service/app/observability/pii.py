"""
PII Redaction utilities for Lavitree Agent Observability (TASK-11).
Masks Vietnamese phone numbers, emails, JWT/Bearer tokens, and API keys
before persisting traces or writing structured JSONL logs.
"""

from __future__ import annotations

import re
from typing import Any

# JWT (header.payload.signature) or explicit Bearer tokens
_BEARER_PATTERN = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*")
_JWT_PATTERN = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
# Common API key formats (Google AIza..., OpenAI sk-...)
_API_KEY_PATTERN = re.compile(r"\b(?:AIza[0-9A-Za-z\-_]{20,}|sk-[A-Za-z0-9\-_]{16,})\b")
# Email addresses
_EMAIL_PATTERN = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
# Vietnamese mobile/landline phone numbers (03x, 05x, 07x, 08x, 09x, +84...) with optional spaces/dots/dashes
_VN_PHONE_PATTERN = re.compile(
    r"(?<!\d)(?:\+?84|0)(?:[\s.\-]?[35789])(?:[\s.\-]?\d){8}(?!\d)"
)


def redact_pii(text: str) -> str:
    """Mask PII and credentials in a string while keeping agronomic content intact."""
    if not text:
        return text
    masked = _BEARER_PATTERN.sub("Bearer [REDACTED_TOKEN]", text)
    masked = _JWT_PATTERN.sub("[REDACTED_TOKEN]", masked)
    masked = _API_KEY_PATTERN.sub("[REDACTED_KEY]", masked)
    masked = _EMAIL_PATTERN.sub("[REDACTED_EMAIL]", masked)
    masked = _VN_PHONE_PATTERN.sub("[REDACTED_PHONE]", masked)
    return masked


def redact_payload(data: Any) -> Any:
    """Recursively redact PII in nested dict/list/string structures without mutating input."""
    if isinstance(data, str):
        return redact_pii(data)
    if isinstance(data, dict):
        return {k: redact_payload(v) for k, v in data.items()}
    if isinstance(data, list):
        return [redact_payload(item) for item in data]
    if isinstance(data, tuple):
        return [redact_payload(item) for item in data]
    return data
