# نشر شهرة على الإنترنت (دومين + حماية + فهرسة قوقل)

الموقع الآن جاهز للنشر: **موقع عام** للناس (`shohra.com`) و**لوحة تحكم محمية** (`app.shohra.com` أو `/admin`).

> ملاحظة: شراء الدومين وحجز السيرفر يحتاجان حساباً ودفعاً من طرفك. الخطوات أدناه تنفّذها مرة واحدة.

## 1) شراء الدومين

اشترِ الدومين من أي مسجّل (مثل EuroDNS). الاسم المقترح: `shohra.com` أو `shohra.app` أو `mashhour.com`.

## 2) السيرفر

جهّز سيرفر Linux (Ubuntu) مع Docker و Docker Compose، وافتح المنافذ 80 و 443 فقط.

## 3) ربط الدومين (DNS)

أضف هذه السجلات عند مسجّل الدومين:

| النوع | الاسم | القيمة |
| --- | --- | --- |
| A | `@` | عنوان IP للسيرفر |
| A | `www` | عنوان IP للسيرفر |
| A | `app` | عنوان IP للسيرفر |

## 4) تشغيل التطبيق

```bash
git clone <repo> shohra && cd shohra
cp .env.example .env
# غيّر كل الأسرار في .env: JWT_SECRET و PLAYBACK_SIGNING_SECRET ومفاتيح الويب هوك
docker compose up -d --build
```

اختبر: `curl http://127.0.0.1:8080/api/health` يجب أن يرجع `{"ok":true,...}`.

## 5) الدومين والشهادة (HTTPS)

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo mkdir -p /var/www/certbot
sudo cp deploy/nginx/shohra.conf /etc/nginx/sites-available/shohra.conf
# استبدل shohra.com بالدومين الحقيقي داخل الملف
sudo sed -i 's/shohra\.com/your-domain.com/g' /etc/nginx/sites-available/shohra.conf
sudo ln -s /etc/nginx/sites-available/shohra.conf /etc/nginx/sites-enabled/shohra.conf
sudo rm -f /etc/nginx/sites-enabled/default
```

أصدر الشهادة أولاً (قبل تفعيل كتل 443) أو استخدم:

```bash
sudo certbot certonly --webroot -w /var/www/certbot \
  -d your-domain.com -d www.your-domain.com -d app.your-domain.com
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

## 6) تحديث اسم الدومين في الموقع

```bash
bash deploy/set-domain.sh your-domain.com
docker compose up -d --build
```

## 7) قنوات الدعم

في `.env` عدّل:

```
VITE_SUPPORT_EMAIL=support@your-domain.com
VITE_SUPPORT_WHATSAPP=https://wa.me/9665xxxxxxxx
VITE_SUPPORT_PHONE=+966 5x xxx xxxx
VITE_SUPPORT_TELEGRAM=https://t.me/your_support
```

رسائل نموذج الدعم على `/support` تُحفظ كتذاكر تظهر للمدير في `/admin/tickets`.
لتفعيل بريد حقيقي (إرسال ورد تلقائي) اربط خدمة بريد مثل Resend أو Postmark بحسابك.

## 8) الظهور في قوقل (SEO)

