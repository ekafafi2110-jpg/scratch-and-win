import Link from "next/link";
import { redirect } from "next/navigation";
import { History, QrCode, ScanLine } from "lucide-react";
import { AuthForm } from "@/components/auth-form";
import { Brand } from "@/components/brand";
import { IssueWorkspace } from "@/components/scratch/issue-workspace";
import { RedeemWorkspace } from "@/components/scratch/redeem-workspace";
import { GiftArt } from "@/components/scratch/visuals";
import { HttpProblem } from "@/lib/auth/http";
import { pageCookies, session } from "@/lib/auth/server";
import "../../scratch/promotion.css";

export const metadata = { title: "مساحة الموظف | اكشط واربح" };

export default async function EmployeePage({ searchParams }: { searchParams: Promise<{ task?: string | string[] }> }) {
  const account = await session(await pageCookies()).catch((error: unknown) => {
    if (error instanceof HttpProblem && (error.status === 401 || error.status === 403)) redirect("/login");
    throw error;
  });
  if (account.mustChangePassword) redirect("/change-password");

  const { task } = await searchParams;
  const previous = account.canIssue && task === "previous";
  const showRedeem = account.canRedeem && (!account.canIssue || task === "redeem");

  return (
    <main className="promotion-shell">
      <div className="promotion-content promotion-staff">
        <header className="promotion-staff-header">
          <div className="promotion-brand"><Brand /></div>
          <AuthForm mode="logout" />
        </header>
        {account.canIssue && (
          <nav className="segmented promotion-nav" aria-label="عمليات المتجر">
            <Link href="/employee" aria-current={!showRedeem && !previous ? "page" : undefined}><QrCode size={17} aria-hidden="true" /> إصدار بطاقة</Link>
            <Link href="/employee?task=previous" aria-current={previous ? "page" : undefined}><History size={17} aria-hidden="true" /> فاتورة سابقة</Link>
            {account.canRedeem && <Link href="/employee?task=redeem" aria-current={showRedeem ? "page" : undefined}><ScanLine size={17} aria-hidden="true" /> استبدال الجائزة</Link>}
          </nav>
        )}
        {account.canIssue || account.canRedeem ? <>
          <GiftArt />
          <h1 className={showRedeem ? "promotion-staff-title" : "promotion-staff-title promotion-banner"}>
            {showRedeem ? "استبدال الجائزة" : previous ? "إصدار عن فاتورة سابقة" : "إصدار بطاقة ربح"}
          </h1>
          <p className="promotion-staff-description">
            {showRedeem ? "تحقق من الجائزة ثم أكّد تسليمها للعميل." : previous ? "أدخل تاريخ الفاتورة الأصلية. يُقبل تاريخ اليوم وحتى 7 أيام قبله بتوقيت عمّان." : "أدخل بيانات الفاتورة لإصدار بطاقة للعميل."}
          </p>
          {showRedeem ? <RedeemWorkspace /> : <IssueWorkspace key={previous ? "previous" : "current"} previous={previous} />}
        </> : <section className="promotion-state">
          <h1>مساحة الموظف</h1>
          <p>لا توجد صلاحية إصدار أو استبدال مفعّلة لهذا الحساب.</p>
        </section>}
      </div>
    </main>
  );
}
