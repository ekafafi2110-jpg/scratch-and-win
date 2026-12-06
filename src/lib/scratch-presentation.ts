import { scratchTokenPattern } from "./scratch-inputs";
import { asciiDigits, decimalUnits, displayPercent, money } from "./manager/presentation";

export type Tier = "standard" | "premium";
export type PrizeDetails = {
  kind: "free_item" | "voucher" | "percentage_discount";
  name: string;
  value_fils: number | null;
  discount_basis_points: number | null;
  image_url: string | null;
};

export function issueLinkToken(hash: string) {
  const match = /^#open=([a-f0-9]{64})$/.exec(hash);
  return match?.[1] ?? null;
}

export function couponToken(input: string) {
  const token = input.trim().replace(/[\s-]/g, "").toLowerCase();
  return scratchTokenPattern.test(token) ? token : null;
}

export function shortCardNumber(id: string) {
  return id.slice(0, 8).toUpperCase();
}

export function couponNumber(token: string) {
  return token.toUpperCase().match(/.{1,8}/g)?.join("-") ?? "";
}

export function amountFils(input: string) {
  const amount = decimalUnits(input, 3);
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= 2147483647 ? amount : null;
}

export function redemptionAmounts(input: string) {
  const purchaseNetFils = amountFils(input);
  return purchaseNetFils === null ? null : { eligibleAmountFils: purchaseNetFils, purchaseNetFils };
}

export function whatsappCardLink(input: string, openUrl: string) {
  const local = asciiDigits(input.trim()).replace(/[\s()-]/g, "").replace(/^(?:\+962|00962|962|0)/, "");
  if (!/^7[0-9]{8}$/.test(local)) return null;
  const link = new URL(`https://wa.me/962${local}`);
  link.searchParams.set("text", `هذه بطاقة اكشط واربح الخاصة بك. افتحها من هذا الرابط:\n${openUrl}`);
  return link.href;
}

export function prizeValue(prize: PrizeDetails) {
  if (prize.kind === "voucher" && prize.value_fils !== null) return `قسيمة بقيمة ${money(prize.value_fils)}`;
  if (prize.kind === "percentage_discount" && prize.discount_basis_points !== null) {
    return `خصم ${displayPercent(prize.discount_basis_points / 100)}`;
  }
  return prize.kind === "free_item" ? "صنف مجاني" : null;
}

const labels: Record<string, string> = {
  invalid_purchase_date: "أدخل تاريخ الشراء الصحيح كما يظهر في الفاتورة.",
  ambiguous_purchase_campaign: "كانت أكثر من حملة نشطة في تاريخ الشراء. تعذّر تحديد الحملة لهذه الفاتورة.",
  ambiguous_purchase_rules: "تغيّرت قواعد الحملة خلال تاريخ الشراء. تعذّر تحديد الأهلية لهذه الفاتورة.",
  invalid_purchase_time: "أدخل تاريخ ووقت الشراء الصحيحين بتوقيت عمّان.",
  purchase_in_future: "تاريخ الشراء في المستقبل.",
  purchase_too_old: "انقضت مهلة إصدار البطاقة (7 أيام من الشراء).",
  history_unavailable: "تعذّر إثبات أن الحملة كانت متاحة تاريخ الشراء. لم تُصدر بطاقة.",
  historical_stock_stopped: "كان إصدار هذه الفئة متوقفًا في تاريخ الشراء بسبب نفاد المخزون.",
  exceptional_disabled: "نفد المخزون العادي حاليًا، والإصدار الاستثنائي غير مسموح لهذه الحملة.",
  receipt_verification_required: "أكّد مطابقة البيانات مع الفاتورة الأصلية أو نقطة البيع.",
  previous_feature_unavailable: "إصدار الفواتير السابقة قيد التهيئة.",
  ineligible: "صافي الفاتورة أقل من الحد المؤهل لإصدار بطاقة.",
  duplicate_invoice: "سُجّلت هذه الفاتورة مسبقًا. تحقق من المبلغ واستخدم حساب ومتصفح الإصدار لإعادة عرض الرمز.",
  stock_exhausted: "نفد المخزون المتاح لهذه الفاتورة. لم تُصدر بطاقة.",
  service_unavailable: "تعذّر إصدار البطاقة حاليًا.",
  historical_entitlement: "لهذه الفاتورة سجل استحقاق قديم. راجع المدير.",
  no_existing_card: "لا توجد بطاقة سابقة لهذه الفاتورة.",
  campaign_unavailable: "لا توجد حملة متاحة للإصدار الآن.",
  expired: "انتهت صلاحية هذه البطاقة.",
  cancelled: "أُلغيت هذه البطاقة.",
  revealed: "كُشفت جائزة هذه البطاقة بالفعل.",
  redeemed: "استُبدلت جائزة هذه البطاقة بالفعل.",
  already_redeemed: "استُبدلت هذه الجائزة بالفعل.",
  issuer_browser: "افتح البطاقة على هاتف العميل. لا يمكن خدشها من متصفح الإصدار.",
  staff_session: "افتح البطاقة من متصفح العميل دون تسجيل دخول الموظف.",
  card_number_not_found: "لم نجد بطاقة بهذا الرقم. تحقّق منه أو امسح رمز الاستبدال.",
  ambiguous_card_number: "يتطابق الرقم مع أكثر من بطاقة. امسح رمز الاستبدال أو أدخل رمز الاستبدال الطويل.",
  not_found: "تعذر العثور على البطاقة. تحقق من الرمز وحاول مرة أخرى.",
  invalid_input: "تحقق من البيانات المدخلة وحاول مرة أخرى.",
  receipt_required: "أدخل رقم فاتورة الاستبدال من نقطة البيع.",
  receipt_conflict: "رقم الفاتورة أو المبلغ يتعارض مع عملية سابقة. تحقق من بيانات نقطة البيع.",
  purchase_required: "أدخل المبلغ المؤهل قبل تأكيد الاستبدال.",
  permission_denied: "هذا الحساب لا يملك صلاحية تنفيذ العملية.",
  authentication_required: "انتهت الجلسة. سجّل الدخول مجددًا.",
  account_unavailable: "الحساب غير متاح الآن.",
  rate_limited: "انتظر دقيقة ثم حاول مرة أخرى.",
};

export function scratchMessage(code: string) {
  return Object.hasOwn(labels, code) ? labels[code] : "تعذر إتمام الطلب. حاول مرة أخرى.";
}