1. افتح [Google Search Console](https://search.google.com/search-console) وأضف الموقع `https://your-domain.com`.
2. تحقق من الملكية عبر سجل DNS (TXT) أو ملف HTML.
3. من **Sitemaps** أرسل: `https://your-domain.com/sitemap.xml`.
4. استخدم **URL Inspection → Request Indexing** لصفحة `/` و `/support`.
5. أضف الموقع في Bing Webmaster Tools (اختياري).

الموقع يحتوي مسبقاً على: عناوين وأوصاف عربية، Open Graph وصورة مشاركة، بيانات منظمة (Organization + WebSite + FAQ)، `robots.txt`، `sitemap.xml`، وروابط بديلة بالعربية والإنجليزية. لوحة التحكم تستخدم `X-Robots-Tag: noindex` فلا تظهر في نتائج البحث.

## 9) الحماية المطبّقة

- HTTPS إلزامي + HSTS، وتشفير TLS 1.2/1.3.
- ترويسات أمان على كل الصفحات: CSP، `X-Frame-Options: DENY`، `nosniff`، `Referrer-Policy`.
- تحديد معدل الطلبات على تسجيل الدخول والتسجيل ونموذج الدعم (nginx + API).
- منع ملفات `.map` والملفات المخفية.
- رفع حجم الطلب محدود، وفصل الجلسات والأدوار في الـ API مع قائمة إلغاء جلسات.
- الوسائط الخاصة لا تُخزَّن في ذاكرة المتصفح (Service Worker) ولا تُقدَّم إلا بروابط موقّعة قصيرة العمر.

## 10) تشغيل السيرفر المحلي (منفذ واحد)

ملف `.env` في جذر المشروع يحتوي على أسرار مولّدة تلقائياً. الوضع المحلي يشغّل الموقع والـ API على عنوان واحد:

```bash
npm run serve
```

- الموقع: `http://127.0.0.1:4000` (الصفحات: `/` و `/hub` و `/control` و `/login`).
- الفحص: `http://127.0.0.1:4000/api/health`.
- التسجيل يعمل مباشرة: بعد إنشاء الحساب يظهر رمز التحقق في صفحة الدخول (لأنه لا يوجد مزوّد بريد بعد). عند إضافة `RESEND_API_KEY` يصلك الرمز على البريد.
- البيانات تُحفظ في `apps/api/data/store.json` كل 10 ثوانٍ وعند إيقاف السيرفر، وتُستعاد تلقائياً عند التشغيل.
- حسابات التجربة: `super@shohra.app` (المالك) وكلمة المرور `demo1234`.
- الإعداد الحقيقي على سيرفر عام: اجعل `NODE_ENV=production`، واضبط `APP_URL` والدومين، وأضف مفاتيح البريد و Google/X، ثم `docker compose up -d --build`.

## 11) النسخ الاحتياطي والاستعادة

```bash
npm run backup          # أو: bash deploy/backup.sh
```

- ينشئ أرشيفاً في `backups/shohra-YYYYmmdd-HHMMSS.tar.gz` يحتوي `store.json`، ويحتفظ بآخر 14 نسخة.
- إن كان `DATABASE_URL` و `pg_dump` متوفرين يضيف نسخة Postgres كاملة.
- للنسخ خارج السيرفر: اضبط `BACKUP_S3_URI` مع أداة `aws`.
- للجدولة اليومية على Linux أضف في `crontab -e`: `30 3 * * * cd /path/to/shohra && bash deploy/backup.sh >> backups/backup.log 2>&1`.
- للاستعادة: `bash deploy/restore.sh backups/shohra-....tar.gz` ثم أعد تشغيل السيرفر. أضف `--db` لاستعادة Postgres أيضاً.

## 12) النشر على منصة استضافة (Render أو Fly.io)

الملف `Dockerfile` في الجذر يبني صورة واحدة تشغّل الموقع والـ API على منفذ واحد (تنطبق على أي منصة حاويات).

**Fly.io** (نشر مباشر من هذا المجلد، بدون GitHub):

```bash
fly auth login                                   # أو ضع FLY_API_TOKEN
fly apps create <اسم-فريد>
fly volumes create shohra_data --size 1          # لتخزين store.json
fly secrets set JWT_SECRET=... PLAYBACK_SIGNING_SECRET=... CARD_WEBHOOK_SECRET=... CRYPTO_WEBHOOK_SECRET=... LIVE_WEBHOOK_SECRET=...
fly secrets set APP_URL=https://<اسم-التطبيق>.fly.dev CORS_ORIGIN=https://<اسم-التطبيق>.fly.dev SITE_URL=https://<اسم-التطبيق>.fly.dev
fly secrets set RESEND_API_KEY=... MAIL_FROM=owner@<دومينك>
fly deploy
```

**Render** (من مستودع GitHub، عبر `render.yaml` الجاهز في الجذر):

1. ارفع المشروع إلى مستودع GitHub.
2. في Render: **New → Blueprint** واختر المستودع.
3. بعد أول نشر اضبط `APP_URL` و `CORS_ORIGIN` و `SITE_URL` على رابط الخدمة، وأضف `RESEND_API_KEY`.

ملاحظات مهمة:
- في وضع الإنتاج لا يظهر رمز التحقق في الصفحة، لذلك أضف `RESEND_API_KEY` (Resend) ليعمل تأكيد البريد واستعادة كلمة المرور.
- الخطة المجانية في Render لا تحفظ الملفات بين إعادة التشغيل؛ لحفظ البيانات بشكل دائم استخدم Fly.io مع volume أو خطة Render مدفوعة مع قرص.
- على أي منصة عامة أضف مفاتيح Google/X الحقيقية لتعمل أزرار الدخول عبرهما.

## اختبار محلي

```bash
npm run typecheck
npm test
npm run build
```
