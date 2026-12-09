"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { createContext, startTransition, useContext, useEffect, useOptimistic, type ReactNode } from "react";

const cashierPaths = ["/manager/issue", "/manager/redeem", "/manager/previous-receipt"] as const;
export type CashierPath = (typeof cashierPaths)[number];

function isCashierPath(value: string): value is CashierPath {
  return cashierPaths.some(path => path === value);
}

const loadForms = () => import("./cashier-forms");
const CashierForms = dynamic(() => loadForms().then(module => module.CashierForms), {
  loading: () => <p className="panel-note" role="status">جارٍ فتح النموذج…</p>,
});

const CashierNavigationContext = createContext<{
  path: string;
  openForm: (url: string) => boolean;
} | null>(null);

export function CashierNavigation({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [path, showForm] = useOptimistic(pathname, (_current, target: CashierPath) => target);

  useEffect(() => {
    // Only the JavaScript for three empty forms is warmed, not server data.
    const warm = () => { void loadForms().catch(() => undefined); };
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(warm, { timeout: 700 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(warm, 150);
    return () => window.clearTimeout(timer);
  }, []);

  function openForm(url: string) {
    if (!isCashierPath(url) || path === url) return false;
    // React keeps the empty form mounted while Next completes normal route
    // checks. Issuing and redemption themselves always go through server APIs.
    startTransition(() => {
      showForm(url);
      router.push(url);
    });
    return true;
  }

  return <CashierNavigationContext.Provider value={{ path, openForm }}>{children}</CashierNavigationContext.Provider>;
}

export function useCashierNavigation() {
  return useContext(CashierNavigationContext);
}

export function ManagerContent({ children }: { children: ReactNode }) {
  const navigation = useCashierNavigation();
  const path = navigation?.path;
  return path && isCashierPath(path) ? <CashierForms key={path} path={path} /> : children;
}
