"""Small in-process rate limiter.

Suitable for single-instance development and tests. Production should use Redis
via a shared store; the interface is intentionally simple so it can be swapped.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque

from .errors import ApiError

_buckets: dict[str, deque[float]] = defaultdict(deque)


def check_rate_limit(key: str, limit: int, window_seconds: int) -> None:
    now = time.monotonic()
    bucket = _buckets[key]
    while bucket and now - bucket[0] > window_seconds:
        bucket.popleft()
    if len(bucket) >= limit:
        raise ApiError(429, "Too many requests. Please try again shortly.", code="rate_limited")
    bucket.append(now)


def reset_rate_limit(prefix: str | None = None) -> None:
    if prefix is None:
        _buckets.clear()
        return
    for key in list(_buckets):
        if key.startswith(prefix):
            del _buckets[key]
