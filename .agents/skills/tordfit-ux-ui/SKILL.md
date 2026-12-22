---
name: tordfit-ux-ui
description: Design, audit, and maintain customer-facing UI/UX standards for the Tord Fit digital QR menu and restaurant web experiences. Covers clean non-technical customer copy, mobile-first ergonomics, RTL Persian typography, dark glassmorphism restraint, contrast, accessibility, and zero clutter.
---

# Tord Fit UX/UI Standards

Apply these rules whenever designing, editing, or reviewing any customer-facing screen, card, modal, or printable QR poster for Tord Fit.

## 1. Zero Technical Leakage in Customer UI
- Customers opening a food menu are hungry and scanning on a phone in seconds. **Never show internal, technical, or sourcing details** in the customer interface.
- Prohibited customer-facing text:
  - Image source notes (`تصویر نمایشی استودیویی`, `تصویر نمایشی`, `تصویر اصلی محصول`, placeholder labels)
  - Third-party delivery platform names (e.g., Snappfood / اسنپ‌فود)
  - Sync buttons, sync timestamps, vendor IDs/codes, API/CORS notes, GPS decimals
  - Developer disclaimers (`بدون مرحله پرداخت`, `این بخش فقط برای نمایش به صندوقدار است`)
- Move owner/operational tools (menu edits, price changes, photo uploads, review updates, QR URL configuration) strictly into `admin.html`.

## 2. Mobile-First Storefront QR Experience
- Assume **85%+ of scans happen on mobile over 4G/5G**:
  - Above-the-fold hero stays compact: brand mark, name, area (`بنی‌هاشم`), live open/closed state, and clear primary action (`مشاهده کامل منو`).
  - Keep top header single-line (`<= 60px` tall) with `white-space: nowrap` on brand text.
  - Keep secondary filter chips in a single horizontally scrollable row on phones (`flex-wrap: nowrap; overflow-x: auto`).
  - Zero horizontal overflow at `390×844`.
  - Use a thumb-friendly bottom navigation dock on mobile (`منو`, `محبوب‌ها`, `QR`, `نظرات`, `لیست`).

## 3. Desktop & PC Balance
- Wide viewports (`>= 1040px`) display a crisp 3-column food grid with balanced aspect ratios (`4:3` image media, uniform card footer alignment via `flex-direction: column` + `margin-top: auto`).
- Keep sticky header + sticky filter dock compact so food photography stays dominant while scrolling.

## 4. Visual Hierarchy & Dark Glassmorphism Craft
- Use dark obsidian surfaces (`#08090d`–`#12141c`) with subtle translucent glass (`backdrop-filter: blur(20px)`), fine luminous borders (`rgba(255,255,255,0.11)`), and warm golden-ember accents (`#ff5a1f` → `#ffc93c`) derived from the Tord Fit emblem.
- Maintain WCAG-friendly text contrast: primary `#f7f4ee`, secondary `>= 65%` alpha.
- Use motion purposefully: subtle ambient background orbs, hover glow/lift, smooth sliding category tab pill, modal spring rise, and always respect `prefers-reduced-motion`.

## 5. Clear RTL Persian Typography & Pricing
- Load local `Vazirmatn` for Persian copy and `Outfit` for Latin brand lockup (`TORD FIT`).
- Display all prices cleanly in Persian digits with comma separators and `تومان` unit.
- Avoid mid-phrase line breaks on numbers/units/short badges (`white-space: nowrap` where needed).
- Present customer-friendly ingredients as concise scannable chips inside the item detail sheet.

## 6. Storefront QR Code Usability
- QR codes must always use **Error Correction Level H**, generous white quiet zone, high foreground contrast (`#0b0c10` on `#ffffff`), and a small centered Tord Fit emblem.
- Destination URL must always redirect directly to the live Tord Fit menu URL — never to third-party aggregator apps.
- No dine-in / table references on storefront posters or UI.
- Printable posters (`qr-poster.html`) stay minimal: logo, brand name, area, crisp QR, short scan CTA.

## 7. Pre-Ship UX Checklist
- [ ] Zero technical/internal strings visible to customers
- [ ] Zero third-party platform names visible to customers
- [ ] Every food card has crisp photo, title, ingredients preview, variant selector (if multi-size), price, and quick add
- [ ] Tested on desktop (`1280×800`) and mobile (`390×844`) with zero console errors, zero broken images, and zero horizontal overflow
- [ ] QR scanned/verified to open the live hosted menu URL directly
