#!/usr/bin/env python3
"""
One-command Restaurant Digital Menu Generator (cloned from TordFit template).

Usage:
  python scripts/create_restaurant_site.py "<SNAPPFOOD_URL_OR_CODE>" --name "BurgerLand" --brand-en "BURGER LAND"
  (Optional) --dest "D:\\Py Codes\\BurgerLand" --qr-url "https://burgerland-menu.vercel.app/" --skip-extract

Creates a complete standalone Vercel + Supabase + GitHub Pages-ready project with:
  - Storefront digital QR menu (index.html)
  - Printable QR poster (qr-poster.html)
  - Unified Admin & Super Admin panel (admin.html)
  - 3 Vercel Serverless Functions (Hobby-plan safe)
  - Hardened Supabase schema (with RLS, explicit GRANTs, visit stats, audit logs)
  - Local Iran-IP Snappfood reviews sync script
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATE_ROOT = os.path.dirname(SCRIPT_DIR)
sys.path.insert(0, SCRIPT_DIR)

from extract_snappfood_restaurant import extract_restaurant, extract_vendor_code  # noqa: E402

IGNORE_NAMES = {
    ".git",
    ".env",
    ".env.local",
    ".vercel",
    "__pycache__",
    "admin-auth.json",
    "admin-auth.local.json",
}


def copy_template(dest: str) -> None:
    if os.path.exists(dest) and os.listdir(dest):
        raise RuntimeError(f"Destination directory already exists and is not empty: {dest}")
    os.makedirs(dest, exist_ok=True)

    def _ignore(_src: str, names: list[str]) -> set[str]:
        return {n for n in names if n in IGNORE_NAMES or n.endswith(".pyc") or n.startswith(".env.") and n != ".env.example"}

    for item in os.listdir(TEMPLATE_ROOT):
        if item in IGNORE_NAMES:
            continue
        src_path = os.path.join(TEMPLATE_ROOT, item)
        dst_path = os.path.join(dest, item)
        if os.path.isdir(src_path):
            # Do not copy TordFit's old restaurant-specific food images or QR posters
            if item == "assets":
                shutil.copytree(src_path, dst_path, ignore=lambda s, ns: {"snappfood", "studio", "uploads", "qr"} if os.path.basename(s) in ("assets", "images") else set())
            else:
                shutil.copytree(src_path, dst_path, ignore=_ignore)
        else:
            shutil.copy2(src_path, dst_path)

    os.makedirs(os.path.join(dest, "assets", "images", "snappfood"), exist_ok=True)
    os.makedirs(os.path.join(dest, "assets", "qr"), exist_ok=True)


def patch_brand_placeholders(dest: str, vendor_code: str, brand_en: str, sf_url: str, slug: str) -> None:
    # Update package.json name
    pkg_path = os.path.join(dest, "package.json")
    if os.path.exists(pkg_path):
        txt = open(pkg_path, encoding="utf-8").read()
        txt = re.sub(r'"name"\s*:\s*"[^"]+"', f'"name": "{slug}-menu"', txt)
        open(pkg_path, "w", encoding="utf-8").write(txt)

    # Update sync_snappfood_reviews.py default vendor code & live URL
    sync_path = os.path.join(dest, "sync_snappfood_reviews.py")
    if os.path.exists(sync_path):
        txt = open(sync_path, encoding="utf-8").read()
        txt = re.sub(r'VENDOR_CODE\s*=\s*"[^"]+"', f'VENDOR_CODE = "{vendor_code}"', txt)
        txt = txt.replace("https://tordfit-menu.vercel.app", f"https://{slug}-menu.vercel.app")
        open(sync_path, "w", encoding="utf-8").write(txt)

    # Update .env.example default vendor code
    env_ex = os.path.join(dest, ".env.example")
    if os.path.exists(env_ex):
        txt = open(env_ex, encoding="utf-8").read()
        txt = re.sub(r"SNAPPFOOD_VENDOR_CODE=.*", f"SNAPPFOOD_VENDOR_CODE={vendor_code}", txt)
        open(env_ex, "w", encoding="utf-8").write(txt)

    # Update fallback Snappfood href in index.html
    idx_path = os.path.join(dest, "index.html")
    if os.path.exists(idx_path) and sf_url.startswith("http"):
        txt = open(idx_path, encoding="utf-8").read()
        txt = txt.replace("https://snappfood.ir/restaurant/menu/سوخاری_تردفیت-r-xd8vrw", sf_url)
        open(idx_path, "w", encoding="utf-8").write(txt)


def main() -> None:
    parser = argparse.ArgumentParser(description="Create a new live-ready restaurant QR menu site from a Snappfood link.")
    parser.add_argument("source", help="Snappfood menu URL or vendorCode")
    parser.add_argument("--name", required=True, help="Folder/project name (e.g. BurgerLand)")
    parser.add_argument("--brand-en", default="", help="English brand name (default: uppercase --name)")
    parser.add_argument("--dest", default="", help="Target folder path (default: D:\\Py Codes\\<name>)")
    parser.add_argument("--qr-url", default="", help="Production Vercel URL for QR code")
    parser.add_argument("--skip-extract", action="store_true", help="Copy template without fetching Snappfood API")
    args = parser.parse_args()

    vendor_code = extract_vendor_code(args.source)
    slug = re.sub(r"[^a-z0-9]+", "-", args.name.lower()).strip("-") or vendor_code
    dest = args.dest or os.path.join(os.path.dirname(TEMPLATE_ROOT), args.name)
    brand_en = args.brand_en or args.name.upper()
    sf_url = args.source if args.source.startswith("http") else f"https://snappfood.ir/restaurant/menu/vendor-r-{vendor_code}"
    qr_url = args.qr_url or f"https://{slug}-menu.vercel.app/"

    print(f"1) Copying template to {dest} ...")
    copy_template(dest)
    patch_brand_placeholders(dest, vendor_code, brand_en, sf_url, slug)

    if not args.skip_extract:
        print(f"2) Extracting Snappfood data for vendorCode={vendor_code} ...")
        ds = extract_restaurant(sf_url, dest, qr_url=qr_url, download_media=True)
        print(f"   OK: {ds['vendor']['nameFa']} ({len(ds['categories'])} cats, {len(ds['products'])} items, {len(ds['comments'])} reviews)")
    else:
        print("2) Skipped Snappfood extraction (--skip-extract).")

    print("\nDONE! Next launch steps:")
    print(f"  1. Push {dest} to a new public GitHub repo: {slug}-menu")
    print("  2. Create a Supabase project & run supabase/schema.sql (already includes RLS, GRANTs, visits table, audit logs)")
    print("  3. Import the repo into Vercel & add SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET=tordfit-images")
    print("  4. Run: node scripts/seed-supabase.mjs  (or create superadmin/admin via Supabase Auth)")
    print(f"  5. Verify live URLs: {qr_url} and {qr_url}admin")


if __name__ == "__main__":
    main()
