import { LockKeyhole } from "lucide-react";
import { AccessShell } from "@/components/access-shell";
import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "تسجيل الدخول | اكشط واربح" };

export default function LoginPage() {
  return (
    <AccessShell gift loginBrand>
      <h1 className="access-title"><LockKeyhole aria-hidden="true" /> تسجيل الدخول</h1>
      <p className="access-subtitle">الدخول الموحد للنظام</p>
      <AuthForm mode="login" />
    </AccessShell>
  );
}
