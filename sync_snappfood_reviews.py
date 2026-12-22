#!/usr/bin/env python3
"""
Tord Fit — Local Server & Snappfood Reviews Sync Tool
Features:
  1. One-time reviews sync:  python sync_snappfood_reviews.py
  2. Full local server with persistent Admin Panel API + live Snappfood reviews sync + image upload:
       python sync_snappfood_reviews.py --serve

Never overwrites base menu prices or re-adds Snappfood discounts during review sync.
"""

from __future__ import annotations

import base64
import datetime as dt
import functools
import hashlib
import hmac
import http.server
import json
import os
import re
import secrets
import sys
import urllib.request

VENDOR_CODE = "xd8vrw"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
MENU_JSON = os.path.join(DATA_DIR, "menu-data.json")
MENU_JS = os.path.join(DATA_DIR, "menu-data.js")
AUTH_FILE = os.path.join(DATA_DIR, "admin-auth.json")
UPLOAD_DIR = os.path.join(BASE_DIR, "assets", "images", "uploads")
QUERY = "client=WEBSITE&optionalClient=WEBSITE&deviceType=WEBSITE&appVersion=8.1.1"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json",
}

ACTIVE_TOKENS: set[str] = set()


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def ensure_auth_file() -> dict:
    os.makedirs(DATA_DIR, exist_ok=True)
    if not os.path.exists(AUTH_FILE):
        default_auth = {
            "username": "admin",
            "passwordHash": sha256_hex("tordfit123"),
        }
        with open(AUTH_FILE, "w", encoding="utf-8") as f:
            json.dump(default_auth, f, ensure_ascii=False, indent=2)
        return default_auth
    with open(AUTH_FILE, encoding="utf-8") as f:
        return json.load(f)


def write_dataset(dataset: dict) -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(MENU_JSON, "w", encoding="utf-8") as f:
        json.dump(dataset, f, ensure_ascii=False, indent=2)
    with open(MENU_JS, "w", encoding="utf-8") as f:
        f.write("// Tord Fit digital menu dataset (base prices, no Snappfood discounts)\n")
        f.write("window.TORDFIT_DATA = ")
        json.dump(dataset, f, ensure_ascii=False, indent=2)
        f.write(";\n")


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_snappfood_reviews() -> tuple[dict, list[dict]]:
    review_url = f"https://apigw.snappfood.ir/menu-read-model/vendor-review/{VENDOR_CODE}?{QUERY}"
    review_data = fetch_json(review_url).get("data", {})
    rating = {
        "scoreOutOf10": round(float(review_data.get("rate") or 0), 2),
        "scoreOutOf5": round(float(review_data.get("rate") or 0) / 2.0, 2),
        "rateCount": int(review_data.get("rateCount") or 0),
        "reviewCount": int(review_data.get("reviewCount") or 0),
        "diversity": review_data.get("rateDiversity") or {},
    }

    raw_comments: list[dict] = []
    for page in range(0, 50):
        c_url = (
            f"https://snappfood.ir/mobile/v1/restaurant/vendor-comment"
            f"?vendorCode={VENDOR_CODE}&page={page}&{QUERY}"
        )
        batch = fetch_json(c_url).get("data", {}).get("comments", [])
        if not batch:
            break
        raw_comments.extend(batch)

    comments: list[dict] = []
    for c in raw_comments:
        replies = []
        for rp in c.get("replies") or []:
            text = (rp.get("commentText") or rp.get("text") or rp.get("replyText") or "").strip()
            if text:
                replies.append(
                    {
                        "sender": "مدیریت سوخاری تردفیت",
                        "text": text,
                        "date": (rp.get("timestamp") or rp.get("date") or "").strip(),
                    }
                )
        comments.append(
            {
                "id": c.get("commentId"),
                "date": c.get("date") or "",
                "createdDate": c.get("createdDate") or "",
                "sender": c.get("sender") or "کاربر اسنپ‌فود",
                "commentText": (c.get("commentText") or "").strip(),
                "deliveryComment": (c.get("deliveryComment") or "").strip(),
                "rate": int(c.get("rate") or c.get("rating") or 0),
                "feeling": c.get("feeling") or "",
                "expeditionType": c.get("expeditionType") or "",
                "foods": [fd.get("title", "").strip() for fd in (c.get("foods") or []) if fd.get("title")],
                "replies": replies,
            }
        )
    return rating, comments


