"use client";

import { useCallback, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Pencil, Plus, Search, UserRound } from "lucide-react";
import type { Employee } from "@/lib/auth/server";
import { messageOf, sendManager } from "./request";

const endpoint = "/api/staff";
const pageSize = 10;

export function StaffWorkspace({ employees }: { employees: Employee[] }) {
  const router = useRouter();
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Employee | null | undefined>();
  const [confirm, setConfirm] = useState<{ employee: Employee; reset: boolean }>();
  const [credential, setCredential] = useState<{ user: string; password: string }>();
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const term = query.trim().toLowerCase();
  const filtered = employees.filter(item => item.username.toLowerCase().includes(term)
    || item.display_name?.toLowerCase().includes(term));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const activePage = Math.min(page, totalPages);
  const rows = filtered.slice((activePage - 1) * pageSize, activePage * pageSize);

  async function act(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await operation(); } catch (cause) { setError(messageOf(cause)); } finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const body = {
      username: String(input.get("username") ?? ""),
      displayName: String(input.get("displayName") ?? ""),
      canIssue: input.has("canIssue"),
      canRedeem: input.has("canRedeem"),
    };
    return act(async () => {
      if (editing) {
        await sendManager(`${endpoint}/${editing.id}`, body, "PATCH");
      } else {
        const result = await sendManager<{ username: string; temporaryPassword: string }>(endpoint, body);
        setCredential({ user: result.username, password: result.temporaryPassword });
        setCopied(false);
      }
      setEditing(undefined);
      setNotice(editing ? "حُفظت تعديلات الموظف." : "أُضيف حساب الموظف.");
      router.refresh();
    });
  }

  function confirmAction() {
    if (!confirm) return;
    const { employee, reset } = confirm;
    return act(async () => {
      if (reset) {
        const result = await sendManager<{ temporaryPassword: string }>(`${endpoint}/${employee.id}/reset-password`);
        setCredential({ user: employee.username, password: result.temporaryPassword });
        setCopied(false);
        setNotice("أُعيد تعيين كلمة المرور.");
      } else {
        await sendManager(`${endpoint}/${employee.id}`, { active: !employee.active }, "PATCH");
        setNotice(employee.active ? "أُوقف حساب الموظف." : "فُعّل حساب الموظف.");
      }
      setConfirm(undefined);
      router.refresh();
    });
  }

  return (
    <div aria-busy={busy}>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      {credential && <section className="panel credential" aria-label="بيانات الدخول المؤقتة">
        <h2>كلمة المرور المؤقتة</h2>
        <p>اسم المستخدم <bdi>{credential.user}</bdi>. سيغيّر الموظف كلمة المرور عند الدخول.</p>
        <code dir="ltr">{credential.password}</code>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={async () => {
            try { await navigator.clipboard.writeText(credential.password); setCopied(true); }
            catch { setError("تعذّر النسخ. حدّد كلمة المرور وانسخها يدويًا."); }
          }}>{copied ? "تم النسخ" : "نسخ كلمة المرور"}</button>
          <button type="button" className="button button-quiet" onClick={() => setCredential(undefined)}>إخفاء</button>
        </div>
      </section>}
      {confirm && <section className="panel confirmation" key={`${confirm.employee.id}:${confirm.reset}`} aria-label="تأكيد الإجراء">
        <h2 ref={focusHeading} tabIndex={-1}>{confirm.reset ? "إعادة تعيين كلمة المرور" : confirm.employee.active ? "إيقاف الموظف" : "تفعيل الموظف"}</h2>
        <p>{confirm.employee.display_name || confirm.employee.username}
          {confirm.reset ? " · ستنتهي الجلسات الحالية وتُنشأ كلمة مرور مؤقتة." :
            confirm.employee.active ? " · سيُلغى وصول الموظف فورًا." : ""}</p>
        <div className="button-row">
          <button type="button" className="button button-primary" onClick={confirmAction} disabled={busy}>تأكيد الإجراء</button>
          <button type="button" className="button button-quiet" onClick={() => setConfirm(undefined)} disabled={busy}>رجوع</button>
        </div>
      </section>}
      {editing !== undefined && <form className="panel settings-form staff-edit" key={editing?.id ?? "new"} onSubmit={save}>
        <div className="section-heading"><Pencil size={20} aria-hidden="true" /><h2 ref={focusHeading} tabIndex={-1}>{editing ? "تعديل الموظف" : "إضافة موظف"}</h2></div>
        <div className="compact-fields">
          <label>اسم الموظف <input className="field" name="displayName" defaultValue={editing?.display_name ?? ""}
            maxLength={100} required /></label>
          <label>اسم المستخدم <input className="field" name="username" dir="auto" defaultValue={editing?.username}
            minLength={3} maxLength={32} autoCapitalize="none" autoComplete="off" required /></label>
        </div>
        <fieldset className="choice-row">
          <legend>الصلاحيات</legend>
          <label className="check"><input name="canIssue" type="checkbox" defaultChecked={editing?.staff_permissions?.can_issue} /> إصدار البطاقات</label>
          <label className="check"><input name="canRedeem" type="checkbox" defaultChecked={editing?.staff_permissions?.can_redeem} /> استبدال الجوائز</label>
        </fieldset>
        {!editing && <p className="panel-note">يُنشئ النظام كلمة مرور مؤقتة عند حفظ الحساب.</p>}
        <div className="button-row">
          <button className="button button-primary" disabled={busy}>حفظ الموظف</button>
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => setEditing(undefined)}>إغلاق</button>
        </div>
      </form>}
      <section className="panel">
        <div className="table-tools">
          <label className="search-control"><span className="sr-only">ابحث باسم الموظف أو اسم المستخدم</span>
            <Search size={20} aria-hidden="true" />
            <input className="field" type="search" value={query} placeholder="ابحث باسم الموظف أو اسم المستخدم"
              onChange={event => { setQuery(event.target.value); setPage(1); }} />
          </label>
          <button className="button button-primary" type="button" disabled={busy} onClick={() => { setEditing(null); setConfirm(undefined); }}>
            <Plus size={18} aria-hidden="true" /> إضافة موظف
          </button>
        </div>
        {rows.length === 0 ? <p className="empty-state">{term ? "لا توجد نتائج مطابقة." : "لم تُضف حسابات للموظفين بعد."}</p> :
          <div className="table-wrap responsive-table" role="region" aria-label="جدول الموظفين">
            <table className="data-table staff-table" role="table">
              <thead role="rowgroup"><tr role="row"><th role="columnheader">الموظف</th><th role="columnheader">اسم المستخدم</th><th role="columnheader">الصلاحيات</th><th role="columnheader">الحالة</th><th role="columnheader">الإجراءات</th></tr></thead>
              <tbody role="rowgroup">
                {rows.map(employee => (
                  <tr key={employee.id} role="row">
                    <th scope="row" role="rowheader"><span className="employee-name"><UserRound size={18} aria-hidden="true" />
                      {employee.display_name || employee.username}</span></th>
                    <td role="cell"><span className="mobile-cell-label" aria-hidden="true">اسم المستخدم</span><bdi>{employee.username}</bdi></td>
                    <td role="cell"><span className="mobile-cell-label" aria-hidden="true">الصلاحيات</span>{[employee.staff_permissions?.can_issue && "إصدار", employee.staff_permissions?.can_redeem && "استبدال"]
                      .filter(Boolean).join("، ") || "بلا صلاحيات تشغيلية"}</td>
                    <td role="cell" className="record-status"><span className={`badge badge-${employee.active ? "redeemed" : "expired"}`}>{employee.active ? "نشط" : "موقوف"}</span></td>
                    <td role="cell" className="record-actions"><div className="row-actions">
                      <button type="button" className="icon-button" disabled={busy} aria-label={`تعديل ${employee.username}`}
                        onClick={() => { setEditing(employee); setConfirm(undefined); }}>
                        <Pencil size={16} aria-hidden="true" /><span className="mobile-action-label">تعديل</span>
                      </button>
                      <button type="button" className="icon-button" disabled={busy} aria-label={`إعادة تعيين كلمة مرور ${employee.username}`}
                        onClick={() => { setConfirm({ employee, reset: true }); setEditing(undefined); }}>
                        <KeyRound size={16} aria-hidden="true" /><span className="mobile-action-label">إعادة تعيين كلمة المرور</span>
                      </button>
                      <button type="button" className="button button-quiet" disabled={busy}
                        aria-label={`${employee.active ? "إيقاف" : "تفعيل"} ${employee.username}`} onClick={() => {
                        setConfirm({ employee, reset: false }); setEditing(undefined);
                      }}>{employee.active ? "إيقاف" : "تفعيل"}</button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
        {totalPages > 1 && <nav className="pager" aria-label="صفحات الموظفين">
          <button type="button" className="button button-quiet" disabled={activePage === 1} onClick={() => setPage(activePage - 1)}>السابق</button>
          <span>{activePage} من {totalPages}</span>
          <button type="button" className="button button-quiet" disabled={activePage === totalPages} onClick={() => setPage(activePage + 1)}>التالي</button>
        </nav>}
      </section>
    </div>
  );
}
