/**
 * The search language used by the log explorer, live tail and alert rules.
 *
 *   level:error,fatal service:payments -host:web-2 @status:502 "card declined"
 *
 * Terms are ANDed, commas are OR, a leading "-" negates. The parser yields a
 * plain AST; the API turns that into either a MongoDB filter or an in-memory
 * predicate, so stored search and live tail always agree.
 */

const LEVEL_ORDER = ['debug', 'info', 'warn', 'error', 'fatal'];
export const QUERY_FIELDS = ['level', 'service', 'host', 'trace', 'fingerprint'] as const;
export type QueryField = (typeof QUERY_FIELDS)[number];

export type QueryTerm =
  | { type: 'text'; value: string; negate: boolean }
  | { type: 'field'; field: QueryField; values: string[]; negate: boolean }
  | { type: 'attribute'; key: string; values: string[]; negate: boolean };

export interface ParsedQuery {
  terms: QueryTerm[];
  errors: string[];
}

const TOKEN = /(-?)(?:(@?[A-Za-z_][\w-]*):((?:"[^"]*"|[^\s"])*)|"([^"]*)"|(\S+))/g;

function splitValues(raw: string): string[] {
  return (raw.match(/"[^"]*"|[^,]+/g) ?? []).map((v) => v.replace(/^"|"$/g, '')).filter(Boolean);
}

export function parseQuery(input: string): ParsedQuery {
  const terms: QueryTerm[] = [];
  const errors: string[] = [];

  for (const match of input.matchAll(TOKEN)) {
    const [, dash, key, rawValue, quoted, bare] = match;
    const negate = dash === '-';

    if (key === undefined) {
      const value = quoted ?? bare ?? '';
      if (value) terms.push({ type: 'text', value, negate });
      continue;
    }

    const isAttribute = key.startsWith('@');
    const field = key.toLowerCase() as QueryField;
    if (!isAttribute && !QUERY_FIELDS.includes(field)) {
      // "timeout:30" or "http://…" is far more likely to be message text than a typo'd field.
      terms.push({ type: 'text', value: `${key}:${(rawValue ?? '').replaceAll('"', '')}`, negate });
      continue;
    }

    let values = splitValues(rawValue ?? '');
    if (values.length === 0) {
      errors.push(`Add a value after ${key}:`);
      continue;
    }
    if (isAttribute) {
      terms.push({ type: 'attribute', key: key.slice(1), values, negate });
      continue;
    }
    if (field === 'level') {
      const floor = /^>=?(\w+)$/.exec(values[0] ?? '');
      if (floor) {
        const at = LEVEL_ORDER.indexOf((floor[1] ?? '').toLowerCase());
        const from = values[0]?.startsWith('>=') ? at : at + 1;
        values = at === -1 ? values : LEVEL_ORDER.slice(from);
      }
      values = values.map((v) => v.toLowerCase());
      const unknown = values.find((v) => !LEVEL_ORDER.includes(v));
      if (unknown || values.length === 0) {
        errors.push(`Unknown level "${unknown ?? rawValue}". Use ${LEVEL_ORDER.join(', ')}`);
        continue;
      }
    }
    terms.push({ type: 'field', field, values, negate });
  }
  return { terms, errors };
}

const quote = (v: string) => (/[\s,"]/.test(v) ? `"${v.replaceAll('"', '')}"` : v);

export function formatQuery(terms: QueryTerm[]): string {
  return terms
    .map((t) => {
      const dash = t.negate ? '-' : '';
      if (t.type === 'text')
        return `${dash}${/^[^\s":@-][^\s":]*$/.test(t.value) ? t.value : `"${t.value}"`}`;
      const key = t.type === 'field' ? t.field : `@${t.key}`;
      return `${dash}${key}:${t.values.map(quote).join(',')}`;
    })
    .join(' ');
}

/** Values currently selected for a field, ignoring negated terms. */
export function selectedValues(input: string, field: QueryField): string[] {
  return parseQuery(input).terms.flatMap((t) =>
    t.type === 'field' && t.field === field && !t.negate ? t.values : [],
  );
}

/** Adds or removes one value of a field, leaving the rest of the query alone. */
export function toggleValue(input: string, field: QueryField, value: string): string {
  const { terms } = parseQuery(input);
  const current = selectedValues(input, field);
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  const rest = terms.filter((t) => !(t.type === 'field' && t.field === field && !t.negate));
  return formatQuery(next.length ? [{ type: 'field', field, values: next, negate: false }, ...rest] : rest);
}

/** Appends a term unless the query already contains it. */
export function addTerm(input: string, term: QueryTerm): string {
  const { terms } = parseQuery(input);
  const text = formatQuery([term]);
  return terms.some((t) => formatQuery([t]) === text) ? input : formatQuery([...terms, term]);
}
