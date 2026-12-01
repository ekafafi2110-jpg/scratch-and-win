import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "تسجيل الدخول | اكشط واربح" };

export default function LoginPage() {
  return (
    <>
      <h1 className="text-2xl font-bold text-slate-950">تسجيل الدخول</h1>
      <p className="mt-2 text-sm leading-6 text-slate-600">للمدير والموظفين</p>
      <AuthForm mode="login" />
    </>
  );
}
