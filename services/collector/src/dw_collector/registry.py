"""Command → normalizer dispatch.

Unknown commands are not errors (FR-COL-003): the router records them for
the discovery inbox and moves on. Registration happens at import time via
the @register decorator; dw_collector.normalize imports every normalizer
module for its side effects.
"""

from __future__ import annotations

from collections.abc import Callable

from dw_collector.models import NormalizedRow, Observation

Normalizer = Callable[[Observation], list[NormalizedRow]]

_registry: dict[str, Normalizer] = {}
# Commands whose normalizer reads `Observation.request`: their response does
# not say what it answers (request_log.with_request pairs it).
_wants_request: set[str] = set()


def register(command: str, *, wants_request: bool = False) -> Callable[[Normalizer], Normalizer]:
    def decorator(fn: Normalizer) -> Normalizer:
        if command in _registry:
            msg = f"normalizer already registered for {command!r}"
            raise ValueError(msg)
        _registry[command] = fn
        if wants_request:
            _wants_request.add(command)
        return fn

    return decorator


def get(command: str) -> Normalizer | None:
    return _registry.get(command)


def wants_request(command: str) -> bool:
    return command in _wants_request


def known_commands() -> frozenset[str]:
    return frozenset(_registry)
