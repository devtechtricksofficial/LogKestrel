import { type AttributeValue, parseQuery, type QueryField, type QueryTerm } from '@logkestrel/shared';
import type { Filter } from 'mongodb';
import type { LogDoc } from '../db/mongo.ts';
import { badRequest } from '../lib/errors.ts';

const COLUMN: Record<QueryField, keyof LogDoc> = {
  level: 'level',
  service: 'service',
  host: 'host',
  trace: 'traceId',
  fingerprint: 'fingerprint',
};

export function parseOrThrow(q: string): QueryTerm[] {
  const { terms, errors } = parseQuery(q);
  if (errors.length) throw badRequest(errors.join('. '));
  return terms;
}

/** Query values are text, attributes are typed: @status:502 should match both 502 and "502". */
function typedVariants(value: string): AttributeValue[] {
  const variants: AttributeValue[] = [value];
  if (value === 'true' || value === 'false') variants.push(value === 'true');
  if (value === 'null') variants.push(null);
  if (value.trim() && String(Number(value)) === value) variants.push(Number(value));
  return variants;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function toMongoFilter(terms: QueryTerm[]): Filter<LogDoc> {
  const clauses = terms.map((term): Filter<LogDoc> => {
    if (term.type === 'text') {
      const regex = { $regex: escapeRegex(term.value), $options: 'i' };
      return { message: term.negate ? { $not: regex } : regex } as Filter<LogDoc>;
    }
    const [path, values] =
      term.type === 'field'
        ? [COLUMN[term.field], term.values]
        : [`attributes.${term.key}`, term.values.flatMap(typedVariants)];
    return { [path]: term.negate ? { $nin: values } : { $in: values } } as Filter<LogDoc>;
  });
  return clauses.length ? { $and: clauses } : {};
}

/** The same semantics as toMongoFilter, for logs that are still in memory. */
export function toPredicate(terms: QueryTerm[]): (log: LogDoc) => boolean {
  const tests = terms.map((term) => {
    let test: (log: LogDoc) => boolean;
    if (term.type === 'text') {
      const needle = term.value.toLowerCase();
      test = (log) => log.message.toLowerCase().includes(needle);
    } else if (term.type === 'field') {
      const values = new Set<unknown>(term.values);
      const column = COLUMN[term.field];
      test = (log) => values.has(log[column]);
    } else {
      const values = new Set<unknown>(term.values.flatMap(typedVariants));
      const { key } = term;
      // MongoDB treats a missing field as null.
      test = (log) => values.has(log.attributes[key] ?? null);
    }
    return term.negate ? (log: LogDoc) => !test(log) : test;
  });
  return (log) => tests.every((test) => test(log));
}
