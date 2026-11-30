const DEFAULT_STORE_NAME = "متجر تجريبي";

export function getStoreName(value: string | undefined): string {
  return value?.trim() || DEFAULT_STORE_NAME;
}
