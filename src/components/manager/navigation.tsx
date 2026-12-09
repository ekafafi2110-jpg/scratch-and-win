"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { Gauge, History, Menu, QrCode, ScanLine, Settings2, Ticket, UsersRound } from "lucide-react";
import { AuthForm } from "../auth-form";
import { useCashierNavigation } from "./cashier-navigation";

const links = [
  { url: "/manager", label: "لوحة التحكم", icon: Gauge },
  { url: "/manager/campaigns", label: "الحملات", icon: Settings2 },
  { url: "/manager/issue", label: "إصدار بطاقة", icon: QrCode },
  { url: "/manager/redeem", label: "استبدال الجائزة", icon: ScanLine },
  { url: "/manager/previous-receipt", label: "فاتورة سابقة", icon: History },
  { url: "/manager/ledger", label: "كشف الحساب", icon: Ticket },
  { url: "/manager/staff", label: "إدارة الموظفين", icon: UsersRound },
];

export function ManagerNavigation() {
  const pathname = usePathname();
  const navigation = useCashierNavigation();
  const path = navigation?.path ?? pathname;
  const menu = useRef<HTMLDetailsElement>(null);
  const items = links.map(({ url, label, icon: Icon }) => (
    <Link key={url} href={url} aria-current={path === url ? "page" : undefined}
      onClick={() => menu.current?.removeAttribute("open")}
      onNavigate={event => { if (navigation?.openForm(url)) event.preventDefault(); }}>
      <Icon size={18} aria-hidden="true" /> {label}
    </Link>
  ));
  return (
    <>
      <details ref={menu} className="mobile-menu">
        <summary className="icon-button" aria-label="القائمة"><Menu size={23} /></summary>
        <nav aria-label="تنقل المدير" className="mobile-links">{items}<AuthForm mode="logout" /></nav>
      </details>
      <nav aria-label="تنقل المدير" className="desktop-links">{items}</nav>
    </>
  );
}
