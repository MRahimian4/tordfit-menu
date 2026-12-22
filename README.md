# Tord Fit | سوخاری ترد فیت — منوی دیجیتال QR + پنل مدیریت زنده (Vercel + Supabase)

منوی دیجیتال و شیشه‌ای (`Glassmorphism`) **سوخاری تردفیت — شعبه بنی‌هاشم** با قیمت‌های اصلی، پوستر `QR`، لینک سفارش از اسنپ‌فود، همگام‌سازی زنده نظرات اسنپ‌فود و پنل مدیریت امن با نقش‌های **`Admin`** و **`Super Admin`**.

## معماری استقرار (Vercel + Supabase)

- **Supabase (دیتابیس و احراز هویت واقعی):**
  - `public.tordfit_menu`: دیتای زنده منو (`SELECT` عمومی، ویرایش فقط از طریق `Vercel Serverless API` با `service_role`)
  - `public.tordfit_admins`: نقش‌های `super_admin` و `admin` (بدون هیچ دسترسی عمومی)
  - `public.tordfit_audit_log`: ثبت لاگ ورود، تلاش ناموفق، ذخیره منو، سینک نظرات، تغییر و بازیابی رمز
  - `Storage` باکت `tordfit-images`: آپلود امن تصاویر غذا و برند با اعتبارسنجی `Magic Bytes`
- **Vercel (`api/` Serverless Functions):**
  - `GET /api/menu` — دریافت منوی زنده برای مشتریان
  - `POST /api/admin/login` / `logout` / `GET /api/admin/me` — ورود امن با کوکی `HttpOnly; Secure; SameSite=Lax`
  - `POST /api/admin/save-menu` — ذخیره منو، اطلاعات سایت، لوکیشن و تنظیمات
  - `POST /api/admin/sync-reviews` — همگام‌سازی زنده نظرات اسنپ‌فود از سمت سرور (بدون مشکل `CORS`)
  - `POST /api/admin/upload-image` — آپلود تصویر
  - `POST /api/admin/change-password` — تغییر رمز عبور توسط خود ادمین
  - `GET /api/super/admins` — لیست ادمین‌ها و `Audit Log` (فقط `Super Admin`)
  - `POST /api/super/reset-password` — بازنشانی/بازیابی فوری رمز عبور ادمین (فقط `Super Admin`)
  - `POST /api/super/create-admin` / `toggle-admin` — ایجاد یا فعال/غیرفعال کردن ادمین (فقط `Super Admin`)

## راه‌اندازی سریع (یک‌بار)

1. در **Supabase** یک پروژه جدید بسازید و فایل `supabase/schema.sql` را داخل `SQL Editor` اجرا کنید.
2. پروژه را از مخزن `GitHub` (`MRahimian4/tordfit-menu`) به **Vercel** وصل کنید و متغیرهای زیر را در `Environment Variables` تنظیم کنید (طبق `.env.example`):
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (فقط در Vercel — هرگز در Git یا مرورگر قرار نگیرد)
   - `SUPABASE_STORAGE_BUCKET=tordfit-images`
3. دیتای اولیه منو و حساب‌های `super_admin` و `admin` را روی سیستم خودتان با این دستور Seed کنید:
   ```bash
   node scripts/seed-supabase.mjs
   ```
4. پس از استقرار، لینک زنده `/admin` برای ورود `Admin` و `Super Admin` فعال است.

## نکات امنیتی

- هیچ نام کاربری یا رمز عبوری در کدها یا مخزن عمومی ذخیره نشده است.
- لینک `/admin` از هدر و فوتر `index.html` حذف شده است.
- در `GitHub Pages` همچنان فقط نسخه عمومی مشتریان بدون فایل‌های ادمین منتشر می‌شود.
