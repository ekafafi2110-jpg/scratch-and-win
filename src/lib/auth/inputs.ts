export interface Credentials {
  username: string;
  password: string;
}

export interface PasswordChange {
  currentPassword: string;
  newPassword: string;
}

export interface StaffPatch {
  active?: boolean;
  canIssue?: boolean;
  canRedeem?: boolean;
}

export function normalizeUsername(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 128) return null;

  const username = value.normalize("NFKC").trim().toLowerCase();
  return /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]{2,31}$/u.test(username) ? username : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function isPassword(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && new TextEncoder().encode(value).length <= 72;
}

export function isNewPassword(value: unknown): value is string {
  return isPassword(value) && [...value].length >= 12;
}

export function parseUsername(value: unknown): string | null {
  return normalizeUsername(record(value)?.username);
}

export function parseCredentials(value: unknown): Credentials | null {
  const input = record(value);
  const username = normalizeUsername(input?.username);
  return username && isPassword(input?.password) ? { username, password: input.password } : null;
}

export function parsePasswordChange(value: unknown): PasswordChange | null {
  const input = record(value);
  if (!isPassword(input?.currentPassword) || !isNewPassword(input?.newPassword)) return null;
  if (input.currentPassword === input.newPassword) return null;
  return { currentPassword: input.currentPassword, newPassword: input.newPassword };
}

export function parseStaffPatch(value: unknown): StaffPatch | null {
  const input = record(value);
  if (!input) return null;

  const keys = Object.keys(input);
  const validFields = ["active", "canIssue", "canRedeem"];

  if (keys.length === 0 || keys.some((key) => !validFields.includes(key) || typeof input[key] !== "boolean")) {
    return null;
  }

  return input as StaffPatch;
}

export function isAccountId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
