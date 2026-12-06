# Quiz

تطبيق ويب وتطبيق Android بواجهة JavaScript مشتركة، مع فصل طبقة البيانات حسب المنصة.

## التقنيات

- HTML وCSS وJavaScript
- Vite
- Capacitor 8
- IndexedDB للمتصفح
- SQLite لتطبيق Android
- Native Biometric لتسجيل الدخول البيومتري على Android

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
npm run android:open
```

يُضاف إذن `android.permission.USE_BIOMETRIC` تلقائياً بعد مزامنة Capacitor عبر:

```bash
npm run android:permission
```

يتحقق السكربت من وجود الإذن ويضيفه إلى `AndroidManifest.xml` عند الحاجة.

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

## الإشعارات

مكون Toast مشترك بأربعة أنواع: نجاح، خطأ، معلومة، تحذير. مدة العرض خمس ثوانٍ، والعرض مرن مع حد أقصى للارتفاع.

## بناء APK آلياً

عند الدفع إلى فرع `main` أو تشغيل سير العمل يدوياً من تبويب Actions، ينفذ GitHub Actions بناء الويب، وينشئ مشروع Android، ويزامن الإضافات، ويضيف إذن البصمة، ثم يبني APK تجريبياً ويرفعه كملف Artifact باسم `quiz-debug-apk` لمدة 14 يوماً. هذا ملف Debug غير موقّع للنشر على المتجر.

لتنفيذ البناء محلياً بعد تجهيز Android SDK:

```bash
npm install
npm run build
npx cap add android
npx cap sync android
npm run android:permission
cd android && ./gradlew assembleDebug
```

بناء APK والتحقق من ملفات المشروع لا يثبتان عمل البصمة على جهاز حقيقي؛ يلزم تثبيت التطبيق على هاتف Android مع بصمة مسجلة واختبار الدخول الفعلي.