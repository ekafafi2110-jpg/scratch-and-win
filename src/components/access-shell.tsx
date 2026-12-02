import Image from "next/image";
import type { ReactNode } from "react";
import { Brand } from "./brand";

export function AccessShell({ children, gift = false }: { children: ReactNode; gift?: boolean }) {
  return (
    <main className="access-shell">
      <section className="access-card">
        <header className="brand-header access-brand"><Brand /></header>
        <div className="access-body">{children}</div>
        {gift && <Image className="access-gift" src="/scratch-gift.webp" alt="" width={1000} height={407} priority />}
      </section>
    </main>
  );
}
