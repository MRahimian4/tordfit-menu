#!/usr/bin/env python3
"""
Tord Fit — Hardened Local Server & Snappfood Reviews Sync Tool
Features:
  1. One-time reviews sync:  python sync_snappfood_reviews.py
  2. Set/reset admin password interactively:  python sync_snappfood_reviews.py --set-password
  3. Local-only hardened server with persistent Admin Panel API + live Snappfood reviews sync:
       python sync_snappfood_reviews.py --serve

Security controls:
  - No hardcoded default passwords (random strong password generated on first run)
  - Salted PBKDF2-HMAC-SHA256 (240,000 iterations) with constant-time verification
  - Loopback-only binding (127.0.0.1) + Host/Origin checks (CSRF & DNS rebinding protection)
  - Login brute-force lockout (5 attempts -> 5-minute lock per IP)
  - Expiring bearer tokens (2h TTL) + server-side logout + token rotation on password change
  - Authentication required on ALL mutating endpoints including /api/sync-reviews
  - Blocked HTTP serving of sensitive/internal files (admin-auth, .git, .agents, scripts, dotfiles)
  - Strict request size limits, image magic-byte validation, URL sanitization, atomic writes
  - Hardened HTTP security headers
"""

from __future__ import annotations

import base64
import datetime as dt
import functools
import getpass
import hashlib
import hmac
import http.server
import json
import os
import re
import secrets
import sys
import time
import urllib.parse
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

PBKDF2_ITERATIONS = 240_000
SESSION_TTL_SECONDS = 2 * 60 * 60
MAX_LOGIN_ATTEMPTS = 5
LOGIN_LOCKOUT_SECONDS = 5 * 60
MAX_JSON_BYTES = 5 * 1024 * 1024
MAX_IMAGE_BYTES = 8 * 1024 * 1024
ALLOWED_HOSTS = {"127.0.0.1", "localhost"}

ACTIVE_SESSIONS: dict[str, dict] = {}
FAILED_LOGINS: dict[str, dict] = {}

BLOCKED_PATH_PREFIXES = (
    "/.git",
    "/.github",
    "/.agents",
    "/data/admin-auth",
    "/sync_snappfood_reviews.py",
    "/readme.md",
    "/__pycache__",
)


def atomic_write_text(path: str, content: str, chmod_private: bool = False) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.{secrets.token_hex(4)}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(content)
    os.replace(tmp, path)
    if chmod_private:
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass


def hash_password(password: str, salt_hex: str | None = None, iterations: int = PBKDF2_ITERATIONS) -> dict:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return {
        "algo": "pbkdf2_sha256",
        "iterations": iterations,
        "salt": salt.hex(),
        "hash": dk.hex(),
    }


def verify_password(password: str, auth: dict) -> bool:
    if auth.get("algo") == "pbkdf2_sha256" and auth.get("salt") and auth.get("hash"):
        iterations = int(auth.get("iterations") or PBKDF2_ITERATIONS)
        calc = hash_password(password, auth["salt"], iterations)["hash"]
        return hmac.compare_digest(calc, str(auth["hash"]))
    # Legacy unsalted sha256 fallback (auto-upgraded on next successful login/change)
    if auth.get("passwordHash"):
        calc = hashlib.sha256(password.encode("utf-8")).hexdigest()
        return hmac.compare_digest(calc, str(auth["passwordHash"]))
    return False


def save_auth(username: str, password: str) -> dict:
    record = {"username": username.strip(), **hash_password(password)}
    atomic_write_text(AUTH_FILE, json.dumps(record, ensure_ascii=False, indent=2), chmod_private=True)
    return record


def ensure_auth_file() -> dict:
    os.makedirs(DATA_DIR, exist_ok=True)
    if not os.path.exists(AUTH_FILE):
        generated_pw = secrets.token_urlsafe(12)
        record = save_auth("admin", generated_pw)
        print("=" * 64)
        print("FIRST-TIME ADMIN SETUP (saved securely in data/admin-auth.json)")
        print("Username: admin")
        print(f"One-time Password: {generated_pw}")
        print("Please save this password and change it in Settings or via:")
        print("  python sync_snappfood_reviews.py --set-password")
        print("=" * 64)
        return record
    with open(AUTH_FILE, encoding="utf-8") as f:
        return json.load(f)


