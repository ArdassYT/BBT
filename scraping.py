#!/usr/bin/env python3
"""
komikoloji_dl.py - find and download the clips listed on komikoloji.com

How it works
  1. Asks how many videos you want (or pass --limit N / --limit all).
  2. Looks for a sitemap, then crawls the home page, the category pages
     (/kaynak, /duygu, /aksiyon) and every /video/<slug> page it finds.
  3. The moment a video page is found, its direct .mp4 is queued for download,
     so files start landing in the output folder while the crawl is still running.
  4. Writes manifest.json / manifest.csv when finished.

Usage
  pip install requests beautifulsoup4
  python komikoloji_dl.py                # asks for the limit, then downloads
  python komikoloji_dl.py --limit 20     # no question, stop after 20 videos
  python komikoloji_dl.py --limit all    # everything
  python komikoloji_dl.py --limit 50 --list-only   # only list, download nothing

The limit is the total number of videos for the run. Files already on disk count
toward it and are skipped, so re-running with a bigger number just adds more.
The script honours robots.txt (including Crawl-delay) and rate-limits itself.
Videos belong to their original owners; keep downloads for personal use.
"""
from __future__ import annotations

import argparse
import csv
import html
import json
import re
import sys
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import unquote, urljoin, urlparse
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE_URL = "https://komikoloji.com"
USER_AGENT = "komikoloji-dl/1.0 (personal archive script)"
VIDEO_PATH = re.compile(r"^/video/[^/]+/?$")
LISTING_PATH = re.compile(r"^/(kaynak|duygu|aksiyon)/[^/]+/?$")
MP4_RE = re.compile(r"https?://[^\"'\s<>\\]+?\.mp4", re.I)


_print_lock = threading.Lock()


def log(msg: str) -> None:
    with _print_lock:
        print(msg, flush=True)


# --------------------------------------------------------------------------- HTTP
class Client:
    """requests.Session with retries and a global minimum delay between requests."""

    def __init__(self, delay: float):
        self.delay = delay
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "tr,en;q=0.8"})
        retry = Retry(
            total=4,
            backoff_factor=1.5,
            status_forcelist=(429, 500, 502, 503, 504),
            allowed_methods=("GET", "HEAD"),
            respect_retry_after_header=True,
        )
        adapter = HTTPAdapter(max_retries=retry, pool_maxsize=16)
        self.session.mount("https://", adapter)
        self.session.mount("http://", adapter)
        self._lock = threading.Lock()
        self._last = 0.0

    def _wait(self) -> None:
        with self._lock:
            gap = self._last + self.delay - time.monotonic()
            if gap > 0:
                time.sleep(gap)
            self._last = time.monotonic()

    def get(self, url: str, **kwargs) -> requests.Response:
        self._wait()
        kwargs.setdefault("timeout", 30)
        return self.session.get(url, **kwargs)


def load_robots(client: Client, base: str) -> RobotFileParser:
    rp = RobotFileParser()
    try:
        r = client.get(base + "/robots.txt")
        rp.parse(r.text.splitlines() if r.status_code == 200 else [])
    except requests.RequestException:
        rp.parse([])
    return rp


# ------------------------------------------------------------------------ parsing
def parse_video_page(soup: BeautifulSoup, page_url: str) -> dict | None:
    def meta(*names: str) -> str | None:
        for n in names:
            tag = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n})
            if tag and tag.get("content"):
                return tag["content"].strip()
        return None

    video_url = meta("og:video:secure_url", "og:video:url", "og:video")

    if not video_url:  # <video>/<source>/<a href=...mp4>
        tag = soup.select_one("video[src], video source[src]")
        if tag:
            video_url = tag["src"]
        else:
            link = soup.find("a", href=re.compile(r"\.mp4(\?|$)", re.I))
            video_url = link["href"] if link else None

    if not video_url:  # JSON-LD VideoObject
        for script in soup.find_all("script", type="application/ld+json"):
            try:
                data = json.loads(script.string or "")
            except ValueError:
                continue
            for item in data if isinstance(data, list) else [data]:
                if isinstance(item, dict) and item.get("contentUrl"):
                    video_url = item["contentUrl"]
                    break

    if not video_url:  # last resort: any .mp4 URL in the HTML
        m = MP4_RE.search(str(soup))
        video_url = m.group(0) if m else None

    if not video_url:
        return None

    h1 = soup.find("h1")
    title = meta("og:title") or (h1.get_text(strip=True) if h1 else None) or page_url.rsplit("/", 1)[-1]
    return {
        "title": title,
        "description": meta("og:description", "description") or "",
        "page_url": page_url,
        "video_url": urljoin(page_url, html.unescape(video_url)),
    }


