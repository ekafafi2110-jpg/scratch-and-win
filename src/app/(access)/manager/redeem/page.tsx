import { pageManager } from "@/lib/manager/server";

export const metadata = { title: "استبدال الجائزة" };

export default async function RedeemPage() {
  // Keep direct loads and server navigations protected independently of the shell.
  await pageManager();
  return null;
}
