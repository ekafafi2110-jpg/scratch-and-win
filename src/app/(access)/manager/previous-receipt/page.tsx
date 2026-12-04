import { History } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { IssueWorkspace } from "@/components/scratch/issue-workspace";
import { pageManager } from "@/lib/manager/server";
import "../../../scratch/promotion.css";

export const metadata = { title: "إصدار عن فاتورة سابقة" };

export default async function PreviousReceiptPage() {
  await pageManager();
  return (
    <>
      <PageHeading title="إصدار عن فاتورة سابقة" description="أدخل تاريخ الفاتورة الأصلية. يُقبل تاريخ اليوم وحتى 7 أيام قبله بتوقيت عمّان." icon={History} />
      <div className="max-w-xl"><IssueWorkspace previous /></div>
    </>
  );
}