# ------------------------------------------------------------------------ crawler
class Crawler:
    def __init__(self, base_url: str, client: Client, robots: RobotFileParser):
        self.base = base_url.rstrip("/")
        self.host = urlparse(self.base).netloc.lower().removeprefix("www.")
        self.client = client
        self.robots = robots

    def normalize(self, href: str, page_url: str) -> str | None:
        """Return a canonical URL for video / category pages on this site, else None."""
        p = urlparse(urljoin(page_url, href))
        if p.scheme not in ("http", "https"):
            return None
        if p.netloc.lower().removeprefix("www.") != self.host:
            return None
        if VIDEO_PATH.match(p.path):
            return f"{self.base}{p.path.rstrip('/')}"
        if LISTING_PATH.match(p.path):
            return f"{self.base}{p.path}" + (f"?{p.query}" if p.query else "")
        return None

    def sitemap_video_urls(self) -> list[str]:
        stack = list(dict.fromkeys(list(self.robots.site_maps() or []) + [self.base + "/sitemap.xml"]))
        seen: set[str] = set()
        found: list[str] = []
        while stack:
            sm = stack.pop()
            if sm in seen:
                continue
            seen.add(sm)
            try:
                r = self.client.get(sm)
            except requests.RequestException:
                continue
            if r.status_code != 200:
                continue
            for loc in re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", r.text):
                loc = html.unescape(loc)
                if urlparse(loc).path.endswith(".xml"):
                    stack.append(loc)
                else:
                    url = self.normalize(loc, self.base)
                    if url and VIDEO_PATH.match(urlparse(url).path):
                        found.append(url)
        return found

    def crawl(self, limit: int | None, max_pages: int | None, on_video=None) -> list[dict]:
        queue: deque[str] = deque()
        seen: set[str] = set()

        def push(url: str) -> None:
            if url not in seen:
                seen.add(url)
                queue.append(url)

        sitemap_urls = self.sitemap_video_urls()
        log(f"Sitemap: {len(sitemap_urls)} video pages" if sitemap_urls else "Sitemap: none found, crawling links")
        for u in sitemap_urls:
            push(u)
        push(self.base + "/")

        videos: dict[str, dict] = {}
        fetched = 0
        while queue:
            if limit and len(videos) >= limit:
                break
            if max_pages and fetched >= max_pages:
                break
            url = queue.popleft()
            if not self.robots.can_fetch(USER_AGENT, url):
                continue
            try:
                r = self.client.get(url)
            except requests.RequestException as exc:
                log(f"  ! {url}: {exc}")
                continue
            fetched += 1
            if r.status_code != 200:
                log(f"  ! {url}: HTTP {r.status_code}")
                continue

            soup = BeautifulSoup(r.text, "html.parser")
            if VIDEO_PATH.match(urlparse(url).path):
                rec = parse_video_page(soup, url)
                if rec:
                    videos[url] = rec
                    if on_video:
                        on_video(rec)  # e.g. start downloading right away
                else:
                    log(f"  ? no video file found on {url}")
            for a in soup.find_all("a", href=True):
                nxt = self.normalize(a["href"], url)
                if nxt:
                    push(nxt)

        log(f"Crawl finished: {len(videos)} videos from {fetched} pages")
        recs = list(videos.values())
        return recs[:limit] if limit else recs


# ---------------------------------------------------------------------- download
def safe_filename(video_url: str) -> str:
    name = unquote(Path(urlparse(video_url).path).name) or "video.mp4"
    name = re.sub(r"[^\w.\-]+", "_", name).strip("._") or "video.mp4"
    return name if name.lower().endswith(".mp4") else name + ".mp4"


def download_one(client: Client, robots: RobotFileParser, rec: dict, out_dir: Path) -> str:
    url = rec["video_url"]
    dest = out_dir / safe_filename(url)
    rec["file"] = dest.name
    if dest.exists() and dest.stat().st_size > 0:
        return "skipped"
    if not robots.can_fetch(USER_AGENT, url):
        return "blocked by robots.txt"

    part = dest.with_name(dest.name + ".part")
    last_err = None
    for attempt in range(3):
        try:
            with client.get(url, stream=True, headers={"Referer": rec["page_url"]}) as r:
                r.raise_for_status()
                expected = int(r.headers.get("Content-Length") or 0)
                compressed = bool(r.headers.get("Content-Encoding"))
                with open(part, "wb") as f:
                    for chunk in r.iter_content(1 << 16):
                        f.write(chunk)
            if expected and not compressed and part.stat().st_size != expected:
                raise IOError(f"truncated download ({part.stat().st_size}/{expected} bytes)")
            part.replace(dest)
            return "ok"
        except (requests.RequestException, IOError) as exc:
            last_err = exc
            time.sleep(2 * (attempt + 1))
    part.unlink(missing_ok=True)
    return f"failed: {last_err}"


