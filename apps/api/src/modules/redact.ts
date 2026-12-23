/**
 * Masks the usual secrets and personal data before logs leave this server.
 * A safety net, not a guarantee: patterns can't recognise every secret or every name.
 */
const RULES: [RegExp, string][] = [
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]'],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b(?:sk|pk|rk|tb|ghp|gho|ghs|xox[abp]|AKIA)[-_]?[A-Za-z0-9_-]{16,}/g, '[api key]'],
  [/(:\/\/[^\s:/@]+):[^\s@/]+@/g, '$1:[redacted]@'],
  [/\b(pass(?:word|wd)?|secret|token|api[-_]?key)(["']?\s*[:=]\s*["']?)[^\s"',;&]+/gi, '$1$2[redacted]'],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]'],
  // From 14 digits, because 13 is a timestamp in milliseconds.
  [/\b\d(?:[ -]?\d){13,18}\b/g, '[card number]'],
];

export const redact = (text: string) =>
  RULES.reduce((out, [pattern, mask]) => out.replace(pattern, mask), text);

/** Attributes whose name alone says the value is sensitive. */
export const isSensitiveKey = (key: string) =>
  /pass|secret|token|api[-_]?key|authorization|cookie/i.test(key);
