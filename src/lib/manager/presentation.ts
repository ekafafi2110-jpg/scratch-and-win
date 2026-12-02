export const storeTimeZone = "Asia/Amman";
const dateKey = new Intl.DateTimeFormat("sv-SE", { timeZone: storeTimeZone });
const timeLabel = new Intl.DateTimeFormat("ar-JO", {
  timeZone: storeTimeZone, dateStyle: "medium", timeStyle: "short",
});
const jod = new Intl.NumberFormat("ar-JO", {
  style: "currency", currency: "JOD", minimumFractionDigits: 3, maximumFractionDigits: 3,
});
export const localToday = () => dateKey.format(new Date());
export const displayTime = (value: string | null) => value ? timeLabel.format(new Date(value)) : "—";
export const money = (fils: number | null) => fils === null ? "—" : jod.format(fils / 1000);
export const cardStates = { issued: "غير مستعملة", revealed: "قائمة", redeemed: "مستعملة", expired: "منتهية" };
export type CardState = keyof typeof cardStates;

// Decimal input is normalized to storage units without binary floating-point rounding.
export function decimalUnits(value: string, digits: number) {
  const parts = value.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace("٫", ".").match(/^(\d+)(?:\.(\d+))?$/);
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
