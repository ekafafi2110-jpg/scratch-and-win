"use client";

import { History, QrCode, ScanLine } from "lucide-react";
import { IssueWorkspace } from "@/components/scratch/issue-workspace";
import { RedeemWorkspace } from "@/components/scratch/redeem-workspace";
import { PageHeading } from "./page-heading";
import type { CashierPath } from "./cashier-navigation";

const headings = {
  "/manager/issue": {
    title: "إصدار بطاقة",
    description: "أدخل بيانات الفاتورة لإصدار بطاقة للعميل.",
    icon: QrCode,
  },
  "/manager/redeem": {
    title: "استبدال الجائزة",
    description: "تحقق من الجائزة ثم أكّد تسليمها للعميل.",
    icon: ScanLine,
  },
  "/manager/previous-receipt": {
    title: "إصدار عن فاتورة سابقة",
    description: "أدخل تاريخ الفاتورة الأصلية. يُقبل تاريخ اليوم وحتى 7 أيام قبله بتوقيت عمّان.",
    icon: History,
  },
};

export function CashierForms({ path }: { path: CashierPath }) {
  return (
    <>
      <PageHeading {...headings[path]} />
      <div className="max-w-xl">
        {path === "/manager/redeem" ? <RedeemWorkspace /> : <IssueWorkspace previous={path === "/manager/previous-receipt"} />}
      </div>
    </>
  );
}
