"""The maps members asked for on the Kill day page (migration 0425).

The dashboard's button writes down a server and a time; asking for the list here
also tells the database that a collector is listening, and without that for 15
minutes the button is off. So it is asked on every run of `auto`, whether or not
anything can be scanned right now, and not at all while the owner has the map
scan switched off.

A request stays listed until a whole scan that began after it has reached the
database, some two minutes after the last tap. `next_request` is what keeps the
same request from being scanned again meanwhile.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime

import httpx

TAKE = "/rest/v1/rpc/take_kill_day_scan_requests"
#: This runs before the routines: a slow line must not hold them up.
TIMEOUT = httpx.Timeout(5.0)
#: A scan that has not answered its request after this long was not whole there.
ANSWER_SECONDS = 480.0
#: Views of one map less than a minute apart are one scan to the database (0424),
#: and a scan that began before the request does not answer it.
APART_SECONDS = 65.0


@dataclass(frozen=True)
class ScanRequest:
    server: int
    #: Epoch seconds, by the database's clock.
    asked_at: float


def open_client() -> httpx.Client | None:
    """The database as the sync worker reaches it, or None without its settings."""
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SECRET_KEY")
    if not url or not key:
        return None
    return httpx.Client(
        base_url=url, headers={"apikey": key, "Authorization": f"Bearer {key}"}, timeout=TIMEOUT
    )


def take(client: httpx.Client) -> list[ScanRequest]:
    """What is asked for, oldest first; this also says that we are here.

    Raises httpx.HTTPError when the database cannot be asked, ValueError when it
    answers something else. No such function there yet is an empty list.
    """
    answer = client.post(TAKE, json={})
    if answer.status_code == httpx.codes.NOT_FOUND:
        return []
    answer.raise_for_status()
    try:
        return [
            ScanRequest(int(row["server_id"]), datetime.fromisoformat(row["asked_at"]).timestamp())
            for row in answer.json()
        ]
    except (KeyError, TypeError) as exc:
        msg = f"not a list of requests: {exc!r}"
        raise ValueError(msg) from exc


def dropped_key(server: int) -> str:
    """Where the schedule keeps which request for a map was taken out of the queue."""
    return f"_dropped_scan_{server}"


def answered(request: ScanRequest, began: float, now: float) -> bool:
    """Whether a good scan that `began` after it is on its way to the database."""
    return began > request.asked_at and now - began < ANSWER_SECONDS


def next_request(
    requests: Iterable[ScanRequest],
    began: Callable[[int], float],
    ended: Callable[[int], float],
    now: float,
    dropped: Callable[[int], float] = lambda _: 0.0,
) -> int | None:
    """The server to scan now, or None.

    `began` and `ended` are of our last good scan of a server, 0 without one;
    `dropped` is when the request that was taken out of the queue here was made.
    """
    for request in requests:
        if request.asked_at <= dropped(request.server):
            continue
        if answered(request, began(request.server), now):
            continue
        if now - ended(request.server) < APART_SECONDS:
            continue  # next time round
        return request.server
    return None