def write_manifest(records: list[dict], out_dir: Path) -> None:
    (out_dir / "manifest.json").write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    with open(out_dir / "manifest.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=["title", "description", "page_url", "video_url", "file"])
        w.writeheader()
        for rec in records:
            w.writerow({k: rec.get(k, "") for k in w.fieldnames})


# -------------------------------------------------------------------------- main
def parse_limit(value: str) -> int:
    """'all' -> 0 (no limit), positive integer -> that number."""
    v = value.strip().lower()
    if v in ("all", "0"):
        return 0
    if v.isdigit() and int(v) > 0:
        return int(v)
    raise argparse.ArgumentTypeError("enter a positive number, or 'all'")


def ask_limit() -> int:
    while True:
        try:
            return parse_limit(input("How many videos should I download? (a number, or 'all'): "))
        except argparse.ArgumentTypeError as exc:
            print(f"  {exc}")


def main() -> int:
    ap = argparse.ArgumentParser(description="Download the clips from komikoloji.com")
    ap.add_argument("--limit", type=parse_limit, help="number of videos for this run, or 'all' (asked if omitted)")
    ap.add_argument("-o", "--out", default="komikoloji_videos", help="output folder (default: %(default)s)")
    ap.add_argument("--list-only", action="store_true", help="build the manifest but download nothing")
    ap.add_argument("--max-pages", type=int, help="stop after fetching this many pages")
    ap.add_argument("--workers", type=int, default=3, help="parallel downloads (default: %(default)s)")
    ap.add_argument("--delay", type=float, default=0.6, help="min seconds between requests (default: %(default)s)")
    ap.add_argument("--base-url", default=BASE_URL, help=argparse.SUPPRESS)  # for testing
    args = ap.parse_args()

    limit = args.limit
    if limit is None:
        limit = ask_limit() if sys.stdin.isatty() else 0
    limit = limit or None  # None = no limit

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    base = args.base_url.rstrip("/")

    crawl_client = Client(args.delay)  # page requests
    dl_client = Client(args.delay)     # video requests (separate pacing so the crawl isn't blocked)
    robots = load_robots(crawl_client, base)
    crawl_delay = robots.crawl_delay(USER_AGENT)
    if crawl_delay:
        crawl_client.delay = dl_client.delay = max(args.delay, float(crawl_delay))
        log(f"robots.txt Crawl-delay: using {crawl_client.delay}s between requests")

    records: list[dict] = []
    stats: dict[str, int] = {}
    lock = threading.Lock()
    total = f"/{limit}" if limit else ""
    pool = ThreadPoolExecutor(max_workers=max(1, args.workers))

    def report(fut, rec: dict) -> None:
        try:
            status = fut.result()
        except Exception as exc:  # noqa: BLE001
            status = f"failed: {exc}"
        with lock:
            key = status.split(":")[0]
            stats[key] = stats.get(key, 0) + 1
            n = sum(stats.values())
        log(f"[{n}{total}] {status:<8} {rec.get('file') or rec['title']}")

    def on_video(rec: dict) -> None:
        records.append(rec)
        if args.list_only:
            log(f"[{len(records)}{total}] found    {rec['title']}")
        else:  # start downloading right now, while the crawl continues
            pool.submit(download_one, dl_client, robots, rec, out_dir).add_done_callback(
                lambda f, r=rec: report(f, r)
            )

    log(f"Limit: {limit or 'all'} videos. Output folder: {out_dir}/")
    try:
        Crawler(base, crawl_client, robots).crawl(limit, args.max_pages, on_video)
        pool.shutdown(wait=True)  # let the last downloads finish
    except KeyboardInterrupt:
        pool.shutdown(wait=False, cancel_futures=True)
        log("Interrupted - re-run to resume (finished files are skipped).")
    finally:
        if records:
            write_manifest(records, out_dir)

    if not records:
        log("No videos found.")
        return 1
    summary = ", ".join(f"{v} {k}" for k, v in sorted(stats.items())) or f"{len(records)} found"
    log(f"Done: {summary}. Manifest: {out_dir / 'manifest.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
