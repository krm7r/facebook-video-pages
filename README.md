# صفحة تنزيل فيديوهات فيسبوك

مشروع عربي بسيط بواجهة RTL وصفحة Cloudflare Pages Function. يقبل رابطًا أو عدة روابط لفيديوهات فيسبوك، ويستخدم `https://floader.net/php/api/api.php` لاستخراج رابط HD ثم يعيد بث MP4 إلى المتصفح لتنزيله.

## المحتويات

- `public/`: واجهة الصفحة وCSS وJavaScript.
- `functions/api/download.js`: خدمة التنزيل على المسار `/api/download`.
- `functions/_lib/facebook.js`: التحقق من الروابط واستخراج رابط HD.
- `tests/`: اختبارات محلية.
- `wrangler.toml`: إعداد Cloudflare Pages لمجلد `public/`.

## تشغيل الاختبارات

يتطلب Node.js 18 أو أحدث، ولا يحتاج المشروع إلى حزم تشغيلية:

```sh
npm test
```

للتجربة محليًا عبر Wrangler:

```sh
npx --yes wrangler@4 pages dev public
```

## إعداد Cloudflare Pages يدويًا

> مهم: الرفع المباشر من لوحة **Direct Upload** لا يشغّل مجلد `functions/`. أضفنا لذلك `public/_worker.js` الذي يجمع واجهة التنزيل وواجهة API في Worker واحد مدعوم بالرفع المباشر.

1. فك ضغط الأرشيف أو ارفع محتوياته إلى مستودع GitHub، مع إبقاء مجلد `functions/` في جذر المشروع.
2. في Cloudflare Pages اختر **Create application → Pages → Connect to Git** ثم المستودع.
3. استخدم الإعدادات التالية: **Build command** فارغ، و**Build output directory** = `public`، و**Root directory** = `/`.
4. لا تنقل `functions/` إلى `public/`؛ يلتقطه Cloudflare Pages تلقائيًا ويحوّل `functions/api/download.js` إلى `/api/download`.
5. انشر المشروع. بعد نجاح النشر سيظهر نطاق `pages.dev`، ثم اختبر الصفحة والمسار `/api/download` من النطاق الجديد.

### الرفع بالسحب من لوحة Cloudflare فقط

للنشر من الصفحة دون أوامر:

1. افتح **Workers & Pages → Create application → Drag and drop your files**.
2. فك ضغط الحزمة، ثم ارفع **محتويات مجلد `public/` فقط**، وليس مجلد `facebook-video-pages` الأب.
3. تأكد أن الملفات المرفوعة تتضمن `index.html` و`app.js` و`styles.css` و`_worker.js` في المستوى نفسه.
4. اضغط **Deploy site** أو **Save and Deploy**.

وجود `_worker.js` هو ما يجعل `/api/download` يعمل في الرفع المباشر. لا ترفع مجلد `functions/` في هذه الطريقة؛ اتركه فقط للنشر عبر Wrangler أو Git Integration.

### الطريقة الموصى بها: Wrangler

من داخل مجلد `facebook-video-pages` شغّل:

```sh
npx wrangler login
npx wrangler pages project create fbdawn
npx wrangler pages deploy public --project-name fbdawn
```

يجب تنفيذ أمر النشر من جذر المشروع، لأن Wrangler يقرأ مجلد `functions/` المجاور لـ`public/` ويضمّن Pages Functions. إذا كان مشروع `fbdawn` موجودًا مسبقًا، تخطَّ أمر `pages project create` واستخدم أمر `pages deploy` فقط.

### متغير اختياري لخدمة الاستخراج

تستخدم الدالة افتراضيًا `https://floader.net/php/api/api.php`. إذا تغيّر عنوان الخدمة أو أردت تغييره دون تعديل الكود، أضف متغير بيئة باسم `FLOADER_API` في **Settings → Environment variables** لكل من Preview وProduction. يجب أن يعيد العنوان استجابة HTML أو JSON تحتوي على رابط HTTPS من نطاق `*.fbcdn.net`.

هذه الحزمة لم تُنشر ولم تُربط بحساب Cloudflare، ولا تحتوي على مفاتيح أو أسرار.

## حدود وخصوصية

- لا تستخدم إلا روابط عامة أو متاحة لك، ولديك الحق في تنزيل محتواها. لا تتجاوز الأداة إعدادات الخصوصية ولا تدعم تسجيل الدخول أو الروابط التي تتطلب صلاحيات خاصة.
- لا تدخل كلمة مرور فيسبوك أو ملفات تعريف الارتباط. لا تحفظ الصفحة الروابط في المتصفح.
- عند التنزيل، يُرسل رابط فيسبوك إلى خدمة Floader الخارجية لكي تستخرج رابط HD؛ راجع شروط الخدمة والخصوصية الخاصة بها.
- خدمة Floader طرف ثالث وقد تتوقف أو تغيّر طريقة الاستجابة.
- نقطة التنزيل مقيّدة بروابط Facebook و`fb.watch` وبحجم ملف 95 MiB، لكنها لا تملك حدّ استخدام موزعًا بين زوار الموقع. قبل فتحها للجمهور، أضف حماية إساءة الاستخدام المناسبة في إعدادات Cloudflare (مثل تحديد المعدل أو Turnstile) إذا كان ذلك مطلوبًا.
