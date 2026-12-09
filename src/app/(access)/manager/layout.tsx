import Link from "next/link";
import type { ReactNode } from "react";
import { AuthForm } from "@/components/auth-form";
import { Brand } from "@/components/brand";
import { ManagerNavigation } from "@/components/manager/navigation";
import { CashierNavigation, ManagerContent } from "@/components/manager/cashier-navigation";
import "../../scratch/promotion.css";
import { pageManager } from "@/lib/manager/server";

export default async function ManagerLayout({ children }: { children: ReactNode }) {
  await pageManager();
  return (
    <CashierNavigation><div className="manager-shell">
      <a className="skip-link" href="#main-content">انتقل إلى المحتوى</a>
      <header className="brand-header manager-header">
        <div className="manager-header-inner">
          <Link className="brand-link" href="/manager" aria-label="لوحة التحكم"><Brand logoOnly /></Link>
          <strong className="manager-brand-title">اكشط واربح</strong>
          <ManagerNavigation />
          <div className="header-actions">
            <div className="desktop-logout"><AuthForm mode="logout" /></div>
          </div>
        </div>
      </header>
      <main id="main-content" className="manager-content"><ManagerContent>{children}</ManagerContent></main>
    </div></CashierNavigation>
  );
}
