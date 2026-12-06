import Image from "next/image";
import type { ReactNode } from "react";
import { Brand } from "./brand";

export function AccessShell({ children, gift = false, loginBrand = false }: { children: ReactNode; gift?: boolean; loginBrand?: boolean }) {
  return (
    <main className="access-shell">
      <section className="access-card">
        {loginBrand ? (
          <header className="brand-header access-brand access-brand--login">
            <div className="access-login-logo"><Brand logoOnly /></div>
            <strong className="access-login-title">اكشط واربح</strong>
          </header>
        ) : <header className="brand-header access-brand"><Brand /></header>}
        <div className="access-body">{children}</div>
        {gift && <Image className="access-gift" src="/scratch-gift.webp" alt="" width={1000} height={407} priority />}
      </section>
    </main>
  );
}
