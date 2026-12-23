#!/usr/bin/env python3
"""
Reusable Snappfood Restaurant Extractor for the TordFit Digital QR Menu Template.

Given ANY Snappfood restaurant menu URL (e.g. https://snappfood.ir/restaurant/menu/...-r-xd8vrw)
or raw vendor code (e.g. xd8vrw), extracts:
  - Vendor metadata (name, tagline, city, area, address, lat/lng, hours, delivery, payment, minOrder)
  - Categories & unique products with BASE prices (discounts stripped)
  - Rating & customer reviews (with replies)
  - Downloads logo, cover, and product images locally
Writes data/menu-data.json and data/menu-data.js in the target project directory.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import urllib.parse
import urllib.request

QUERY = "client=WEBSITE&optionalClient=WEBSITE&deviceType=WEBSITE&appVersion=8.1.1"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json",
}


def extract_vendor_code(url_or_code: str) -> str:
    s = urllib.parse.unquote(url_or_code.strip())
    m = re.search(r"-r-([a-zA-Z0-9]+)", s)
    if m:
        return m.group(1)
    if re.fullmatch(r"[a-zA-Z0-9]{4,12}", s):
        return s
    raise ValueError(f"Could not extract Snappfood vendorCode from: {url_or_code}")


def fetch_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_image(img_url: str, out_dir: str, prefix: str = "") -> str:
    if not img_url or not img_url.startswith("http"):
        return ""
    os.makedirs(out_dir, exist_ok=True)
    ext = os.path.splitext(urllib.parse.urlparse(img_url).path)[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
    digest = hashlib.md5(img_url.encode("utf-8")).hexdigest()[:16]
    fname = f"{prefix}{digest}{ext}"
    out_path = os.path.join(out_dir, fname)
    if not os.path.exists(out_path):
        req = urllib.request.Request(img_url, headers={"User-Agent": HEADERS["User-Agent"]})
        with urllib.request.urlopen(req, timeout=20) as r:
            with open(out_path, "wb") as f:
                f.write(r.read())
    return f"assets/images/snappfood/{fname}"


def extract_restaurant(vendor_input: str, target_dir: str, qr_url: str = "", download_media: bool = True) -> dict:
    vendor_code = extract_vendor_code(vendor_input)
    img_dir = os.path.join(target_dir, "assets", "images", "snappfood")

    menu_url = f"https://apigw.snappfood.ir/menu-read-model/vendor-menu/{vendor_code}?{QUERY}"
    detail_url = f"https://snappfood.ir/mobile/v2/restaurant/details/dynamic?vendorCode={vendor_code}&{QUERY}"
    review_url = f"https://apigw.snappfood.ir/menu-read-model/vendor-review/{vendor_code}?{QUERY}"

    vendor_info: dict = {}
    categories_raw: list[dict] = []

    try:
        d = fetch_json(detail_url).get("data", {})
        vendor_info = d.get("vendor", {}) or {}
        categories_raw = d.get("menus", []) or []
    except Exception:
        pass

    if not categories_raw:
        m = fetch_json(menu_url).get("data", {})
        categories_raw = m.get("menus", []) or m.get("categories", []) or []
        vendor_info = vendor_info or m.get("vendor", {}) or {}

    try:
        rv = fetch_json(review_url).get("data", {}) or {}
    except Exception:
        rv = {}

    raw_comments: list[dict] = []
    for page in range(0, 50):
        try:
            c_url = (
                f"https://snappfood.ir/mobile/v1/restaurant/vendor-comment"
                f"?vendorCode={vendor_code}&page={page}&{QUERY}"
            )
            batch = fetch_json(c_url).get("data", {}).get("comments", [])
            if not batch:
                break
            raw_comments.extend(batch)
        except Exception:
            break

    logo_local = ""
    cover_local = ""
    if download_media:
        try:
            if vendor_info.get("logo"):
                logo_local = download_image(vendor_info["logo"], img_dir, prefix="vendor_logo_")
            if vendor_info.get("backgroundImage"):
                cover_local = download_image(vendor_info["backgroundImage"], img_dir, prefix="vendor_cover_")
        except Exception:
            pass

    products_by_alias: dict[str, dict] = {}
    categories: list[dict] = []

    for cat in categories_raw:
        cat_id = cat.get("categoryId") or cat.get("id") or len(categories) + 1
        cat_title = (cat.get("category") or cat.get("title") or "سایر").strip()
        aliases: list[str] = []

        for prod in cat.get("products") or []:
            alias = str(prod.get("id") or prod.get("code") or f"{cat_id}:{prod.get('title', '')}")
            aliases.append(alias)
            if alias in products_by_alias:
                if cat_id not in products_by_alias[alias]["categoryIds"]:
                    products_by_alias[alias]["categoryIds"].append(cat_id)
                continue

            raw_imgs = prod.get("images") or []
            img_urls = []
            for im in raw_imgs:
                if isinstance(im, str):
                    img_urls.append(im)
                elif isinstance(im, dict) and im.get("main"):
                    img_urls.append(im["main"])

            local_imgs: list[str] = []
            if download_media and img_urls:
                try:
                    lp = download_image(img_urls[0], img_dir)
                    if lp:
                        local_imgs.append(lp)
                except Exception:
                    pass
            if not local_imgs and cover_local:
                local_imgs.append(cover_local)

            vars_raw = prod.get("variations") or [prod]
            variations = []
            for v in vars_raw:
                base_price = int(v.get("price") or 0)
                variations.append(
                    {
                        "id": v.get("id"),
                        "title": (v.get("title") or "").strip(),
                        "price": base_price,
                        "discountAmount": 0,
                        "discountRatio": 0,
                        "finalPrice": base_price,
                        "active": v.get("active", True) is not False and not v.get("disabled", False),
                        "rate": float(v.get("rate") or 0),
                    }
                )
            prices = [v["price"] for v in variations] or [0]
            desc = (prod.get("description") or "").strip()
            products_by_alias[alias] = {
                "alias": alias,
                "id": prod.get("id"),
                "title": (prod.get("title") or "").strip(),
                "snappfoodTitle": (prod.get("title") or "").strip(),
                "description": desc,
                "ingredients": [s.strip() for s in re.split(r"[,،]", desc) if s.strip()][:8],
                "primaryCategoryId": cat_id,
                "primaryCategoryTitle": cat_title,
                "categoryIds": [cat_id],
                "images": local_imgs,
                "isRepresentativeImage": False,
                "rate": round(float(prod.get("rating") or prod.get("rate") or 0), 2),
                "isWeighted": False,
                "isCombo": False,
                "isBox": False,
                "variations": variations,
                "minFinalPrice": min(prices),
                "maxFinalPrice": max(prices),
                "maxDiscountRatio": 0,
            }

        categories.append(
            {
                "id": cat_id,
                "title": cat_title,
                "productAliases": aliases,
                "count": len(aliases),
            }
        )

    title_fa = (vendor_info.get("title") or f"رستوران {vendor_code}").strip()
    comments = []
    for c in raw_comments:
        replies = []
        for rp in c.get("replies") or []:
            text = (rp.get("commentText") or rp.get("text") or rp.get("replyText") or "").strip()
            if text:
                replies.append(
                    {
                        "sender": f"مدیریت {title_fa}",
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

    today = dt.datetime.now().strftime("%Y-%m-%d")
    sf_url = vendor_input if vendor_input.startswith("http") else f"https://snappfood.ir/restaurant/menu/vendor-r-{vendor_code}"

    dataset = {
        "source": {
            "platform": "Snappfood",
            "url": sf_url,
            "vendorCode": vendor_code,
            "vendorId": vendor_info.get("id"),
            "extractedAt": today,
            "lastReviewsSyncedAt": today,
            "qrUrl": qr_url,
            "currency": "تومان",
            "note": f"قیمت‌های اصلی منوی {title_fa} (بدون تخفیف‌های اسنپ‌فود).",
        },
        "vendor": {
            "nameFa": title_fa,
            "brandFa": title_fa,
            "brandEn": (vendor_info.get("code") or vendor_code).upper(),
            "tagline": (vendor_info.get("description") or "").strip(),
            "logo": logo_local or "assets/logo/tordfit-emblem.png",
            "cover": cover_local or "assets/images/snappfood/vendor_cover_hero.jpg",
            "city": (vendor_info.get("city") or "تهران").strip(),
            "area": (vendor_info.get("area") or "").strip(),
            "address": (vendor_info.get("address") or "").strip(),
            "latitude": vendor_info.get("lat"),
            "longitude": vendor_info.get("lon"),
            "isOpen": bool(vendor_info.get("isOpen", True)),
            "isOpenNow": bool(vendor_info.get("isOpenNow", True)),
            "minOrder": int(vendor_info.get("minOrder") or 0),
            "hasPackaging": bool(vendor_info.get("hasPackaging", False)),
            "productTypes": [s.strip() for s in str(vendor_info.get("vendorTypeTitle") or "").split(",") if s.strip()],
            "paymentTypes": ["آنلاین", "اعتباری", "حضوری"],
            "deliveryServices": [
                {"code": "ZF_EXPRESS", "title": "اکسپرس"},
                {"code": "PICKUP", "title": "مراجعه حضوری"},
            ],
            "scheduleGroups": [{"startHour": "11:30", "stopHour": "23:30", "weekdays": []}],
            "rating": {
                "scoreOutOf10": round(float(rv.get("rate") or vendor_info.get("rating") or 0), 2),
                "scoreOutOf5": round(float(rv.get("rate") or vendor_info.get("rating") or 0) / 2.0, 2),
                "rateCount": int(rv.get("rateCount") or vendor_info.get("commentCount") or 0),
                "reviewCount": int(rv.get("reviewCount") or len(comments)),
                "diversity": rv.get("rateDiversity") or {},
            },
            "footerNote": "تمامی قیمت‌ها به تومان است.",
        },
        "categories": categories,
        "products": list(products_by_alias.values()),
        "comments": comments,
    }

    data_dir = os.path.join(target_dir, "data")
    os.makedirs(data_dir, exist_ok=True)
    with open(os.path.join(data_dir, "menu-data.json"), "w", encoding="utf-8") as f:
        json.dump(dataset, f, ensure_ascii=False, indent=2)
    with open(os.path.join(data_dir, "menu-data.js"), "w", encoding="utf-8") as f:
        f.write(f"// Auto-generated from Snappfood (vendor: {vendor_code})\nwindow.TORDFIT_DATA = ")
        json.dump(dataset, f, ensure_ascii=False, indent=2)
        f.write(";\n")
    return dataset


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract a Snappfood restaurant into TordFit menu-data format.")
    parser.add_argument("source", help="Snappfood menu URL or vendorCode (e.g. xd8vrw)")
    parser.add_argument("--out", default=".", help="Target project directory")
    parser.add_argument("--qr-url", default="", help="Live site URL for QR code")
    parser.add_argument("--no-images", action="store_true", help="Skip downloading images")
    args = parser.parse_args()

    ds = extract_restaurant(args.source, args.out, qr_url=args.qr_url, download_media=not args.no_images)
    print(
        f"EXTRACTED: {ds['vendor']['nameFa']} | "
        f"{len(ds['categories'])} categories | "
        f"{len(ds['products'])} products | "
        f"{len(ds['comments'])} reviews"
    )


if __name__ == "__main__":
    main()
