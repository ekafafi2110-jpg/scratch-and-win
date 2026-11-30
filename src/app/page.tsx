import { getStoreName } from "@/lib/store-config";

export default function Home() {
  const storeName = getStoreName(process.env.NEXT_PUBLIC_STORE_NAME);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl items-center px-5 py-12 sm:px-8">
      <section
        aria-labelledby="foundation-title"
        className="w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10"
      >
        <p className="mb-4 text-sm font-semibold text-emerald-700">{storeName}</p>
        <h1
          id="foundation-title"
          className="text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl"
        >
          أساس مشروع اكشط واربح
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-8 text-slate-600 sm:text-lg">
          تم إعداد أساس التطبيق العربي المستقل. ستُضاف تجربة الحملة وشاشاتها في مرحلة لاحقة.
        </p>
        <p className="mt-8 inline-flex rounded-full bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
          مرحلة التأسيس
        </p>
      </section>
    </main>
  );
}
