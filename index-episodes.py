#!/usr/bin/env python3
"""
DhakaFlix Episode Indexer
Fetches individual Season -> Episode video file lists for every show inside:
  - data/tv-series.json
  - data/korean-series.json
  - data/anime-series.json

Saves compact sharded JSON files under data/eps/<catId>_<shard>.json so the web app
lazy-loads only the single small shard needed when a user opens a TV series.

Usage:
    python index-episodes.py
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

# Windows consoles default to cp1252, which cannot print characters like
# the star in DhakaFlix folder names and crashes the crawl on a WARN line.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
from typing import Any

DATA_DIR = Path(os.environ.get("CATALOG_DIR") or Path(__file__).resolve().parent / "data")
EPS_DIR = DATA_DIR / "eps"
SERIES_CATS = ["tv-series", "korean-series", "anime-series"]
VIDEO_EXTS = {".mkv", ".mp4", ".avi", ".mov", ".wmv", ".flv", ".m4v", ".webm", ".ts", ".mpg", ".mpeg"}
# Keep concurrency low: this now runs automatically every few hours
# against the DhakaFlix servers, so it must not hammer them. 3 parallel
# requests to one host is plenty; a full index simply takes a few
# minutes longer. Override with EPISODE_WORKERS only if really needed.
MAX_WORKERS = max(1, int(os.environ.get("EPISODE_WORKERS") or 3))


def shard_for_title(title: str) -> str:
    ch = (title or "").strip()[:1].lower()
    return ch if "a" <= ch <= "z" else "0"


def h5ai_get(host: str, path: str, what: int = 2, retries: int = 3) -> list[dict[str, Any]]:
    payload = json.dumps({"action": "get", "items": {"href": path, "what": what}}).encode("utf-8")
    url = host + path
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(
                url,
                data=payload,
                headers={"Content-Type": "application/json", "User-Agent": "DhakaFlixHub-EpIndexer/1.0"},
            )
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw).get("items", [])
        except Exception as err:
            last_err = err
            if attempt < retries:
                time.sleep(0.5 * attempt)
    raise RuntimeError(f"{url}: {last_err}")


def natural_key(text: str) -> list[Any]:
    return [int(p) if p.isdigit() else p.lower() for p in re.split(r"(\d+)", text)]


def fetch_show_episodes(host: str, base: str, show: dict[str, Any]) -> tuple[str, str, dict[str, list[list[Any]]]]:
    show_d = show["d"]
    full_path = base + show_d
    shard = shard_for_title(show.get("t", ""))
    items = h5ai_get(host, full_path, what=2)

    grouped: dict[str, list[list[Any]]] = defaultdict(list)
    prefix_len = len(full_path)

    for it in items:
        href = it.get("href", "")
        if not href.startswith(full_path) or href.endswith("/"):
            continue
        rel = href[prefix_len:]
        if not rel:
            continue
        fname = urllib.parse.unquote(rel.rsplit("/", 1)[-1])
        ext = os.path.splitext(fname)[1].lower()
        if ext not in VIDEO_EXTS:
            continue

        # Determine season bucket name from first folder segment inside show folder
        if "/" in rel:
            season_seg = rel.split("/", 1)[0]
            season_name = urllib.parse.unquote(season_seg)
        else:
            season_name = "Episodes"

        grouped[season_name].append([rel, int(it.get("size") or 0)])

    # Check if any declared season subfolder had 0 files in what=2 (deeper nesting like Special/Batch/Disc)
    seasons_declared = show.get("s") or []
    for sname, s_rel in seasons_declared:
        if sname not in grouped:
            # Try fetching that specific season subfolder directly
            s_full = base + s_rel
            try:
                sub_items = h5ai_get(host, s_full, what=2)
                for it in sub_items:
                    href = it.get("href", "")
                    if not href.startswith(full_path) or href.endswith("/"):
                        continue
                    rel = href[prefix_len:]
                    fname = urllib.parse.unquote(rel.rsplit("/", 1)[-1])
                    if os.path.splitext(fname)[1].lower() in VIDEO_EXTS:
                        grouped[sname].append([rel, int(it.get("size") or 0)])
            except Exception:
                pass

    # Sort seasons & episodes naturally
    sorted_seasons: dict[str, list[list[Any]]] = {}
    for sname in sorted(grouped.keys(), key=natural_key):
        eps = sorted(grouped[sname], key=lambda pair: natural_key(urllib.parse.unquote(pair[0])))
        # Deduplicate while preserving order
        seen: set[str] = set()
        unique_eps = []
        for ep in eps:
            if ep[0] not in seen:
                seen.add(ep[0])
                unique_eps.append(ep)
        sorted_seasons[sname] = unique_eps

    return shard, show_d, sorted_seasons


def index_category(cat_id: str) -> tuple[int, int, int]:
    cat_path = DATA_DIR / f"{cat_id}.json"
    if not cat_path.exists():
        print(f"SKIP {cat_id}: file missing")
        return 0, 0, 0

    data = json.loads(cat_path.read_text(encoding="utf-8"))
    host = data["host"]
    base = data["base"]
    shows = data["movies"]

    print(f"\n[{cat_id}] indexing episodes for {len(shows)} shows ...")
    t0 = time.time()
    shards: dict[str, dict[str, dict[str, list[list[Any]]]]] = defaultdict(dict)
    total_eps = 0
    errors = 0
    failed: list[dict[str, Any]] = []

    pool = ThreadPoolExecutor(max_workers=MAX_WORKERS)
    try:
        futures = {pool.submit(fetch_show_episodes, host, base, s): s for s in shows}
        done = 0
        for fut in as_completed(futures):
            done += 1
            try:
                shard, show_d, ep_map = fut.result()
                if ep_map:
                    shards[shard][show_d] = ep_map
                    total_eps += sum(len(v) for v in ep_map.values())
            except Exception as exc:
                errors += 1
                failed.append(futures[fut])
                if errors <= 5:
                    print(f"  WARN: {exc}")
            if done % 250 == 0 or done == len(shows):
                print(f"  progress: {done}/{len(shows)} ({total_eps:,} episodes, {time.time() - t0:.1f}s)")
            # Circuit breaker: if most early requests fail, the host is
            # down. Stop instead of retrying thousands of shows against
            # it; the caller keeps the previous catalog and episodes.
            if done >= 60 and errors > done // 2:
                raise RuntimeError(
                    f"{cat_id}: {errors} of the first {done} episode requests failed; "
                    "the DhakaFlix host looks unreachable, aborting this refresh."
                )
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    # A large error share means a partial index. Fail the refresh (the
    # server then keeps the previous catalog) instead of silently
    # replacing good episode data with a much smaller set.
    if errors > max(20, len(shows) // 10):
        raise RuntimeError(
            f"{cat_id}: {errors} of {len(shows)} shows failed to index; "
            "keeping the previous episode data."
        )

    EPS_DIR.mkdir(parents=True, exist_ok=True)
    # For the few shows that failed transiently, keep their previously
    # indexed episodes instead of dropping them until the next refresh.
    if failed:
        old_by_show: dict[str, Any] = {}
        for old_file in EPS_DIR.glob(f"{cat_id}_*.json"):
            try:
                old_by_show.update(json.loads(old_file.read_text(encoding="utf-8")))
            except Exception:
                pass
        restored = 0
        for show in failed:
            previous = old_by_show.get(show["d"])
            if previous:
                shards[shard_for_title(show.get("t", ""))][show["d"]] = previous
                total_eps += sum(len(v) for v in previous.values())
                restored += 1
        if restored:
            print(f"  kept previous episodes for {restored} show(s) that failed this run")
    # Remove old shards for this cat before writing new ones
    for old in EPS_DIR.glob(f"{cat_id}_*.json"):
        old.unlink()

    bytes_written = 0
    for shard, mapping in sorted(shards.items()):
        out_file = EPS_DIR / f"{cat_id}_{shard}.json"
        raw = json.dumps(mapping, ensure_ascii=False, separators=(",", ":"))
        out_file.write_text(raw, encoding="utf-8")
        bytes_written += out_file.stat().st_size

    print(
        f"  DONE {cat_id}: {len(shows)} shows, {total_eps:,} episodes, "
        f"{len(shards)} shards, {bytes_written / (1024*1024):.2f} MB, {errors} errors"
    )
    return len(shows), total_eps, bytes_written


def main() -> None:
    t0 = time.time()
    grand_shows = 0
    grand_eps = 0
    grand_bytes = 0
    for cid in SERIES_CATS:
        s, e, b = index_category(cid)
        grand_shows += s
        grand_eps += e
        grand_bytes += b
    print(
        f"\nALL DONE in {time.time() - t0:.1f}s! "
        f"{grand_shows:,} shows, {grand_eps:,} individual episodes indexed into "
        f"{grand_bytes / (1024*1024):.2f} MB under {EPS_DIR}"
    )


if __name__ == "__main__":
    main()