def cli_set_password() -> None:
    username = input("Admin username [admin]: ").strip() or "admin"
    if len(username) < 3:
        print("ERROR: Username must be at least 3 characters.")
        sys.exit(1)
    pw1 = getpass.getpass("New password (min 8 chars): ")
    if len(pw1) < 8:
        print("ERROR: Password must be at least 8 characters.")
        sys.exit(1)
    pw2 = getpass.getpass("Confirm new password: ")
    if pw1 != pw2:
        print("ERROR: Passwords do not match.")
        sys.exit(1)
    save_auth(username, pw1)
    ACTIVE_SESSIONS.clear()
    print(f"OK: Credentials updated for '{username}' using salted PBKDF2-HMAC-SHA256.")


def is_safe_url(value: str, allow_relative: bool = True) -> bool:
    if not value:
        return True
    v = value.strip()
    if allow_relative and (v.startswith("assets/") or v.startswith("./assets/")):
        return ".." not in v
    if v.startswith("data:image/"):
        return bool(re.match(r"^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$", v))
    parsed = urllib.parse.urlparse(v)
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


def sanitize_dataset(dataset: dict) -> None:
    source = dataset.get("source")
    if isinstance(source, dict):
        for key in ("qrUrl", "url"):
            val = str(source.get(key) or "").strip()
            if val and not is_safe_url(val, allow_relative=False):
                raise ValueError(f"آدرس {key} نامعتبر است.")
    vendor = dataset.get("vendor")
    if isinstance(vendor, dict):
        for key in ("logo", "logoDark", "logoHorizontal", "cover", "googleMapsUrl", "neshanUrl", "baladUrl", "instagram"):
            val = str(vendor.get(key) or "").strip()
            if val and not is_safe_url(val, allow_relative=True):
                raise ValueError(f"آدرس {key} نامعتبر است.")
    for prod in dataset.get("products") or []:
        if not isinstance(prod, dict):
            continue
        prod["images"] = [
            img for img in (prod.get("images") or []) if isinstance(img, str) and is_safe_url(img, allow_relative=True)
        ]


def write_dataset(dataset: dict) -> None:
    sanitize_dataset(dataset)
    os.makedirs(DATA_DIR, exist_ok=True)
    json_str = json.dumps(dataset, ensure_ascii=False, indent=2)
    atomic_write_text(MENU_JSON, json_str)
    js_str = "// Tord Fit digital menu dataset (base prices, no Snappfood discounts)\nwindow.TORDFIT_DATA = " + json_str + ";\n"
    atomic_write_text(MENU_JS, js_str)


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_snappfood_reviews(vendor_code: str = VENDOR_CODE) -> tuple[dict, list[dict]]:
    safe_code = re.sub(r"[^a-zA-Z0-9_-]", "", vendor_code or VENDOR_CODE) or VENDOR_CODE
    review_url = f"https://apigw.snappfood.ir/menu-read-model/vendor-review/{safe_code}?{QUERY}"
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
            f"?vendorCode={safe_code}&page={page}&{QUERY}"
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
    code = str(dataset.get("source", {}).get("vendorCode") or VENDOR_CODE)
    rating, comments = fetch_snappfood_reviews(code)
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


def detect_image_ext(raw: bytes) -> str | None:
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return "webp"
    return None


