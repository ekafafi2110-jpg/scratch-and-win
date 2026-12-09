import { pageManager } from "@/lib/manager/server";

export const metadata = { title: "إصدار عن فاتورة سابقة" };

export default async function PreviousReceiptPage() {
  // Keep direct loads and server navigations protected independently of the shell.
  await pageManager();
  return null;
}
