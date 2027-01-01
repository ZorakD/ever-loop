#!/usr/bin/env python3
"""Lightweight commercial-safe photo finder for B-roll and archival reference.

Searches Wikimedia Commons first and Openverse second, returning ONLY images
with commercial-safe licenses (CC0, Public Domain, CC-BY, CC-BY-SA — strictly
excluding NC and ND licenses) together with ready-to-paste attribution lines
for Premiere Pro / YouTube descriptions.

Standard library only (zero heavy ML dependencies).

Usage:
  python3 free_pictures.py find "Steve Jobs Macworld 1999" --limit 6
  python3 free_pictures.py get "commons:12345" --out broll/steve-jobs.jpg --credits CREDITOS-IMAGENES.md
"""

import argparse
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
OPENVERSE_API = "https://api.openverse.org/v1/images/"
USER_AGENT = "EverLoopStudioArchive/1.0 (https://github.com/ZorakD/ever-loop)"
ALLOWED_LICENSE = re.compile(r"^(cc0|pd|public domain|no restrictions|cc[ -]?by(-sa)?([ -]\d(\.\d)?)?)$", re.I)
FORBIDDEN_MODS = re.compile(r"\b(nc|nd|noncommercial|noderivs)\b", re.I)


def clean_text(raw: object) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", " ", str(raw or "")))
    return " ".join(text.split())


def is_commercial_safe(license_name: str) -> bool:
    norm = clean_text(license_name)
    if not norm or FORBIDDEN_MODS.search(norm):
        return False
    return bool(ALLOWED_LICENSE.match(norm)) or norm.lower().startswith(("cc by", "cc-by", "cc0", "public domain", "pdm"))


