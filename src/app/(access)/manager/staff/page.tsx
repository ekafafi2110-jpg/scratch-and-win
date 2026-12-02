import { UsersRound } from "lucide-react";
import { PageHeading } from "@/components/manager/page-heading";
import { StaffWorkspace } from "@/components/manager/staff-workspace";
import { listStaff } from "@/lib/auth/server";
import { pageCookies } from "@/lib/manager/server";

export const metadata = { title: "إدارة الموظفين" };

export default async function StaffPage() {
  const { employees } = await listStaff(await pageCookies());
  return (
    <>
      <PageHeading title="إدارة الموظفين" description="حسابات الموظفين وصلاحيات الإصدار والاستبدال" icon={UsersRound} />
      <StaffWorkspace employees={employees} />
    </>
  );
}
