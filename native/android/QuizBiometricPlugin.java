package com.husam.quiz;

import android.app.Activity;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;

/* يوفر التحقق البيومتري الأصلي باستخدام واجهة Android الآمنة. */
@CapacitorPlugin(name = "QuizBiometric")
public class QuizBiometricPlugin extends Plugin {

    private static final int AUTHENTICATORS = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        int result = BiometricManager.from(getContext()).canAuthenticate(AUTHENTICATORS);
        JSObject response = new JSObject();
        response.put("available", result == BiometricManager.BIOMETRIC_SUCCESS);
        response.put("status", result);
        call.resolve(response);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()
                || !(activity instanceof FragmentActivity)) {
            call.reject("تعذر فتح نافذة التحقق بالبصمة.");
            return;
        }

        int availability = BiometricManager.from(getContext()).canAuthenticate(AUTHENTICATORS);
        if (availability != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("بصمة الهاتف غير متاحة أو لم يتم إعداد بصمة في إعدادات الجهاز.");
            return;
        }

        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()
                    || !(activity instanceof FragmentActivity)) {
                call.reject("تعذر فتح نافذة البصمة لأن شاشة التطبيق لم تعد نشطة.");
                return;
            }

            try {
                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) activity, executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            JSObject response = new JSObject();
                            response.put("authenticated", true);
                            call.resolve(response);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            call.reject(errString.toString());
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            // يبقي نافذة النظام مفتوحة للسماح بمحاولة بصمة أخرى.
                        }
                    });

                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("تسجيل الدخول إلى Quiz")
                    .setSubtitle("استخدم بصمة الهاتف للمتابعة")
                    .setNegativeButtonText("إلغاء")
                    .setAllowedAuthenticators(AUTHENTICATORS)
                    .setConfirmationRequired(false)
                    .build();

                prompt.authenticate(promptInfo);
            } catch (Exception error) {
                String message = error.getMessage();
                call.reject("تعذر تشغيل التحقق بالبصمة" + (message == null ? "." : ": " + message), error);
            }
        });
    }
}
