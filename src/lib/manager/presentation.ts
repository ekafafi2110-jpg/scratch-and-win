export const storeTimeZone = "Asia/Amman";
const dateKey = new Intl.DateTimeFormat("sv-SE", { timeZone: storeTimeZone });
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: storeTimeZone, day: "2-digit", month: "2-digit", year: "numeric",
});
const clockLabel = new Intl.DateTimeFormat("en-GB", {
  timeZone: storeTimeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const numbers = new Intl.NumberFormat("en-GB");
const amounts = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const percentages = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 2 });
export const currencyLabel = "د.أ";
export const localToday = () => dateKey.format(new Date());
export const displayDate = (value: string) => dateLabel.format(new Date(value));
export const displayTime = (value: string | null) =>
  value ? `${displayDate(value)} ${clockLabel.format(new Date(value))}` : "—";
export const displayNumber = (value: number) => numbers.format(value);
export const displayPercent = (value: number) => percentages.format(value / 100);
export const money = (fils: number | null) => fils === null ? "—" : `${amounts.format(fils / 1000)} ${currencyLabel}`;

export function campaignPeriod(startsAt: string | null, endsAt: string | null) {
  return `من ${startsAt ? displayTime(startsAt) : "وقت النشر"} إلى ${endsAt ? displayTime(endsAt) : "أجل مفتوح"} (بتوقيت عمّان)`;
}
export const cardStates = { issued: "غير مستعملة", revealed: "قائمة", redeemed: "مستعملة", expired: "منتهية" };
export type CardState = keyof typeof cardStates;

// Decimal input is normalized to storage units without binary floating-point rounding.
export const asciiDigits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15));

export function decimalUnits(value: string, digits: number) {
  const parts = asciiDigits(value.trim()).replace("٫", ".").match(/^(\d+)(?:\.(\d+))?$/);
  if (!parts || (parts[2]?.length ?? 0) > digits) return Number.NaN;
  return Number(parts[1] + (parts[2] ?? "").padEnd(digits, "0"));
}

export function showUnits(amount: number, digits: number) {
  return Number.isFinite(amount) ? (amount / (10 ** digits)).toFixed(digits) : "";
}

// Six decimal places in hours preserve every whole second when converted back.
export function showHours(seconds: number) {
  return Number.isFinite(seconds) ? String(Number((seconds / 3600).toFixed(6))) : "";
}

export function parseHours(value: string) {
  const seconds = Math.round(decimalUnits(value, 6) * 3600 / 1_000_000);
  return seconds >= 1 && seconds <= 2_147_483_647 ? seconds : Number.NaN;
}