def fetch_json(url: str, params: dict) -> dict:
    full = f"{url}?{urllib.parse.urlencode(params)}"
    for wait in (2, 5, None):
        try:
            req = urllib.request.Request(full, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as err:
            if err.code not in (429, 500, 502, 503, 504) or wait is None:
                raise RuntimeError(f"HTTP {err.code} from {url}") from err
        except (OSError, ValueError) as err:
            if wait is None:
                raise RuntimeError(str(err)) from err
        time.sleep(wait)
    raise RuntimeError("Unreachable archive endpoint")


def search_commons(query: str, limit: int) -> list[dict]:
    data = fetch_json(
        COMMONS_API,
        {
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrsearch": f"filetype:bitmap {query}",
            "gsrlimit": str(min(max(limit * 3, 10), 40)),
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": "1920",
        },
    )
    pages = (data.get("query") or {}).get("pages") or {}
    results = []
    for page_id, page in pages.items():
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        meta = info.get("extmetadata") or {}
        lic = clean_text((meta.get("LicenseShortName") or {}).get("value", ""))
        if not is_commercial_safe(lic):
            continue
        mime = info.get("mime", "")
        if mime not in ("image/jpeg", "image/png", "image/webp"):
            continue
        author = clean_text((meta.get("Artist") or {}).get("value", "")) or "Wikimedia Commons contributor"
        title = clean_text((meta.get("ObjectName") or {}).get("value", "")) or clean_text(page.get("title", "").replace("File:", ""))
        results.append(
            {
                "id": f"commons:{page_id}",
                "title": title,
                "author": author,
                "license": lic,
                "width": info.get("width", 0),
                "height": info.get("height", 0),
                "image_url": info.get("thumburl") or info.get("url"),
                "page_url": info.get("descriptionurl") or f"https://commons.wikimedia.org/?curid={page_id}",
                "credit": f'"{title}" — {author} ({lic}), vía Wikimedia Commons: {info.get("descriptionurl") or ""}'.strip(),
            }
        )
        if len(results) >= limit:
            break
    return results


def search_openverse(query: str, limit: int) -> list[dict]:
    data = fetch_json(
        OPENVERSE_API,
        {
            "q": query,
            "license": "cc0,pdm,by,by-sa",
            "license_type": "commercial",
            "page_size": str(min(max(limit * 2, 6), 20)),
        },
    )
    results = []
    for item in data.get("results") or []:
        lic_code = f'{item.get("license", "")} {item.get("license_version", "")}'.strip().upper()
        lic_label = f"CC {lic_code}" if lic_code and not lic_code.startswith(("CC", "PD")) else lic_code
        if not is_commercial_safe(lic_label):
            continue
        title = clean_text(item.get("title")) or "Openverse image"
        author = clean_text(item.get("creator")) or "Unknown author"
        page_url = item.get("foreign_landing_url") or item.get("url") or ""
        results.append(
            {
                "id": f'openverse:{item.get("id")}',
                "title": title,
                "author": author,
                "license": lic_label,
                "width": item.get("width") or 0,
                "height": item.get("height") or 0,
                "image_url": item.get("url") or "",
                "page_url": page_url,
                "credit": f'"{title}" — {author} ({lic_label}): {page_url}'.strip(),
            }
        )
        if len(results) >= limit:
            break
    return results


def find_images(query: str, limit: int = 6) -> list[dict]:
    found = []
    try:
        found.extend(search_commons(query, limit))
    except Exception:
        pass
    if len(found) < limit:
        try:
            found.extend(search_openverse(query, limit - len(found)))
        except Exception:
            pass
    return found[:limit]


def get_by_id(ref: str) -> dict:
    if ref.startswith("commons:"):
        page_id = ref.split(":", 1)[1].strip()
        data = fetch_json(
            COMMONS_API,
            {
                "action": "query",
                "format": "json",
                "pageids": page_id,
                "prop": "imageinfo",
                "iiprop": "url|size|mime|extmetadata",
                "iiurlwidth": "1920",
            },
        )
        page = ((data.get("query") or {}).get("pages") or {}).get(page_id) or {}
        infos = page.get("imageinfo") or []
        if not infos:
            raise RuntimeError(f"Commons file not found: {ref}")
        info = infos[0]
        meta = info.get("extmetadata") or {}
        lic = clean_text((meta.get("LicenseShortName") or {}).get("value", ""))
        if not is_commercial_safe(lic):
            raise RuntimeError(f"License is not commercial-safe: {lic}")
        title = clean_text((meta.get("ObjectName") or {}).get("value", "")) or clean_text(page.get("title", "").replace("File:", ""))
        author = clean_text((meta.get("Artist") or {}).get("value", "")) or "Wikimedia Commons contributor"
        page_url = info.get("descriptionurl") or f"https://commons.wikimedia.org/?curid={page_id}"
        return {
            "id": ref,
            "title": title,
            "author": author,
            "license": lic,
            "image_url": info.get("thumburl") or info.get("url"),
            "page_url": page_url,
            "credit": f'"{title}" — {author} ({lic}), vía Wikimedia Commons: {page_url}',
        }
    if ref.startswith("openverse:"):
        ov_id = ref.split(":", 1)[1].strip()
        item = fetch_json(f"{OPENVERSE_API}{urllib.parse.quote(ov_id)}/", {})
        lic_code = f'{item.get("license", "")} {item.get("license_version", "")}'.strip().upper()
        lic_label = f"CC {lic_code}" if lic_code and not lic_code.startswith(("CC", "PD")) else lic_code
        if not is_commercial_safe(lic_label):
            raise RuntimeError(f"License is not commercial-safe: {lic_label}")
        title = clean_text(item.get("title")) or "Openverse image"
        author = clean_text(item.get("creator")) or "Unknown author"
        page_url = item.get("foreign_landing_url") or item.get("url") or ""
        return {
            "id": ref,
            "title": title,
            "author": author,
            "license": lic_label,
            "image_url": item.get("url") or "",
            "page_url": page_url,
            "credit": f'"{title}" — {author} ({lic_label}): {page_url}',
        }
    raise RuntimeError("ID must start with 'commons:' or 'openverse:'")


def download_image(item: dict, out_path: str, credits_path: str | None) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    req = urllib.request.Request(item["image_url"], headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=40) as resp:
        raw = resp.read(50_000_001)
    if len(raw) > 50_000_000:
        raise RuntimeError("Image exceeds 50 MB safety limit")
    with open(out_path, "wb") as fh:
        fh.write(raw)
    if credits_path:
        os.makedirs(os.path.dirname(os.path.abspath(credits_path)), exist_ok=True)
        line = f"- `{os.path.basename(out_path)}`: {item['credit']}\n"
        existing = ""
        if os.path.exists(credits_path):
            with open(credits_path, "r", encoding="utf-8") as cf:
                existing = cf.read()
        if line not in existing:
            header = "# Créditos de imágenes libres de derechos (CC0 / CC-BY)\n\n" if not existing else ""
            with open(credits_path, "a", encoding="utf-8") as cf:
                cf.write(header + line)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Find commercial-safe archival photos for B-roll.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_find = sub.add_parser("find", help="Search Wikimedia Commons & Openverse for CC0/PD/CC-BY photos")
    p_find.add_argument("query", help="Search keywords")
    p_find.add_argument("--limit", type=int, default=6, help="Max results (default: 6)")
    p_find.add_argument("--json", action="store_true", help="Print JSON output")

    p_get = sub.add_parser("get", help="Download an image by ID and record its license attribution")
    p_get.add_argument("id", help="commons:<pageid> or openverse:<uuid>")
    p_get.add_argument("--out", required=True, help="Destination image path")
    p_get.add_argument("--credits", default=None, help="Optional Markdown file to append attribution")

    args = parser.parse_args(argv)
    if args.cmd == "find":
        items = find_images(args.query, max(1, min(args.limit, 15)))
        if args.json:
            print(json.dumps(items, ensure_ascii=False, indent=2))
        elif not items:
            print("No commercial-safe images found for that query.")
        else:
            for idx, it in enumerate(items, 1):
                print(f"[{idx}] {it['id']} | {it['title']} ({it['width']}x{it['height']}) [{it['license']}]")
                print(f"    Imagen: {it['image_url']}")
                print(f"    Fuente: {it['page_url']}")
                print(f"    Crédito: {it['credit']}")
        return 0

    if args.cmd == "get":
        item = get_by_id(args.id)
        download_image(item, args.out, args.credits)
        print(f"Saved {args.out} ({item['license']}) — {item['credit']}")
        return 0

    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1)
