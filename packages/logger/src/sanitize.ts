export type AttributeValue = string | number | boolean | null;

export const MAX_MESSAGE = 8_000;
const MAX_VALUE = 4_000;
const MAX_KEY = 64;

export const truncate = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

function toValue(value: unknown): AttributeValue | undefined {
  switch (typeof value) {
    case 'string':
      return truncate(value, MAX_VALUE);
    case 'boolean':
      return value;
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'bigint':
      return String(value);
    case 'object':
      if (value === null) return null;
      if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
      if (value instanceof Error) return truncate(`${value.name}: ${value.message}`, MAX_VALUE);
      try {
        return truncate(JSON.stringify(value) ?? String(value), MAX_VALUE);
      } catch {
        return '[unserializable]'; // circular, or a throwing toJSON
      }
    default:
      return undefined; // undefined, functions and symbols carry nothing worth storing
  }
}

/** Makes any object acceptable to the API. One odd field must never cost you the whole batch. */
export function toAttributes(fields: Record<string, unknown>): Record<string, AttributeValue> {
  const out: Record<string, AttributeValue> = {};
  for (const [key, raw] of Object.entries(fields)) {
    const value = toValue(raw);
    if (value === undefined) continue;
    const clean = key.replace(/[^\w-]/g, '_');
    out[(/^[A-Za-z_]/.test(clean) ? clean : `_${clean}`).slice(0, MAX_KEY)] = value;
  }
  return out;
}
