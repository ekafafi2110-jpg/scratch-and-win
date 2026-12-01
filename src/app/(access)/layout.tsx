import type { ReactNode } from "react";
import { getStoreName } from "@/lib/store-config";

export default function AccessLayout({ children }: { children: ReactNode }) {
  const storeName = getStoreName(process.env.NEXT_PUBLIC_STORE_NAME);

  return (
    <main className="grid min-h-dvh place-items-center bg-rose-50/60 px-4 py-8 sm:py-12">
      <section className="w-full max-w-md rounded-3xl border border-rose-100 bg-white p-6 shadow-lg shadow-rose-950/5 sm:p-9">
        <header className="mb-7 flex items-center gap-3 border-b border-rose-100 pb-6">
          <span aria-hidden="true" className="h-9 w-2 rounded-full bg-rose-800" />
          <div>
            <p className="text-sm font-semibold text-rose-800">{storeName}</p>
            <p className="text-xl font-bold text-slate-950">اكشط واربح</p>
          </div>
        </header>
        {children}
      </section>
    </main>
  );
}
