import { AccessShell } from "@/components/access-shell";
import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "مساحة الموظف | اكشط واربح" };

export default function RolePage() {
  return (
    <AccessShell>
      <h1 className="text-2xl font-bold text-slate-950">مساحة الموظف</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">تم تسجيل الدخول. مساحة العمل قيد الإعداد.</p>
      <AuthForm mode="logout" />
    </AccessShell>
  );
}
