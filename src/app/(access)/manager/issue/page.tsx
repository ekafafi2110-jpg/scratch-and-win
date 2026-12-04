import { QrCode } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { IssueWorkspace } from "@/components/scratch/issue-workspace";
import { pageManager } from "@/lib/manager/server";
import "../../../scratch/promotion.css";

export const metadata = { title: "إصدار بطاقة" };

export default async function IssuePage() {
  await pageManager();
  return (
    <>
      <PageHeading title="إصدار بطاقة" description="أدخل بيانات الفاتورة لإصدار بطاقة للعميل." icon={QrCode} />
      <div className="max-w-xl"><IssueWorkspace /></div>
    </>
  );
}
