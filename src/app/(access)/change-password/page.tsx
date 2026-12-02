import { AccessShell } from "@/components/access-shell";
import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "تغيير كلمة المرور | اكشط واربح" };

export default function ChangePasswordPage() {
  return (
    <AccessShell>
      <h1 className="text-2xl font-bold text-slate-950">تغيير كلمة المرور المؤقتة</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        غيّر كلمة المرور المؤقتة، ثم سجّل الدخول بكلمة المرور الجديدة.
      </p>
      <AuthForm mode="password" />
      <AuthForm mode="logout" />
    </AccessShell>
  );
}
