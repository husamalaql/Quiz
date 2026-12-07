# Quiz

تطبيق ويب وتطبيق Android بواجهة JavaScript مشتركة، مع فصل طبقة البيانات حسب المنصة.

## التقنيات

- HTML وCSS وJavaScript وVite
- Capacitor 8
- IndexedDB للويب وSQLite على Android
- Capgo Native Biometric للبصمة
- Capgo Updater لتحديثات OTA
- Capgo Downloader لتنزيل APK بالخلفية
- App Install لفتح مثبت Android بإذن المستخدم

## تشغيل الويب

يتطلب Node.js 20.19+ أو 22.12+.

```bash
npm install
npm run dev
npm run build
```

## إعداد Android

```bash
npm install
npm run android:add
npx cap sync android
npm run android:permission
npm run android:updater
```

تضيف سكربتات الإعداد إذن البصمة وإذن تثبيت APK وFileProvider وجسر قراءة معمارية الجهاز.

## تحديث APK

يفحص التطبيق إصدار APK عند كل تشغيل على Android عند توفر الإنترنت. يقرأ ملف `update.json` من إصدار GitHub Release الثابت `apk-latest` في المستودع العام نفسه. يتضمن الملف الإصدار ورقم البناء وملاحظات التغييرات وحجم كل APK وبصمة SHA-256 ورابطه.

يختار التطبيق ملف APK المطابق لقائمة `Build.SUPPORTED_ABIS` الفعلية على الجهاز. ينفذ التنزيل عبر Android DownloadManager ويستمر بعد إخفاء نافذة التقدم أو انتقال التطبيق للخلفية. يفتح التثبيت مثبت Android الرسمي بعد إذن المستخدم؛ لا يمكن تثبيت APK بصمت.

ينشر سير عمل Android Release أربعة ملفات APK موقعة وملف `update.json`، وتسجل بيانات التحديث رقم تشغيل البناء وCommit المصدر الذي أنتج الملفات، مع بقاء الوسم الثابت `apk-latest`. لا ينشئ سير العمل مستودع نشر منفصلاً.

## تحديثات OTA

يستخدم التطبيق Capgo لتحديث HTML وCSS وJavaScript فقط. يتطلب النشر حساب Capgo، تطبيق Android بالمعرف `com.husam.quiz`، قناة `production`، وGitHub Secret باسم `CAPGO_API_KEY`. لا تضع المفتاح في ملفات المشروع.

تغيير إضافة Capacitor أو صلاحيات Android أو كود Android الأصلي يتطلب APK جديداً. النسخة القديمة التي لا تحتوي إضافة Capgo تحتاج تثبيت APK مرة واحدة لتفعيل OTA.

## قاعدة البيانات والبصمة

- الويب: IndexedDB.
- Android: SQLite محلية.
- جدول المدرسين: `teachers`.
- عند خلو قاعدة البيانات يضاف حساب المدير الافتراضي بكلمة المرور الأولية `1234`، وتحفظ كلمة المرور كتجزئة PBKDF2.
- تتطلب البصمة جهاز Android متوافقاً وبصمة مسجلة.

## النوافذ والإشعارات

مكون Toast للإشعارات القصيرة، ونافذة رسائل موحدة للقرارات وحالات التحديث. النافذة تتكيف مع طول النص، وتدعم التمرير وشريط التقدم وألوان أزرار حسب نوع العملية.

## بناء APK تجريبي

سير عمل Android APK ينشئ نسخة Debug غير موقعة ويرفعها كـ Artifact لمدة 14 يوماً. نجاح البناء لا يثبت اختبار التثبيت أو البصمة على هاتف حقيقي؛ يلزم اختبار الجهاز الفعلي.
