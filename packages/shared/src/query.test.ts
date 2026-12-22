import { expect, test } from 'vitest';
import { addTerm, formatQuery, parseQuery, toggleValue } from './query.ts';

test('parses fields, attributes, negation and phrases', () => {
  const { terms, errors } = parseQuery('level:error,fatal -host:web-2 @status:502 "card declined" retry');
  expect(errors).toEqual([]);
  expect(terms).toEqual([
    { type: 'field', field: 'level', values: ['error', 'fatal'], negate: false },
    { type: 'field', field: 'host', values: ['web-2'], negate: true },
    { type: 'attribute', key: 'status', values: ['502'], negate: false },
    { type: 'text', value: 'card declined', negate: false },
    { type: 'text', value: 'retry', negate: false },
  ]);
});

test('expands level comparisons', () => {
  expect(parseQuery('level:>=warn').terms[0]).toMatchObject({ values: ['warn', 'error', 'fatal'] });
  expect(parseQuery('level:>warn').terms[0]).toMatchObject({ values: ['error', 'fatal'] });
});

test('reports mistakes instead of silently matching everything', () => {
  expect(parseQuery('level:eror').errors[0]).toContain('Unknown level "eror"');
  expect(parseQuery('level:>fatal').errors).toHaveLength(1);
  expect(parseQuery('service:').errors[0]).toContain('Add a value');
});

test('treats unknown prefixes such as URLs as text', () => {
  expect(parseQuery('https://api.test/x').terms).toEqual([
    { type: 'text', value: 'https://api.test/x', negate: false },
  ]);
});

test('formatting round-trips', () => {
  for (const q of [
    'level:error -service:web',
    '"a b" @region:"eu west"',
    '-"x y" trace:abc',
    '"https://api.test/x"',
    '"-dash"',
  ]) {
    const { terms } = parseQuery(q);
    expect(parseQuery(formatQuery(terms)).terms).toEqual(terms);
  }
});

test('toggleValue edits only its own field', () => {
  const added = toggleValue('"boom" level:error', 'level', 'warn');
  expect(added).toBe('level:error,warn boom');
  expect(toggleValue(toggleValue(added, 'level', 'warn'), 'level', 'error')).toBe('boom');
});

test('addTerm does not duplicate', () => {
  const term = { type: 'field', field: 'trace', values: ['t1'], negate: false } as const;
  expect(addTerm(addTerm('', { ...term, values: ['t1'] }), { ...term, values: ['t1'] })).toBe('trace:t1');
});
