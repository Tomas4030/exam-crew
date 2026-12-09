from __future__ import annotations

from collections import defaultdict
from typing import Any


_usage: dict[str, int] = defaultdict(int)
_calls = 0
_models: set[str] = set()
_providers: set[str] = set()  # OpenRouter provider that served each call
_cost = [0.0]  # USD, as reported by OpenRouter


def record_usage(response: dict[str, Any] | None, model: str | None = None) -> None:
    """Collect token usage from model responses when the provider returns it."""
    global _calls
    _calls += 1
    if model:
        _models.add(model)

    provider = (response or {}).get("provider")
    if isinstance(provider, str) and provider:
        _providers.add(provider)

    usage = (response or {}).get("usage") or {}
    if not isinstance(usage, dict):
        return

    for source_key, target_key in (
        ("prompt_tokens", "promptTokens"),
        ("completion_tokens", "completionTokens"),
        ("total_tokens", "totalTokens"),
        ("reasoning_tokens", "reasoningTokens"),
    ):
        value = usage.get(source_key)
        if isinstance(value, int):
            _usage[target_key] += value
    details = usage.get("completion_tokens_details") or {}
    if isinstance(details, dict) and isinstance(details.get("reasoning_tokens"), int):
        _usage["reasoningTokens"] += details["reasoning_tokens"]
    if isinstance(usage.get("cost"), (int, float)):
        _cost[0] += usage["cost"]


def get_token_usage() -> dict[str, Any]:
    return {
        "calls": _calls,
        "models": sorted(_models),
        "providers": sorted(_providers),
        "promptTokens": _usage.get("promptTokens", 0),
        "completionTokens": _usage.get("completionTokens", 0),
        "reasoningTokens": _usage.get("reasoningTokens", 0),
        "totalTokens": _usage.get("totalTokens", 0),
        "costUsd": round(_cost[0], 6),
    }
