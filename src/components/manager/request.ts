const errors: Record<string, string> = {
  authentication_required: "انتهت الجلسة. سجّل الدخول مجددًا.",
  manager_required: "هذه العملية متاحة للمدير فقط.",
  draft_conflict: "تغيّرت المسودة أو الدفعة. أعد تحميل الصفحة قبل الحفظ.",
  invalid_inventory: "تحقق من الفئة وسبب تحرير الاحتياطي.",
  inventory_record_not_found: "تعذّر العثور على سجل المخزون أو الاستحقاق.",
  incident_stock_exhausted: "لا يوجد مخزون متاح في الدفعة الأصلية. يبقى الاستحقاق معلقًا.",
  campaign_schedule_conflict: "تتداخل فترة الإصدار مع حملة أخرى. اختر فترة مختلفة أو أوقف الحملة المتعارضة مؤقتًا.",
  campaign_cancelled: "أُلغيت الحملة نهائيًا. لا يمكن استئناف الإصدار أو نشر دفعة جديدة.",
  invalid_campaign: "تحقق من القيم المطلوبة وترتيب التواريخ وحدود الأهلية والتنبيهات.",
  invalid_allocation: "طابق كميات التوزيع مع عدد الكوبونات وحدّد كمية لكل جائزة.",
  invalid_image: "اختر صورة PNG أو JPEG أو WebP سليمة.",
  image_too_large: "الحد الأقصى لحجم الصورة 2 ميغابايت.",
  invalid_username: "أدخل اسم مستخدم من 3 إلى 32 حرفًا أو رقمًا أو رمزًا مسموحًا.",
  invalid_display_name: "أدخل اسمًا للموظف من 1 إلى 100 حرف.",
  invalid_employee_update: "تحقق من اسم الموظف واسم المستخدم والصلاحيات.",
  username_taken: "اسم المستخدم مستخدم بالفعل.",
  credential_change_in_progress: "توجد عملية تغيير كلمة مرور قيد التنفيذ لهذا الحساب.",
  credential_recovery_required: "تحتاج عملية تغيير كلمة المرور إلى استعادة الوصول قبل إعادة المحاولة.",
  export_too_large: "تجاوزت النتائج حد التصدير لكل ملف. حدّد فترة أقصر.",
};

export async function managerResponse<T>(response: Response): Promise<T> {
  if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
  const data: { error?: string } | null = await response.json().catch(() => null);
  const code = data?.error;
  throw new Error(code && Object.hasOwn(errors, code) ? errors[code] : "تعذّر إكمال الطلب. حاول مجددًا.");
}

export async function sendManager<T>(path: string, body?: unknown, method = "POST") {
  return managerResponse<T>(await fetch(path, {
    method, headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "تعذّر إكمال الطلب.";
}
