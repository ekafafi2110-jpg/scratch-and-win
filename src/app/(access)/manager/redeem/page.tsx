import { ScanLine } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { RedeemWorkspace } from "@/components/scratch/redeem-workspace";
import { pageManager } from "@/lib/manager/server";
import "../../../scratch/promotion.css";

export const metadata = { title: "استبدال الجائزة" };

export default async function RedeemPage() {
  await pageManager();
  return (
    <>
      <PageHeading title="استبدال الجائزة" description="تحقق من الجائزة ثم أكّد تسليمها للعميل." icon={ScanLine} />
      <div className="max-w-xl"><RedeemWorkspace /></div>
    </>
  );
}
