#!/usr/bin/env python3
"""
DhakaFlix Catalog Crawler
Indexes movie categories from local DhakaFlix h5ai servers into compact static JSON files
inside ./data/ so the site can be hosted for free on GitHub Pages / Cloudflare Pages / locally.

Usage:
    python update-catalog.py
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# Windows consoles default to cp1252, which cannot print characters like
# the star in DhakaFlix folder names and crashes the crawl on a WARN line.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
from typing import Any

OUTPUT_DIR = Path(os.environ.get("CATALOG_DIR") or Path(__file__).resolve().parent / "data")

VIDEO_EXTS = {".mkv", ".mp4", ".avi", ".mov", ".wmv", ".flv", ".m4v", ".webm", ".ts", ".mpg", ".mpeg"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

CATEGORIES = [
    {
        "id": "english-movies",
        "name": "English Movies",
        "shortName": "English",
        "description": "Hollywood & English movies organized by year",
        "host": "http://172.16.50.7",
        "path": "/DHAKA-FLIX-7/English%20Movies/",
        "mode": "years",
        "accent": "#3b82f6",
        "icon": "film",
    },
    {
        "id": "english-movies-1080p",
        "name": "English Movies (1080p)",
        "shortName": "English 1080p",
        "description": "Full HD 1080p English movies by year",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/English%20Movies%20%281080p%29/",
        "mode": "years",
        "accent": "#06b6d4",
        "icon": "hd",
    },
    {
        "id": "hindi-movies",
        "name": "Hindi Movies",
        "shortName": "Hindi",
        "description": "Bollywood & Hindi movies organized by year",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/Hindi%20Movies/",
        "mode": "years",
        "accent": "#f59e0b",
        "icon": "sparkles",
    },
    {
        "id": "south-indian",
        "name": "South Indian Movies",
        "shortName": "South Indian",
        "description": "Tamil, Telugu, Malayalam & Kannada movies",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/South%20Movies/",
        "mode": "years",
        "accent": "#ef4444",
        "icon": "flame",
    },
    {
        "id": "south-hindi-dubbed",
        "name": "South Hindi Dubbed",
        "shortName": "South Dubbed",
        "description": "South Indian blockbusters dubbed in Hindi",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/Hindi%20Dubbed/",
        "mode": "years",
        "accent": "#f97316",
        "icon": "mic",
    },
    {
        "id": "kolkata-bangla",
        "name": "Kolkata Bangla Movies",
        "shortName": "Bangla",
        "description": "Tollywood & classic Kolkata Bangla films",
        "host": "http://172.16.50.7",
        "path": "/DHAKA-FLIX-7/Kolkata%20Bangla%20Movies/",
        "mode": "years",
        "accent": "#10b981",
        "icon": "star",
    },
    {
        "id": "animation",
        "name": "Animation Movies",
        "shortName": "Animation",
        "description": "Animated & anime movies by year",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/Animation%20Movies/",
        "mode": "years",
        "accent": "#a855f7",
        "icon": "palette",
    },
    {
        "id": "animation-1080p",
        "name": "Animation Movies (1080p)",
        "shortName": "Animation 1080p",
        "description": "Full HD 1080p animated & anime collection",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/Animation%20Movies%20%281080p%29/",
        "mode": "flat",
        "accent": "#ec4899",
        "icon": "hd",
    },
    {
        "id": "foreign-language",
        "name": "Foreign Language",
        "shortName": "Foreign",
        "description": "Korean, Japanese, Spanish, Turkish & world cinema",
        "host": "http://172.16.50.7",
        "path": "/DHAKA-FLIX-7/Foreign%20Language%20Movies/",
        "mode": "subcats",
        "accent": "#14b8a6",
        "icon": "globe",
    },
    {
        "id": "imdb-top-250",
        "name": "IMDb Top-250",
        "shortName": "IMDb Top 250",
        "description": "All-time highest rated cinema classics",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/IMDb%20Top-250%20Movies/",
        "mode": "flat",
        "accent": "#eab308",
        "icon": "trophy",
    },
    {
        "id": "3d-movies",
        "name": "3D Movies",
        "shortName": "3D",
        "description": "Full HD 3D HSBS & BluRay movies",
        "host": "http://172.16.50.7",
        "path": "/DHAKA-FLIX-7/3D%20Movies/",
        "mode": "flat",
        "accent": "#6366f1",
        "icon": "glasses",
    },
    {
        "id": "tv-series",
        "name": "TV & WEB Series",
        "shortName": "TV Series",
        "description": "English, Hindi & global TV / web series by year",
        "host": "http://172.16.50.12",
        "path": "/DHAKA-FLIX-12/TV-WEB-Series/",
        "mode": "series-buckets",
        "kind": "series",
        "accent": "#f43f5e",
        "icon": "tv",
    },
    {
        "id": "korean-series",
        "name": "Korean TV & WEB Series",
        "shortName": "K-Drama",
        "description": "K-Dramas & Korean web series with posters",
        "host": "http://172.16.50.14",
        "path": "/DHAKA-FLIX-14/KOREAN%20TV%20%26%20WEB%20Series/",
        "mode": "series-flat",
        "kind": "series",
        "accent": "#ec4899",
        "icon": "heart",
    },
    {
        "id": "anime-series",
        "name": "Anime & Cartoon Series",
        "shortName": "Anime",
        "description": "Anime & animated TV series organized by year",
        "host": "http://172.16.50.10",
        "path": "/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/",
        "mode": "series-buckets",
        "kind": "series",
        "accent": "#8b5cf6",
        "icon": "sparkles",
    },
]

SKIP_SUBNAMES = {"readme.txt", "thumbs.db", "desktop.ini"}


class CrawlAbort(RuntimeError):
    """Raised by the circuit breaker to stop the whole crawl."""


def h5ai_get(host: str, path: str, what: int = 1, retries: int = 3) -> list[dict[str, Any]]:
    payload = json.dumps({"action": "get", "items": {"href": path, "what": what}}).encode("utf-8")
    url = host + path
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(
                url,
                data=payload,
                headers={"Content-Type": "application/json", "User-Agent": "DhakaFlixHub-Indexer/1.0"},
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw).get("items", [])
        except Exception as err:
            last_err = err
            if attempt < retries:
                time.sleep(0.8 * attempt)
    raise RuntimeError(f"Failed to fetch {url}: {last_err}")


def last_segment(href: str) -> str:
    trimmed = href.rstrip("/")
    seg = trimmed.rsplit("/", 1)[-1]
    return urllib.parse.unquote(seg)


def extract_year_from_folder(name: str) -> str | None:
    """Turn folder names like '(2026)', '(2024) 1080p', '2025' into clean year keys."""
    m = re.match(r"^\(?(\d{4})\)?(?:\s*1080p)?$", name.strip(), re.I)
    if m:
        return m.group(1)
    m2 = re.match(r"^\(?(\d{4}\s*[-&]\s*\d{4})\)?", name.strip())
    if m2:
        return re.sub(r"\s+", "", m2.group(1))
    m3 = re.match(r"^\(?(\d{4})\)?\s*(?:1080p\s*)?&\s*Before$", name.strip(), re.I)
    if m3:
        return f"{m3.group(1)} & Before"
    return None


def clean_title_and_meta(raw_name: str, fallback_year: str = "") -> dict[str, Any]:
    """Parse raw DhakaFlix folder name into clean display title + tags."""
    name = raw_name.strip()
    # Strip trailing slash if any
    name = name.rstrip("/")

    # Extract IMDb rank prefix like "001. "
    rank = None
    rm = re.match(r"^(\d{1,3})\.\s+(.*)$", name)
    if rm:
        rank = int(rm.group(1))
        name = rm.group(2).strip()

    # Strip "(TV Series ...)" / "(TV Mini Series ...)" from display title cleanly
    year_match = re.search(r"[\(\[]?(19\d{2}|20\d{2})[\)\]]?", name)
    year = year_match.group(1) if year_match else (fallback_year if re.match(r"^\d{4}$", fallback_year) else "")

    # Extract quality / audio / flags from full raw name
    tags: list[str] = []
    if re.search(r"\b(2160p|4K|UHD)\b", raw_name, re.I):
        tags.append("4K")
    elif re.search(r"\b1080p\b", raw_name, re.I):
        tags.append("1080p")
    elif re.search(r"\b720p\b", raw_name, re.I):
        tags.append("720p")
    elif re.search(r"\b480p\b", raw_name, re.I):
        tags.append("480p")

    if re.search(r"\b3D\b", raw_name, re.I):
        tags.append("3D")
    if re.search(r"multi[\s\-]*audio", raw_name, re.I):
        tags.append("Multi Audio")
    elif re.search(r"dual[\s\-]*audio", raw_name, re.I):
        tags.append("Dual Audio")
    elif re.search(r"\bhindi\s*dub", raw_name, re.I):
        tags.append("Hindi Dub")
    elif re.search(r"\bbangla\s*dub", raw_name, re.I):
        tags.append("Bangla Dub")

    if re.search(r"\b(HDTC|HDCAM|CAMRip|PreDVD|TS)\b", raw_name, re.I):
        tags.append("CAM/TC")
    elif re.search(r"\bIMAX\b", raw_name, re.I):
        tags.append("IMAX")
    elif re.search(r"\b(HEVC|x265)\b", raw_name, re.I):
        tags.append("x265")

    # Clean display title: cut everything starting from (TV Series / year tag / release marker
    title = name
    cut_tv = re.search(r"\s*\(TV\s+(?:Mini\s+)?(?:Series|Cartoon|Show|Special)\b", title, re.I)
    cut = re.search(r"\s*[\(\[]?(19\d{2}|20\d{2})[\)\]]?", title)
    if cut_tv and cut_tv.start() > 1:
        title = title[: cut_tv.start()]
    elif cut and cut.start() > 1:
        title = title[: cut.start()]
    else:
        cut2 = re.search(
            r"\s+(?:2160p|1080p|720p|480p|4K|WEB|BluRay|BRRip|BDRip|DVDRip|HDTV|HDRip|\[)",
            title,
            re.I,
        )
        if cut2 and cut2.start() > 1:
            title = title[: cut2.start()]

    title = title.replace("_", " ").strip(" -–._[]()")
    if not title:
        title = name

    return {"title": title, "year": year, "tags": tags, "rank": rank}


def pick_best_poster(images: list[dict[str, Any]]) -> str | None:
    if not images:
        return None
    def score(img: dict[str, Any]) -> tuple[int, int]:
        fname = last_segment(img["href"]).lower()
        priority = 0
        if any(k in fname for k in ("poster", "cover", "folder", "front")):
            priority = 3
        elif fname.startswith("a_") or fname.startswith("a1") or "al_" in fname:
            priority = 2
        elif fname.endswith((".jpg", ".jpeg", ".webp")):
            priority = 1
        return (priority, int(img.get("size") or 0))
    best = max(images, key=score)
    return best["href"]


def group_movies_from_items(
    items: list[dict[str, Any]],
    root_path: str,
    cat_id: str,
    group_label: str,
    base_prefix: str,
) -> list[dict[str, Any]]:
    """
    Given h5ai items under root_path (from what=2), group files into movie objects.
    Handles:
      - Standard movie folders: root_path/<movie_folder>/<video.mkv + poster.jpg>
      - Direct video files placed directly inside root_path
    """
    inside = [
        it for it in items
        if it.get("href", "").startswith(root_path) and it["href"] != root_path
    ]
    # Map direct child folder href -> lists of files inside
    folder_files: dict[str, list[dict[str, Any]]] = {}
    folder_time: dict[str, int] = {}
    loose_videos: list[dict[str, Any]] = []
    nested_subdirs: list[str] = []

    root_len = len(root_path)
    for it in inside:
        href = it["href"]
        rel = href[root_len:]
        if not rel:
            continue
        parts = [p for p in rel.split("/") if p]
        if len(parts) == 1:
            if href.endswith("/"):
                folder_files.setdefault(href, [])
                folder_time[href] = int(it.get("time") or 0)
            else:
                ext = os.path.splitext(urllib.parse.unquote(parts[0]))[1].lower()
                if ext in VIDEO_EXTS:
                    loose_videos.append(it)
        elif len(parts) == 2:
            parent_href = root_path + parts[0] + "/"
            folder_files.setdefault(parent_href, [])
            if href.endswith("/"):
                nested_subdirs.append(href)
            else:
                folder_files[parent_href].append(it)
        else:
            # Deeper nesting (e.g. multi-disc or collection subfolders)
            parent_href = root_path + parts[0] + "/"
            if not href.endswith("/"):
                folder_files.setdefault(parent_href, []).append(it)

    movies: list[dict[str, Any]] = []

    for f_href, files in sorted(folder_files.items(), key=lambda kv: kv[0].lower()):
        folder_name = last_segment(f_href)
        if folder_name.lower() in SKIP_SUBNAMES:
            continue
        videos = []
        images = []
        for f in files:
            fname = last_segment(f["href"])
            if fname.lower() in SKIP_SUBNAMES:
                continue
            ext = os.path.splitext(fname)[1].lower()
            if ext in VIDEO_EXTS:
                videos.append(f)
            elif ext in IMAGE_EXTS:
                images.append(f)

        # Skip empty folders or non-movie folders without videos (unless nested_subdirs existed)
        if not videos:
            continue

        # Sort videos: largest / highest quality first
        videos.sort(key=lambda v: -(int(v.get("size") or 0)))

        parsed = clean_title_and_meta(folder_name, fallback_year=group_label)
        poster_href = pick_best_poster(images)

        # Relative paths from category base_prefix keep JSON super small
        def rel_path(h: str) -> str:
            return h[len(base_prefix):] if h.startswith(base_prefix) else h

        total_time = max(
            [folder_time.get(f_href, 0)] + [int(v.get("time") or 0) for v in videos]
        )

        # Compact movie tuple/object using short keys
        entry: dict[str, Any] = {
            "t": parsed["title"],           # clean title
            "y": parsed["year"],            # release year (string)
            "g": group_label,               # year folder / language group
            "d": rel_path(f_href),          # folder relative path
            "ts": int(total_time // 1000),  # unix timestamp seconds
            "f": [
                [rel_path(v["href"]), int(v.get("size") or 0)]
                for v in videos[:12]
            ],
        }
        if poster_href:
            entry["p"] = rel_path(poster_href)
        if parsed["tags"]:
            entry["q"] = parsed["tags"]
        if parsed["rank"] is not None:
            entry["r"] = parsed["rank"]
        if folder_name != parsed["title"]:
            entry["n"] = folder_name

        movies.append(entry)

    # Handle loose video files directly in a year/category folder
    for v in loose_videos:
        fname = last_segment(v["href"])
        stem = os.path.splitext(fname)[0]
        parsed = clean_title_and_meta(stem, fallback_year=group_label)
        rel = v["href"][len(base_prefix):] if v["href"].startswith(base_prefix) else v["href"]
        entry = {
            "t": parsed["title"],
            "y": parsed["year"],
            "g": group_label,
            "d": v["href"][: v["href"].rfind("/") + 1][len(base_prefix):],
            "ts": int((v.get("time") or 0) // 1000),
            "f": [[rel, int(v.get("size") or 0)]],
        }
        if parsed["tags"]:
            entry["q"] = parsed["tags"]
        if stem != parsed["title"]:
            entry["n"] = stem
        movies.append(entry)

    return movies


def group_series_from_items(
    items: list[dict[str, Any]],
    root_path: str,
    base_prefix: str,
) -> list[dict[str, Any]]:
    """
    Given h5ai what=2 items for a TV/Anime/K-Drama folder, extract each show with:
      - clean title, year, quality/audio tags, poster, folder path, latest timestamp
      - list of season subfolders (relative paths from base_prefix)
    """
    inside = [
        it for it in items
        if it.get("href", "").startswith(root_path) and it["href"] != root_path
    ]
    show_dirs: dict[str, dict[str, Any]] = {}
    root_len = len(root_path)

    for it in inside:
        href = it["href"]
        rel = href[root_len:]
        if not rel:
            continue
        parts = [p for p in rel.split("/") if p]
        if len(parts) == 1 and href.endswith("/"):
            rec = show_dirs.setdefault(href, {"time": 0, "images": [], "seasons": [], "loose_videos": []})
            rec["time"] = max(rec["time"], int(it.get("time") or 0))
        elif len(parts) >= 2:
            parent_href = root_path + parts[0] + "/"
            rec = show_dirs.setdefault(parent_href, {"time": 0, "images": [], "seasons": [], "loose_videos": []})
            rec["time"] = max(rec["time"], int(it.get("time") or 0))
            if len(parts) == 2:
                if href.endswith("/"):
                    rec["seasons"].append((last_segment(href), href))
                else:
                    fname = last_segment(href)
                    if fname.lower() not in SKIP_SUBNAMES:
                        ext = os.path.splitext(fname)[1].lower()
                        if ext in IMAGE_EXTS:
                            rec["images"].append(it)
                        elif ext in VIDEO_EXTS:
                            rec["loose_videos"].append(it)

    def rel_path(h: str) -> str:
        return h[len(base_prefix):] if h.startswith(base_prefix) else h

    series_list: list[dict[str, Any]] = []
    for s_href, info in sorted(show_dirs.items(), key=lambda kv: kv[0].lower()):
        folder_name = last_segment(s_href)
        if folder_name.lower() in SKIP_SUBNAMES:
            continue
        # Must have either season subfolders or video files
        if not info["seasons"] and not info["loose_videos"]:
            continue

        parsed = clean_title_and_meta(folder_name)
        poster_href = pick_best_poster(info["images"])
        year = parsed["year"] or "Other"

        seasons_sorted = sorted(
            info["seasons"],
            key=lambda pair: (
                int(re.search(r"\d+", pair[0]).group(0)) if re.search(r"\d+", pair[0]) else 999,
                pair[0].lower(),
            ),
        )

        entry: dict[str, Any] = {
            "t": parsed["title"],
            "y": parsed["year"],
            "g": year,
            "d": rel_path(s_href),
            "ts": int(info["time"] // 1000),
            "s": [[sname, rel_path(sh)] for sname, sh in seasons_sorted],
            "k": "s",  # series marker
        }
        if poster_href:
            entry["p"] = rel_path(poster_href)
        if parsed["tags"]:
            entry["q"] = parsed["tags"]
        if info["loose_videos"]:
            vids = sorted(info["loose_videos"], key=lambda v: last_segment(v["href"]).lower())
            entry["f"] = [[rel_path(v["href"]), int(v.get("size") or 0)] for v in vids[:24]]
        if folder_name != parsed["title"]:
            entry["n"] = folder_name
        series_list.append(entry)

    return series_list


def crawl_collection_subdir(host: str, sub_href: str, group_label: str, base_prefix: str, cat_id: str) -> list[dict[str, Any]]:
    """Fetch a nested collection folder (e.g. MCU, 007, Satyajit Ray) using what=2."""
    items = h5ai_get(host, sub_href, what=2)
    return group_movies_from_items(items, sub_href, cat_id, group_label, base_prefix)


def sort_group_key(group_name: str) -> tuple[int, int, str]:
    """Sort years newest first, ranges nicely, and collections after years."""
    g = group_name.strip()
    m = re.match(r"^(\d{4})$", g)
    if m:
        return (0, -int(m.group(1)), g)
    m_before = re.match(r"^(\d{4})\s*&\s*Before$", g, re.I)
    if m_before:
        return (1, -int(m_before.group(1)), g)
    m_range = re.match(r"^(\d{4})-(\d{4})$", g)
    if m_range:
        return (1, -int(m_range.group(2)), g)
    return (2, 0, g.lower())


def crawl_category(cat: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    cid = cat["id"]
    host = cat["host"]
    path = cat["path"]
    mode = cat["mode"]
    movies: list[dict[str, Any]] = []
    group_counts: dict[str, int] = {}
    # Circuit breaker: a few transient folder failures are tolerated
    # (the server also rejects a much smaller catalog), but repeated
    # consecutive failures mean the host is down. Abort the whole crawl
    # quickly instead of retrying every remaining folder against it;
    # the previous catalog keeps serving.
    consecutive_errors = 0

    def note_error(label: str, exc: Exception) -> None:
        nonlocal consecutive_errors
        consecutive_errors += 1
        print(f"  WARN {label}: {exc}")
        if consecutive_errors >= 5:
            raise CrawlAbort(
                f"{cid}: {consecutive_errors} folders failed in a row; "
                "the DhakaFlix host looks unreachable, aborting this refresh."
            )

    print(f"\n[{cat['name']}] scanning {host}{path} ...")

    if mode == "years":
        top_items = h5ai_get(host, path, what=1)
        subfolders = [
            it["href"]
            for it in top_items
            if it["href"].startswith(path) and it["href"] != path and it["href"].endswith("/")
        ]
        for idx, sub_href in enumerate(subfolders, 1):
            raw_label = last_segment(sub_href)
            year_key = extract_year_from_folder(raw_label)
            group_label = year_key if year_key else raw_label
            try:
                items = h5ai_get(host, sub_href, what=2)
                consecutive_errors = 0
                found = group_movies_from_items(items, sub_href, cid, group_label, path)
                if found:
                    movies.extend(found)
                    group_counts[group_label] = group_counts.get(group_label, 0) + len(found)
                    print(f"  ({idx}/{len(subfolders)}) {group_label}: {len(found)} movies")
                else:
                    # Might be a collection with nested year/franchise folders — try 1 level deeper safely
                    inner_dirs = [
                        it["href"]
                        for it in items
                        if it["href"].startswith(sub_href)
                        and it["href"] != sub_href
                        and it["href"].endswith("/")
                        and it["href"].count("/") == sub_href.count("/") + 1
                    ]
                    sub_total = 0
                    for inner in inner_dirs[:40]:
                        inner_items = h5ai_get(host, inner, what=2)
                        inner_found = group_movies_from_items(inner_items, inner, cid, group_label, path)
                        movies.extend(inner_found)
                        sub_total += len(inner_found)
                    if sub_total:
                        group_counts[group_label] = group_counts.get(group_label, 0) + sub_total
                        print(f"  ({idx}/{len(subfolders)}) {group_label} (nested): {sub_total} movies")
                    else:
                        print(f"  ({idx}/{len(subfolders)}) {group_label}: 0 movies (skipped)")
            except CrawlAbort:
                raise
            except Exception as exc:
                note_error(group_label, exc)

    elif mode == "flat":
        items = h5ai_get(host, path, what=2)
        all_found = group_movies_from_items(items, path, cid, "All", path)
        # Re-assign group_label by release year so user can browse year-wise even for flat lists!
        for m in all_found:
            y = m.get("y") or "Other"
            m["g"] = y
            group_counts[y] = group_counts.get(y, 0) + 1
        movies.extend(all_found)
        print(f"  flat indexed: {len(all_found)} movies across {len(group_counts)} years")

    elif mode == "series-buckets":
        top_items = h5ai_get(host, path, what=1)
        buckets = [
            it["href"]
            for it in top_items
            if it["href"].startswith(path) and it["href"] != path and it["href"].endswith("/")
        ]
        for idx, b_href in enumerate(buckets, 1):
            b_label = last_segment(b_href)
            try:
                items = h5ai_get(host, b_href, what=2)
                consecutive_errors = 0
                found = group_series_from_items(items, b_href, path)
                movies.extend(found)
                for m in found:
                    group_counts[m["g"]] = group_counts.get(m["g"], 0) + 1
                print(f"  ({idx}/{len(buckets)}) {b_label}: {len(found)} series")
            except CrawlAbort:
                raise
            except Exception as exc:
                note_error(b_label, exc)

    elif mode == "series-flat":
        items = h5ai_get(host, path, what=2)
        found = group_series_from_items(items, path, path)
        movies.extend(found)
        for m in found:
            group_counts[m["g"]] = group_counts.get(m["g"], 0) + 1
        print(f"  series flat indexed: {len(found)} series across {len(group_counts)} years")

    elif mode == "subcats":
        top_items = h5ai_get(host, path, what=1)
        subfolders = [
            it["href"]
            for it in top_items
            if it["href"].startswith(path) and it["href"] != path and it["href"].endswith("/")
        ]
        for idx, sub_href in enumerate(subfolders, 1):
            lang_label = last_segment(sub_href)
            # Clean " Language" suffix for cleaner UI labels
            clean_lang = re.sub(r"\s+Language$", "", lang_label, flags=re.I).strip()
            try:
                items = h5ai_get(host, sub_href, what=2)
                consecutive_errors = 0
                found = group_movies_from_items(items, sub_href, cid, clean_lang, path)
                if found:
                    movies.extend(found)
                    group_counts[clean_lang] = group_counts.get(clean_lang, 0) + len(found)
                    print(f"  ({idx}/{len(subfolders)}) {clean_lang}: {len(found)} movies")
                else:
                    print(f"  ({idx}/{len(subfolders)}) {clean_lang}: 0 movies")
            except CrawlAbort:
                raise
            except Exception as exc:
                note_error(clean_lang, exc)

    # Sort groups nicely
    if mode == "subcats":
        ordered_groups = sorted(group_counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))
    else:
        ordered_groups = sorted(group_counts.items(), key=lambda kv: sort_group_key(kv[0]))

    # Compute year span for display
    numeric_years = [int(m["y"]) for m in movies if m.get("y") and re.match(r"^\d{4}$", m["y"])]
    year_span = f"{min(numeric_years)}–{max(numeric_years)}" if numeric_years else ""

    meta_cat = {
        "id": cid,
        "name": cat["name"],
        "shortName": cat["shortName"],
        "description": cat["description"],
        "host": host,
        "base": path,
        "mode": mode,
        "kind": cat.get("kind", "movie"),
        "accent": cat["accent"],
        "icon": cat["icon"],
        "count": len(movies),
        "yearSpan": year_span,
        "groups": [{"name": k, "count": v} for k, v in ordered_groups],
    }
    return meta_cat, movies


def main() -> None:
    start = time.time()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    meta_cats: list[dict[str, Any]] = []
    all_recent: list[dict[str, Any]] = []
    search_entries: list[list[Any]] = []
    total_movies = 0

    for cat in CATEGORIES:
        meta_cat, movies = crawl_category(cat)
        meta_cats.append(meta_cat)
        total_movies += len(movies)

        # Save per-category compact JSON
        cat_file = OUTPUT_DIR / f"{cat['id']}.json"
        payload = {
            "id": cat["id"],
            "kind": cat.get("kind", "movie"),
            "host": cat["host"],
            "base": cat["path"],
            "movies": movies,
        }
        cat_file.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

        # Collect search entries: [title, year, catId, group, movieIndexInCat, tagsJoined]
        for idx, m in enumerate(movies):
            tags_str = " ".join(m.get("q", []))
            search_entries.append([m["t"], m.get("y", ""), cat["id"], m["g"], idx, tags_str])

        # Collect recent candidates (movies only for the movie recent strip, or both — let's include series too!)
        for idx, m in enumerate(movies):
            if m.get("ts", 0) > 0:
                all_recent.append({
                    "catId": cat["id"],
                    "catName": cat["shortName"],
                    "host": cat["host"],
                    "base": cat["path"],
                    "idx": idx,
                    **m,
                })

    # Pick top 40 most recently updated movies (deduplicated by title+year)
    all_recent.sort(key=lambda x: -x["ts"])
    seen_recent: set[str] = set()
    recent_trimmed: list[dict[str, Any]] = []
    for item in all_recent:
        key = f"{item['t'].lower()}|{item.get('y', '')}"
        if key in seen_recent:
            continue
        seen_recent.add(key)
        recent_trimmed.append({
            "catId": item["catId"],
            "catName": item["catName"],
            "host": item["host"],
            "base": item["base"],
            "t": item["t"],
            "y": item.get("y", ""),
            "g": item["g"],
            "d": item["d"],
            "p": item.get("p", ""),
            "q": item.get("q", []),
            "f": item.get("f", []),
            "s": item.get("s", []),
            "k": item.get("k", ""),
            "ts": item["ts"],
            "n": item.get("n", ""),
        })
        if len(recent_trimmed) >= 40:
            break

    meta = {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "serverRoot": "http://172.16.50.4/",
        "totalMovies": total_movies,
        "categories": meta_cats,
        "recent": recent_trimmed,
    }
    (OUTPUT_DIR / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    (OUTPUT_DIR / "search.json").write_text(
        json.dumps(search_entries, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    elapsed = time.time() - start
    total_bytes = sum(p.stat().st_size for p in OUTPUT_DIR.glob("*.json"))
    print(f"\nDONE! Indexed {total_movies:,} movies across {len(meta_cats)} categories in {elapsed:.1f}s.")
    print(f"Total JSON size: {total_bytes / (1024*1024):.2f} MB in {OUTPUT_DIR}")


if __name__ == "__main__":
    main()
