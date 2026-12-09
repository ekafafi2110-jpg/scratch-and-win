import { UsersRound } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { StaffWorkspace } from "@/components/manager/staff-workspace";
import { listStaffForPage } from "@/lib/auth/server";

export const metadata = { title: "إدارة الموظفين" };

export default async function StaffPage() {
  const { employees } = await listStaffForPage();
  return (
    <>
      <PageHeading title="إدارة الموظفين" description="حسابات الموظفين وصلاحيات الإصدار والاستبدال" icon={UsersRound} />
      <StaffWorkspace employees={employees} />
    </>
  );
}