def sync_reviews_to_files() -> dict:
    with open(MENU_JSON, encoding="utf-8") as f:
        dataset = json.load(f)
    rating, comments = fetch_snappfood_reviews()
    synced_at = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    dataset["vendor"]["rating"] = rating
    dataset["comments"] = comments
    dataset.setdefault("source", {})["lastReviewsSyncedAt"] = synced_at
    write_dataset(dataset)
    return {
        "ok": True,
        "syncedAt": synced_at,
        "rating": rating,
        "comments": comments,
        "commentCount": len(comments),
    }


class TordFitHandler(http.server.SimpleHTTPRequestHandler):
    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(body.decode("utf-8"))

    def _is_authed(self) -> bool:
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return False
        token = auth[7:].strip()
        return token in ACTIVE_TOKENS

    def do_GET(self) -> None:
        if self.path.startswith("/api/health"):
            return self._send_json(200, {"ok": True, "mode": "server"})
        super().do_GET()

    def do_POST(self) -> None:
        path = self.path.split("?")[0]

        if path == "/api/login":
            try:
                body = self._read_json()
                auth = ensure_auth_file()
                u_ok = hmac.compare_digest(str(body.get("username", "")), str(auth.get("username", "")))
                pw_raw = body.get("passwordHash") or sha256_hex(str(body.get("password", "")))
                p_ok = hmac.compare_digest(str(pw_raw), str(auth.get("passwordHash", "")))
                if not (u_ok and p_ok):
                    return self._send_json(401, {"ok": False, "error": "نام کاربری یا رمز عبور اشتباه است."})
                token = secrets.token_hex(24)
                ACTIVE_TOKENS.add(token)
                return self._send_json(200, {"ok": True, "token": token, "username": auth["username"]})
            except Exception as exc:
                return self._send_json(400, {"ok": False, "error": str(exc)})

        if path == "/api/sync-reviews":
            try:
                return self._send_json(200, sync_reviews_to_files())
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        if path == "/api/save-menu":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json()
                dataset = body.get("dataset")
                if not isinstance(dataset, dict) or "products" not in dataset or "categories" not in dataset:
                    return self._send_json(400, {"ok": False, "error": "ساختار دیتا نامعتبر است."})
                write_dataset(dataset)
                return self._send_json(200, {"ok": True, "savedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M")})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        if path == "/api/upload-image":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json()
                data_url = str(body.get("dataUrl", ""))
                m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", data_url, re.S)
                if not m:
                    return self._send_json(400, {"ok": False, "error": "فرمت تصویر پشتیبانی نمی‌شود."})
                ext = "jpg" if m.group(1) in ("jpeg", "jpg") else m.group(1)
                raw = base64.b64decode(m.group(2))
                os.makedirs(UPLOAD_DIR, exist_ok=True)
                fname = f"item-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}.{ext}"
                with open(os.path.join(UPLOAD_DIR, fname), "wb") as f:
                    f.write(raw)
                return self._send_json(200, {"ok": True, "path": f"assets/images/uploads/{fname}"})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        if path == "/api/change-credentials":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json()
                username = str(body.get("username", "")).strip()
                pw_hash = str(body.get("passwordHash", "")).strip()
                if len(username) < 3 or len(pw_hash) != 64:
                    return self._send_json(400, {"ok": False, "error": "اطلاعات کاربری نامعتبر است."})
                with open(AUTH_FILE, "w", encoding="utf-8") as f:
                    json.dump({"username": username, "passwordHash": pw_hash}, f, ensure_ascii=False, indent=2)
                return self._send_json(200, {"ok": True, "username": username})
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        return self._send_json(404, {"ok": False, "error": "Not found"})


def main() -> None:
    if "--serve" in sys.argv:
        ensure_auth_file()
        port = 8080
        handler = functools.partial(TordFitHandler, directory=BASE_DIR)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
        print(f"Tord Fit running at http://127.0.0.1:{port} (Admin: /admin.html | API enabled)")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
        return

    res = sync_reviews_to_files()
    print(
        f"Synced {res['commentCount']} reviews | "
        f"Rating: {res['rating']['scoreOutOf10']}/10 ({res['rating']['rateCount']} ratings) | "
        f"At: {res['syncedAt']}"
    )


if __name__ == "__main__":
    main()
