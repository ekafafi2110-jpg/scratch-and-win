import Link from "next/link";
import { Bell } from "lucide-react";
import type { ReactNode } from "react";
import { AuthForm } from "@/components/auth-form";
import { Brand } from "@/components/brand";
import { ManagerNavigation } from "@/components/manager/navigation";
import { pageManager } from "@/lib/manager/server";

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  await pageManager();
  return (
    <div className="manager-shell">
      <a className="skip-link" href="#main-content">انتقل إلى المحتوى</a>
      <header className="brand-header manager-header">
        <div className="manager-header-inner">
          <Link className="brand-link" href="/manager" aria-label="لوحة التحكم"><Brand /></Link>
          <ManagerNavigation />
          <div className="header-actions">
            <Link className="icon-button" href="/manager#inventory" aria-label="تنبيهات المخزون"><Bell size={21} /></Link>
            <div className="desktop-logout"><AuthForm mode="logout" /></div>
          </div>
        </div>
      </header>
      <main id="main-content" className="manager-content">{children}</main>
    </div>
  );
}
