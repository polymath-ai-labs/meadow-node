import { installView } from "./display.js";

/** Field names that hold a credential, hidden wherever they appear in a response. */
export const CREDENTIAL_FIELDS = ["secret", "webhook_secret", "private_key", "password", "credentials"] as const;

/**
 * Makes the named fields of a response non-enumerable, so `JSON.stringify`,
 * `console.log` and `util.inspect` leave them out, while `obj.secret` still
 * reads them. `lengthOnly` fields print as their length. Credential fields
 * are hidden at any depth. Returns the same object.
 */
export function protect<T>(value: T, hidden: readonly string[] = [], lengthOnly: readonly string[] = []): T {
  if (typeof value !== "object" || value === null) return value;
  hideDeep(value as Record<string, unknown>, new WeakSet());
  const obj = value as Record<string, unknown>;
  const shown: string[] = [];
  for (const name of [...hidden, ...lengthOnly]) {
    if (Object.prototype.hasOwnProperty.call(obj, name)) {
      hide(obj, name);
      shown.push(name);
    }
  }
  const lengths = new Set(lengthOnly);
  const all = new Set<string>([...shown, ...hiddenNames(obj)]);
  if (all.size > 0) {
    installView(obj, () => {
      const view: Record<string, unknown> = { ...obj };
      for (const name of all) {
        const raw = obj[name];
        view[name] = lengths.has(name) && typeof raw === "string" ? `[${raw.length} characters]` : "[redacted]";
      }
      return view;
    });
  }
  return value;
}

function hide(obj: Record<string, unknown>, name: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(obj, name);
  if (descriptor === undefined || !descriptor.enumerable) return;
  Object.defineProperty(obj, name, { value: obj[name], enumerable: false, writable: true, configurable: true });
}

function hiddenNames(obj: Record<string, unknown>): string[] {
  return CREDENTIAL_FIELDS.filter((name) => {
    const d = Object.getOwnPropertyDescriptor(obj, name);
    return d !== undefined && !d.enumerable;
  });
}

function hideDeep(obj: Record<string, unknown>, seen: WeakSet<object>): void {
  if (seen.has(obj)) return;
  seen.add(obj);
  for (const name of CREDENTIAL_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(obj, name)) hide(obj, name);
  }
  for (const key of Object.keys(obj)) {
    const child = obj[key];
    if (typeof child === "object" && child !== null) {
      if (Array.isArray(child)) {
        for (const item of child) if (typeof item === "object" && item !== null) protect(item);
      } else {
        protect(child);
      }
    }
  }
}