class TordFitHandler(http.server.SimpleHTTPRequestHandler):
    server_version = "TordFitLocal"
    sys_version = ""

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        super().end_headers()

    def _host_allowed(self) -> bool:
        host = (self.headers.get("Host") or "").split(":")[0].strip().lower()
        return host in ALLOWED_HOSTS

    def _origin_allowed(self) -> bool:
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True
        parsed = urllib.parse.urlparse(origin)
        return (parsed.hostname or "").lower() in ALLOWED_HOSTS

    def _is_blocked_path(self, raw_path: str) -> bool:
        clean = urllib.parse.unquote(raw_path.split("?")[0]).replace("\\", "/").lower()
        if "/.." in clean or clean.startswith("/."):
            return True
        return any(clean == p or clean.startswith(p + "/") or clean.startswith(p) for p in BLOCKED_PATH_PREFIXES)

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self, max_bytes: int = MAX_JSON_BYTES) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length < 0 or length > max_bytes:
            raise ValueError("حجم درخواست بیش از حد مجاز است.")
        body = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(body.decode("utf-8"))

    def _get_token(self) -> str:
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return ""
        return auth[7:].strip()

    def _is_authed(self) -> bool:
        token = self._get_token()
        if not token:
            return False
        sess = ACTIVE_SESSIONS.get(token)
        if not sess:
            return False
        if time.time() > sess["expiresAt"]:
            ACTIVE_SESSIONS.pop(token, None)
            return False
        return True

    def _client_ip(self) -> str:
        return self.client_address[0] if self.client_address else "unknown"

    def _is_locked_out(self, ip: str) -> int:
        rec = FAILED_LOGINS.get(ip)
        if not rec:
            return 0
        rem = int(rec.get("lockedUntil", 0) - time.time())
        if rem > 0:
            return rem
        if rec.get("lockedUntil", 0):
            FAILED_LOGINS.pop(ip, None)
        return 0

    def _record_login_failure(self, ip: str) -> None:
        rec = FAILED_LOGINS.setdefault(ip, {"count": 0, "lockedUntil": 0})
        rec["count"] += 1
        if rec["count"] >= MAX_LOGIN_ATTEMPTS:
            rec["lockedUntil"] = time.time() + LOGIN_LOCKOUT_SECONDS

    def do_HEAD(self) -> None:
        if not self._host_allowed() or self._is_blocked_path(self.path):
            self.send_response(403)
            self.end_headers()
            return
        super().do_HEAD()

    def do_GET(self) -> None:
        if not self._host_allowed():
            return self._send_json(403, {"ok": False, "error": "Forbidden host"})
        if self.path.startswith("/api/health"):
            return self._send_json(200, {"ok": True, "mode": "server"})
        if self.path.startswith("/api/session"):
            if not self._is_authed():
                return self._send_json(401, {"ok": False})
            sess = ACTIVE_SESSIONS[self._get_token()]
            return self._send_json(200, {"ok": True, "username": sess["username"]})
        if self._is_blocked_path(self.path):
            return self._send_json(403, {"ok": False, "error": "Access denied"})
        super().do_GET()

    def do_POST(self) -> None:
        if not self._host_allowed() or not self._origin_allowed():
            return self._send_json(403, {"ok": False, "error": "Forbidden origin"})
        path = self.path.split("?")[0]

        if path == "/api/login":
            ip = self._client_ip()
            wait_sec = self._is_locked_out(ip)
            if wait_sec > 0:
                return self._send_json(429, {"ok": False, "error": f"تلاش ناموفق زیاد؛ {wait_sec} ثانیه صبر کنید."})
            try:
                body = self._read_json(4096)
                auth = ensure_auth_file()
                username = str(body.get("username", "")).strip()
                password = str(body.get("password", ""))
                u_ok = hmac.compare_digest(username, str(auth.get("username", "")))
                p_ok = verify_password(password, auth)
                if not (u_ok and p_ok):
                    self._record_login_failure(ip)
                    return self._send_json(401, {"ok": False, "error": "نام کاربری یا رمز عبور اشتباه است."})
                FAILED_LOGINS.pop(ip, None)
                if auth.get("algo") != "pbkdf2_sha256":
                    save_auth(username, password)
                token = secrets.token_urlsafe(32)
                ACTIVE_SESSIONS[token] = {"username": auth["username"], "expiresAt": time.time() + SESSION_TTL_SECONDS}
                return self._send_json(200, {"ok": True, "token": token, "username": auth["username"]})
            except Exception as exc:
                return self._send_json(400, {"ok": False, "error": str(exc)})

        if path == "/api/logout":
            token = self._get_token()
            if token:
                ACTIVE_SESSIONS.pop(token, None)
            return self._send_json(200, {"ok": True})

        if path == "/api/sync-reviews":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                return self._send_json(200, sync_reviews_to_files())
            except Exception as exc:
                return self._send_json(500, {"ok": False, "error": str(exc)})

        if path == "/api/save-menu":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json(MAX_JSON_BYTES)
                dataset = body.get("dataset")
                if not isinstance(dataset, dict) or not isinstance(dataset.get("products"), list) or not isinstance(dataset.get("categories"), list):
                    return self._send_json(400, {"ok": False, "error": "ساختار دیتا نامعتبر است."})
                write_dataset(dataset)
                return self._send_json(200, {"ok": True, "savedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M")})
            except Exception as exc:
                return self._send_json(400, {"ok": False, "error": str(exc)})

        if path == "/api/upload-image":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json(MAX_IMAGE_BYTES)
                data_url = str(body.get("dataUrl", ""))
                m = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$", data_url)
                if not m:
                    return self._send_json(400, {"ok": False, "error": "فرمت تصویر پشتیبانی نمی‌شود."})
                raw = base64.b64decode(m.group(2), validate=True)
                ext = detect_image_ext(raw)
                if not ext:
                    return self._send_json(400, {"ok": False, "error": "محتوای فایل تصویر معتبر نیست."})
                os.makedirs(UPLOAD_DIR, exist_ok=True)
                fname = f"item-{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}.{ext}"
                out_path = os.path.join(UPLOAD_DIR, fname)
                with open(out_path, "wb") as f:
                    f.write(raw)
                return self._send_json(200, {"ok": True, "path": f"assets/images/uploads/{fname}"})
            except Exception as exc:
                return self._send_json(400, {"ok": False, "error": str(exc)})

        if path == "/api/change-credentials":
            if not self._is_authed():
                return self._send_json(401, {"ok": False, "error": "نیاز به ورود ادمین"})
            try:
                body = self._read_json(4096)
                auth = ensure_auth_file()
                current_pw = str(body.get("currentPassword", ""))
                username = str(body.get("username", "")).strip()
                new_pw = str(body.get("newPassword", ""))
                if not verify_password(current_pw, auth):
                    return self._send_json(403, {"ok": False, "error": "رمز عبور فعلی اشتباه است."})
                if len(username) < 3 or len(new_pw) < 8:
                    return self._send_json(400, {"ok": False, "error": "نام کاربری حداقل ۳ و رمز جدید حداقل ۸ کاراکتر باشد."})
                save_auth(username, new_pw)
                ACTIVE_SESSIONS.clear()
                new_token = secrets.token_urlsafe(32)
                ACTIVE_SESSIONS[new_token] = {"username": username, "expiresAt": time.time() + SESSION_TTL_SECONDS}
                return self._send_json(200, {"ok": True, "username": username, "token": new_token})
            except Exception as exc:
                return self._send_json(400, {"ok": False, "error": str(exc)})

        return self._send_json(404, {"ok": False, "error": "Not found"})


