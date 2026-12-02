"use client";

import { useState, type FormEvent } from "react";
import { Eye, EyeOff, LogIn } from "lucide-react";
import { parsePasswordChange } from "@/lib/auth/inputs";

const errors: Record<string, string> = {
  invalid_login_input: "تحقق من اسم المستخدم وكلمة المرور.",
  invalid_credentials: "اسم المستخدم أو كلمة المرور غير صحيحة.",
  try_again_later: "محاولات كثيرة. حاول مجددًا بعد قليل.",
  invalid_password_input: "اختر كلمة مرور جديدة ومختلفة تتوافق مع الشروط الموضحة.",
  password_change_rejected: "تعذّر تغيير كلمة المرور. تحقق من كلمة المرور الحالية وشروط الجديدة.",
  credential_recovery_required: "تعذّر إكمال تغيير كلمة المرور. تواصل مع المدير لاستعادة الوصول.",
};

const fields = {
  username: { label: "اسم المستخدم", autoComplete: "username" },
  password: { label: "كلمة المرور", autoComplete: "current-password" },
  currentPassword: { label: "كلمة المرور المؤقتة", autoComplete: "current-password" },
  newPassword: { label: "كلمة المرور الجديدة", autoComplete: "new-password" },
  confirmPassword: { label: "تأكيد كلمة المرور الجديدة", autoComplete: "new-password" },
};

const forms = {
  login: { label: "تسجيل الدخول", fields: ["username", "password"] },
  password: { label: "تغيير كلمة المرور", fields: ["currentPassword", "newPassword", "confirmPassword"] },
  logout: { label: "تسجيل الخروج", fields: [] },
} as const;

export function AuthForm({ mode }: { mode: keyof typeof forms }) {
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const form = forms[mode];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");

    const data = new FormData(event.currentTarget);
    const body = mode === "login"
      ? { username: data.get("username"), password: data.get("password") }
      : mode === "password"
        ? { currentPassword: data.get("currentPassword"), newPassword: data.get("newPassword") }
        : undefined;

    if (mode === "password") {
      if (!parsePasswordChange(body)) {
        setError(errors.invalid_password_input);
        return;
      }
      if (data.get("newPassword") !== data.get("confirmPassword")) {
        setError("تأكيد كلمة المرور الجديدة غير مطابق.");
        return;
      }
    }

    setBusy(true);
    const fallback = mode === "logout"
      ? "تعذّر تسجيل الخروج. حاول مجددًا."
      : "تعذّر إكمال الطلب. حاول مجددًا.";
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.ok) {
        window.location.replace(mode === "login" ? "/" : "/login");
        return;
      }
      if (mode === "password" && (response.status === 401 || response.status === 403)) {
        window.location.replace("/login");
        return;
      }
      const result: { error?: string } | null = await response.json().catch(() => null);
      const code = result?.error;
      setError(code && Object.hasOwn(errors, code) ? errors[code] : fallback);
    } catch {
      setError(fallback);
    }
    setBusy(false);
  }

  return (
    <form method="post" onSubmit={submit} className={mode === "logout" ? "logout-form" : "auth-form"} aria-busy={busy}>
      {form.fields.map((name) => (
        <div key={name}>
          <label htmlFor={name}>
            {fields[name].label}
          </label>
          <div className="auth-input">
          <input
            id={name}
            name={name}
            type={name === "username" || (name === "password" && visible) ? "text" : "password"}
            dir={name === "username" ? "auto" : "ltr"}
            autoComplete={fields[name].autoComplete}
            autoCapitalize="none"
            spellCheck={false}
            required
            aria-describedby={name === "newPassword" ? "password-requirements" : undefined}
            className="field"
          />
          {name === "password" && <button type="button" className="password-eye"
            aria-label={visible ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
            aria-pressed={visible} onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>}
          </div>
          {name === "newPassword" && (
            <p id="password-requirements" className="mt-1.5 text-sm leading-6 text-slate-600">
              ١٢ حرفًا على الأقل وبحد أقصى ٧٢ بايت.
            </p>
          )}
        </div>
      ))}
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className={mode === "logout" ? "button button-quiet" : "button button-primary auth-submit"}
      >
        {mode === "login" && <LogIn size={20} aria-hidden="true" />}
        {busy ? "جارٍ التنفيذ…" : form.label}
      </button>
    </form>
  );
}
