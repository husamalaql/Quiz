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

بعد إنشاء مجلد Android، أضف الإذن التالي داخل عنصر `manifest` في الملف `android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.USE_BIOMETRIC" />
```

ثم نفّذ:

```bash
npx cap sync android
```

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

## ملاحظة المرحلة

ملفات مشروع Android الأصلية تُنشأ محلياً بواسطة `npx cap add android` بعد تثبيت الاعتماديات وتجهيز Android Studio. لم يتم بناء APK أو اختباره على جهاز في هذه المرحلة.