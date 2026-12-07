# Quiz

تطبيق ويب وتطبيق Android بواجهة JavaScript مشتركة، مع فصل طبقة البيانات حسب المنصة.

## التقنيات

- HTML وCSS وJavaScript
- Vite
- Capacitor 8
- IndexedDB للمتصفح
- SQLite لتطبيق Android
- Native Biometric لتسجيل الدخول البيومتري على Android
- Capgo Capacitor Updater لتحديث ملفات الواجهة عبر OTA

## تشغيل نسخة الويب

يتطلب Node.js 20.19+ أو 22.12+ بما يتوافق مع Vite 7.

```bash
npm install
npm run dev
```

لبناء ملفات الموقع:

```bash
npm run build
```

## إعداد تطبيق Android

يتطلب Android Studio وAndroid SDK.

```bash
npm install
npm run android:add
npx cap sync android
npm run android:permission
npx capacitor-assets generate --android
npm run android:open
```

يُضاف إذن `android.permission.USE_BIOMETRIC` تلقائياً بعد مزامنة Capacitor عبر سكربت الإذن.

## حساب المدير الافتراضي

عند إنشاء قاعدة البيانات لأول مرة وخلو جدول المدرسين، يضاف الحساب التالي:

- اسم المدرس: المدير
- الهاتف: فارغ
- العنوان: فارغ
- كلمة المرور الأولية: 1234

لا تحفظ كلمة المرور الأصلية في قاعدة البيانات؛ تحفظ تجزئة PBKDF2 مع ملح مستقل.

## قاعدة البيانات

- الويب: IndexedDB داخل المتصفح.
- Android: SQLite محلية على الجهاز.
- جدول المدرسين: `teachers`.
- معرف `id` رقم صحيح تلقائي، و`uuid` معرف فريد.

## البصمة

تسجيل الدخول بالبصمة مدعوم في تطبيق Android من خلال مخزن بيانات الاعتماد المحمي ببصمة الجهاز. بعد أول دخول صحيح بكلمة المرور، يحاول التطبيق تفعيل الحفظ المحمي. نسخة المتصفح تعرض إشعاراً بأن البصمة غير متاحة حالياً؛ لا تستخدم محاكاة شكلية للمصادقة البيومترية.

## التحديث الهوائي OTA

يستخدم التطبيق `@capgo/capacitor-updater` المتوافق مع Capacitor 8. عند كل تشغيل متصل بالإنترنت، يؤكد التطبيق سلامة الحزمة الحالية، ثم يستعلم عن تحديث جديد. إذا توفر تحديث ويب متوافق، ينزّله ويتحقق من توقيعه وسلامته قبل تفعيله. إذا انقطع الإنترنت أو فشل التنزيل، يستمر التطبيق بالنسخة الحالية.

**إعداد الخدمة مطلوب قبل وصول التحديثات للمستخدمين:**

1. أنشئ حساباً في Capgo وأضف تطبيقاً بمعرّف `com.husam.quiz`.
2. استخدم المفتاح الخاص `.capgo_key_v2` الذي تم تسليمه بشكل منفصل. لا ترفعه إلى GitHub ولا تشاركه.
3. سجّل الدخول إلى Capgo CLI: `npx @capgo/cli@latest login`.
4. ارفع ملفات الواجهة بعد بنائها: `npm run build` ثم `npm run ota:upload`.
5. انشر الحزمة على القناة الافتراضية للتطبيق.

المفتاح العام للتحقق مضمّن في إعدادات التطبيق. المفتاح الخاص غير موجود في المستودع. لا تضع API key في ملفات التطبيق؛ يلزم فقط عند نشر الحزم عبر CLI.

OTA يحدّث HTML وCSS وJavaScript وملفات الواجهة فقط. أي تعديل في إضافات Capacitor أو SQLite أو البصمة أو كود Android الأصلي يتطلب بناء APK جديد وتثبيته.

## الإشعارات

مكون Toast مشترك بأربعة أنواع: نجاح، خطأ، معلومة، تحذير. مدة العرض خمس ثوانٍ.

## بناء APK آلياً

عند الدفع إلى فرع `main` أو `feature/login-branding-ota` أو تشغيل سير العمل يدوياً من تبويب Actions، ينفذ GitHub Actions بناء الويب، وينشئ مشروع Android، ويولّد أيقونات التطبيق، ويزامن الإضافات، ويضيف إذن البصمة، ثم يبني APK تجريبياً ويرفعه كملف Artifact باسم `quiz-debug-apk` لمدة 14 يوماً. هذا ملف Debug غير موقّع للنشر على المتجر.

لتنفيذ البناء محلياً بعد تجهيز Android SDK:

```bash
npm install
npm run build
npx cap add android
npx capacitor-assets generate --android
npx cap sync android
npm run android:permission
cd android && ./gradlew assembleDebug
```

بناء APK والتحقق من ملفات المشروع لا يثبتان عمل البصمة أو التحديث الهوائي على جهاز حقيقي؛ يلزم تثبيت التطبيق واختبار الوظائف على هاتف Android فعلي.
## بناء Android ونشر الإصدارات

يعمل سير العمل `Android Release APK` عند دفع وسم إصدار مثل `v0.1.0` إلى GitHub. ينتج أربعة ملفات APK موقّعة مستقلة لمعالجات `arm64-v8a` و`armeabi-v7a` و`x86` و`x86_64`. لا ينشئ السير العمل ملف AAB.

يقلل البناء الحجم عبر R8 وإزالة الموارد غير المستخدمة. أضف الأسرار التالية من Settings > Secrets and variables > Actions قبل تشغيل البناء:

- `ANDROID_KEYSTORE_BASE64`: محتوى ملف JKS بعد تحويله إلى Base64.
- `ANDROID_KEYSTORE_PASSWORD`: كلمة مرور ملف JKS.
- `ANDROID_KEY_ALIAS`: اسم المفتاح داخل الملف.
- `ANDROID_KEY_PASSWORD`: كلمة مرور المفتاح.

بعد نجاح البناء، ينشر السير العمل ملفات APK الأربعة في GitHub Releases ويحذف الإصدارات السابقة مع الإبقاء على الأحدث فقط. لا يحذف وسوم Git (Tags) ولا سجلات Actions. لا ترفع ملف JKS أو كلمات المرور إلى المستودع.

لتشغيل البناء، ادفع وسم الإصدار إلى GitHub بعد تحديث الفرع:

```bash
git checkout feature/login-branding-ota
git pull origin feature/login-branding-ota
git tag v0.1.0
git push origin v0.1.0
```

استخدم رقماً جديداً في كل إصدار لاحق، مثل `v0.1.1`.
