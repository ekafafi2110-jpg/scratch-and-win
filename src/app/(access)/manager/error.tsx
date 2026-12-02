"use client";

export default function ManagerError({ retry }: { retry: () => void }) {
  return (
    <section className="panel empty-state" role="alert">
      <h1>تعذّر تحميل مساحة المدير</h1>
      <p>تحقق من الاتصال وحاول مجددًا.</p>
      <button type="button" className="button button-primary" onClick={retry}>إعادة المحاولة</button>
    </section>
  );
}
