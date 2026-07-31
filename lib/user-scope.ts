export const USER_SCOPE_HEADER = "x-trade-record-user-scope";
export const USER_EMAIL_HEADER = "x-trade-record-user-email";
export const USER_NAME_HEADER = "x-trade-record-user-name";

export type UserDataScope = {
  key: string;
  legacy: boolean;
  prefix: string;
  settingsId: string;
};

export function userDataScope(request: Request): UserDataScope {
  const header = request.headers.get(USER_SCOPE_HEADER)?.trim();
  const hostname = new URL(request.url).hostname;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "trade-record.internal";
  if (!header && !local) throw new Error("Authenticated user scope is missing.");
  const key = header || "legacy";
  if (key === "legacy") return { key, legacy: true, prefix: "", settingsId: "default" };
  if (!/^usr:[A-Za-z0-9_-]{12,32}:$/.test(key)) throw new Error("Invalid authenticated user scope.");
  return { key, legacy: false, prefix: key, settingsId: `${key}default` };
}

export function ownsScopedValue(scope: UserDataScope, value: string | null | undefined): boolean {
  if (!value) return false;
  return scope.legacy ? !value.startsWith("usr:") : value.startsWith(scope.prefix);
}

export function scopedValue(scope: UserDataScope, value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error("A scoped identifier is required.");
  if (ownsScopedValue(scope, normalized)) return normalized;
  if (normalized.startsWith("usr:")) throw new Error("This record belongs to another account.");
  return scope.legacy ? normalized : `${scope.prefix}${normalized}`;
}

export function requireOwnedValue(scope: UserDataScope, value: string): string {
  if (!ownsScopedValue(scope, value)) throw new Error("This record does not belong to the signed-in account.");
  return value;
}

export function scopedTicker(scope: UserDataScope, ticker: string): string {
  return scopedValue(scope, ticker.trim().toUpperCase());
}

export function displayTicker(scope: UserDataScope, storedTicker: string): string {
  return scope.legacy ? storedTicker : storedTicker.startsWith(scope.prefix) ? storedTicker.slice(scope.prefix.length) : storedTicker;
}

export function scopedJournalDate(scope: UserDataScope, date: string): string {
  return scopedValue(scope, date);
}

export function displayJournalDate(scope: UserDataScope, storedDate: string): string {
  return scope.legacy ? storedDate : storedDate.startsWith(scope.prefix) ? storedDate.slice(scope.prefix.length) : storedDate;
}
