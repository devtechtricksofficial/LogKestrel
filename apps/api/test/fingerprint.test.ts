import { expect, test } from 'vitest';
import { fingerprint, messageTemplate } from '../src/modules/fingerprint.ts';

test('groups messages that differ only in ids, numbers and quoted values', () => {
  const a = 'Charge for ord_1a2b3c4d failed: card provider timed out after 10000 ms';
  const b = 'Charge for ord_99ff00aa failed: card provider timed out after 9500 ms';
  expect(fingerprint('payments', a)).toBe(fingerprint('payments', b));
  expect(messageTemplate("Unknown column 'foo' at 10.0.0.1")).toBe('Unknown column <str> at <n>');
});

test('keeps different errors, and different services, apart', () => {
  expect(fingerprint('payments', 'card declined')).not.toBe(fingerprint('payments', 'card expired'));
  expect(fingerprint('payments', 'timeout')).not.toBe(fingerprint('catalog', 'timeout'));
});

test('ignores stack traces, which vary by build', () => {
  expect(fingerprint('a', 'TypeError: x\n  at foo.ts:1')).toBe(
    fingerprint('a', 'TypeError: x\n  at foo.ts:9'),
  );
});
