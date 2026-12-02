"use client";

import { createContext, useContext, useCallback, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { tierNames, type Tier } from "@/lib/manager/campaign";
import { messageOf, sendManager } from "./request";

type Action = { versionId: string; batch: number; tier: Tier; quantity: number }
  | { incidentId: string; receipt: string };

const InventoryNotice = createContext<(message: string) => void>(() => {});

export function InventoryFeedback({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  return (
    <InventoryNotice.Provider value={setMessage}>
      <div role="status">{message && <p className="notice notice-success">{message}</p>}</div>
      {children}
    </InventoryNotice.Provider>
  );
}

export function InventoryAction({ action }: { action: Action }) {
  const router = useRouter();
  const announce = useContext(InventoryNotice);
  const focusForm = useCallback((form: HTMLFormElement | null) => form?.focus(), []);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const release = "versionId" in action;
  const label = release ? "تحرير الاحتياطي" : "تسوية الاستحقاق";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
    setBusy(true);
    setError("");
    try {
      const result = await sendManager<{ released: number } | { status: "issued" | "already_settled" }>(
        "/api/manager/inventory",
        release ? { action: "release", versionId: action.versionId, tier: action.tier, reason }
          : { action: "settle", incidentId: action.incidentId },
      );
      // The action can disappear on refresh, so retain its result in the dashboard.
      const message = "released" in result
        ? result.released ? `حُرّر ${result.released} من الاحتياطي.` : "سبق تحرير الاحتياطي لهذه الفئة."
        : result.status === "issued" ? "سُوّي الاستحقاق. يمكن إعادة طباعة البطاقة من متصفح الإصدار الأصلي."
          : "سبق تسوية هذا الاستحقاق.";
      announce(message);
      setOpen(false);
      router.refresh();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="button button-outline" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <form ref={focusForm} tabIndex={-1} className="inventory-confirm" onSubmit={submit} aria-label={label} aria-busy={busy}>
      {release ? <>
        <p>سيُحرّر كامل الاحتياطي للفئة {tierNames[action.tier]} في الدفعة {action.batch} ({action.quantity}).</p>
        <label>سبب تحرير الاحتياطي <input name="reason" className="field" required maxLength={300} /></label>
      </> : <p>سيحاول النظام إصدار بطاقة للفاتورة <bdi>{action.receipt}</bdi> من دفعتها الأصلية.</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="button-row">
        <button type="submit" className="button button-primary" disabled={busy}>{release ? "تأكيد التحرير" : "تأكيد التسوية"}</button>
        <button type="button" className="button button-quiet" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>إلغاء</button>
      </div>
    </form>
  );
}
