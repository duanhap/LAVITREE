"""
System prompts facade backed by `app.observability.prompt_registry` (TASK-11).
Preserves `AGRI_AGENT_SYSTEM_PROMPT` export for backward compatibility while allowing
versioned prompt lookup and runtime rollback via `prompt_registry`.
"""

from app.observability.prompt_registry import prompt_registry


def get_active_system_prompt() -> str:
    return prompt_registry.get_active().content


def get_active_prompt_version() -> str:
    return prompt_registry.active_version_id()


AGRI_AGENT_SYSTEM_PROMPT: str = prompt_registry.get_active().content
