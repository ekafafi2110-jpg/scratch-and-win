import { pageManager } from "@/lib/manager/server";

export const metadata = { title: "إصدار بطاقة" };

export default async function IssuePage() {
  // Keep direct loads and server navigations protected independently of the shell.
  await pageManager();
  return null;
}
