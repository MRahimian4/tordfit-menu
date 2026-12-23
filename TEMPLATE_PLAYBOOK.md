# Reusable Snappfood → Vercel + Supabase Restaurant Menu Playbook

این مخزن (`TordFit`) به عنوان **قالب مادر (Master Template)** آماده شده تا با گرفتن هر لینک رستوران از **اسنپ‌فود**، دقیقاً همان سایت (منوی دیجیتال `Glassmorphism`، پوستر `QR`، پنل `Admin` و `Super Admin`، آمار بازدید روزانه، تاریخچه کامل تغییرات با فیلتر و `Diff`، لینک سفارش اسنپ‌فود و همگام‌سازی محلی نظرات) در چند دقیقه روی `Vercel + Supabase` بالا بیاید.

## ۱. ساخت پروژه جدید با یک دستور (روی `IP` ایران)

```powershell
cd "D:\Py Codes\TordFit"
python scripts/create_restaurant_site.py "https://snappfood.ir/restaurant/menu/NAME-r-VENDORCODE" --name "NewRestaurant"
```

این دستور به صورت خودکار:
- کل ساختار قالب (`index.html`, `admin.html`, `qr-poster.html`, `api/` با **۳ تابع `Serverless`** سازگار با پلن `Hobby` ورسل، `vercel.json`, `supabase/schema.sql`, `sync_snappfood_reviews.py`) را در `D:\Py Codes\NewRestaurant` می‌سازد.
- منو، قیمت‌های اصلی (بدون تخفیف اسنپ‌فود)، لوکیشن، ساعات کاری، تصاویر، لوگو/کاور و نظرات مشتریان را از اسنپ‌فود استخراج و در `data/menu-data.json` و `data/menu-data.js` ذخیره می‌کند.

## ۲. راه‌اندازی `Supabase` (یک‌بار)

1. یک پروژه جدید در `Supabase` بساز (منطقه `Europe`).
2. فایل `supabase/schema.sql` را در `SQL Editor` اجرا کن (شامل جداول `tordfit_menu`, `tordfit_admins`, `tordfit_audit_log`, `tordfit_menu_visits`، تابع اتمیک `increment_menu_visit`، `RLS` و **`GRANT`های صریح**).
3. از `Project Settings -> API Keys` کلیدهای **`Legacy JWT`** (`anon` و `service_role`) یا `Publishable` / `Secret` را کپی کن.

## ۳. راه‌اندازی `Vercel` (یک‌بار)

1. پروژه جدید را روی `GitHub` پوش کن (مطمئن شو `.env.local` و `data/admin-auth.json` در `.gitignore` هستند).
2. در `Vercel` ایمپورت کن و این ۴ متغیر محیطی را ست کن:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_STORAGE_BUCKET=tordfit-images`
3. **`Deploy`** بزن.

## ۴. ساخت اکانت‌های `Super Admin` و `Admin` + Seed منو

```powershell
cd "D:\Py Codes\NewRestaurant"
node scripts/seed-supabase.mjs
```

- ورود واحد از `/admin` فقط با **`username`** (بدون نیاز به ایمیل).
- `Super Admin`: دسترسی کامل + آمار بازدید روزانه + تاریخچه کامل تغییرات با فیلتر + مدیریت کاربران و دسترسی‌های جزئی + بازنشانی رمز + دانلود بکاپ + سینک نظرات اسنپ‌فود.
- `Admin`: فقط مدیریت منو/قیمت/اطلاعات سایت/لوکیشن/تغییر رمز خودش (بدون دسترسی بکاپ، آمار، سینک اسنپ‌فود یا مدیریت کاربران).

## ۵. نکات کلیدی یادگرفته‌شده (اعمال‌شده در قالب)
- حداکثر **۳ تابع `Serverless`** در `api/` (`api/menu.js`, `api/admin/[action].js`, `api/super/[action].js`) برای عبور از محدودیت ۱۲ تابع پلن `Hobby` ورسل.
- استفاده از `logAction` به‌جای `action` در `query string` برای جلوگیری از تداخل با پارامتر `[action]` ورسل.
- پشتیبانی هم‌زمان از کلیدهای جدید (`sb_publishable_` / `sb_secret_`) و `Legacy JWT` در `api/_lib/supabase.js`.
- همگام‌سازی نظرات اسنپ‌فود از روی `IP` ایران (`python sync_snappfood_reviews.py --push-live`) برای دور زدن محدودیت `403` سرورهای خارجی.