def push_reviews_to_live(rating: dict, comments: list[dict], synced_at: str) -> None:
    """
    Push ONLY rating, comments, and lastReviewsSyncedAt directly to the live
    Vercel + Supabase site using an authenticated Admin/Super Admin session
    (or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local).
    Never overwrites live prices, items, categories, or site/location info.
    """
    live_base = os.environ.get("TORDFIT_LIVE_URL", "https://tordfit-menu.vercel.app").rstrip("/")

    # Helper to load .env.local values without printing them
    env_file = os.path.join(BASE_DIR, ".env.local")
    file_env: dict[str, str] = {}
    if os.path.exists(env_file):
        with open(env_file, encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith("#") or "=" not in s:
                    continue
                k, v = s.split("=", 1)
                file_env[k.strip()] = v.strip()

    def env_get(name: str) -> str:
        val = (os.environ.get(name) or file_env.get(name) or "").strip()
        return "" if "PASTE_" in val else val

    def http_json(method: str, url: str, payload: dict | None = None, headers: dict | None = None) -> dict:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        req_headers = {"Content-Type": "application/json", "User-Agent": "TordFitReviewsSync/2.0"}
        if headers:
            req_headers.update(headers)
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}

    sb_url = env_get("SUPABASE_URL").rstrip("/")
    sb_key = env_get("SUPABASE_SERVICE_ROLE_KEY")

    # Mode A: Direct Supabase REST update (if service key is set in env/.env.local)
    if sb_url and sb_key:
        auth_headers = {"apikey": sb_key}
        if len(sb_key.split(".")) == 3:
            auth_headers["Authorization"] = f"Bearer {sb_key}"
        rows = http_json(
            "GET",
            f"{sb_url}/rest/v1/tordfit_menu?id=eq.main&select=dataset&limit=1",
            headers=auth_headers,
        )
        if not rows or not isinstance(rows, list) or not rows[0].get("dataset"):
            raise RuntimeError("Live menu row 'main' not found in Supabase.")
        live_dataset = rows[0]["dataset"]
        live_dataset.setdefault("vendor", {})["rating"] = rating
        live_dataset["comments"] = comments
        live_dataset.setdefault("source", {})["lastReviewsSyncedAt"] = synced_at
        http_json(
            "POST",
            f"{sb_url}/rest/v1/tordfit_menu?on_conflict=id",
            payload={
                "id": "main",
                "dataset": live_dataset,
                "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
            },
            headers={**auth_headers, "Prefer": "resolution=merge-duplicates,return=minimal"},
        )
        print(f"PUSHED_LIVE (Supabase): {len(comments)} reviews | {rating['scoreOutOf10']}/10 | {synced_at}")
        return

    # Mode B: Authenticated Vercel API login (no service key needed locally)
    username = env_get("TORDFIT_ADMIN_USER") or (input("Admin/SuperAdmin username [admin]: ").strip() or "admin")
    password = env_get("TORDFIT_ADMIN_PASS") or getpass.getpass(f"Password for '{username}': ")
    login_res = http_json("POST", f"{live_base}/api/admin/login", {"username": username, "password": password})
    token = login_res.get("token", "")
    if not token:
        raise RuntimeError(login_res.get("error") or "Login to live site failed.")

    auth_h = {"Authorization": f"Bearer {token}"}
    me_res = http_json("GET", f"{live_base}/api/admin/me", headers=auth_h)
    live_dataset = me_res.get("dataset")
    if not isinstance(live_dataset, dict):
        raise RuntimeError("Could not read live dataset from /api/admin/me.")

    live_dataset.setdefault("vendor", {})["rating"] = rating
    live_dataset["comments"] = comments
    live_dataset.setdefault("source", {})["lastReviewsSyncedAt"] = synced_at
    save_res = http_json("POST", f"{live_base}/api/admin/save-menu", {"dataset": live_dataset}, headers=auth_h)
    if not save_res.get("ok"):
        raise RuntimeError(save_res.get("error") or "Failed saving reviews to live site.")
    try:
        http_json("POST", f"{live_base}/api/admin/logout", {}, headers=auth_h)
    except Exception:
        pass
    print(f"PUSHED_LIVE (Vercel API): {len(comments)} reviews | {rating['scoreOutOf10']}/10 | {synced_at}")


def main() -> None:
    if "--set-password" in sys.argv:
        cli_set_password()
        return

    if "--serve" in sys.argv:
        ensure_auth_file()
        port = 8080
        handler = functools.partial(TordFitHandler, directory=BASE_DIR)
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
        print(f"Tord Fit running at http://127.0.0.1:{port} (Admin: /admin.html | Hardened loopback API)")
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
    if "--push-live" in sys.argv:
        push_reviews_to_live(res["rating"], res["comments"], res["syncedAt"])


if __name__ == "__main__":
    main()
