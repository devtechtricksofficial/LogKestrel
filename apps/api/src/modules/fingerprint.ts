import { createHash } from 'node:crypto';

/** Strips the parts of a message that vary per occurrence, so repeats group together. */
export function messageTemplate(message: string): string {
  return message
    .split('\n', 1)[0]!
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>')
    .replace(/(["'])(?:(?!\1).)*\1/g, '<str>')
    .replace(/\b(?=[\w-]*\d)[\w-]{6,}\b/g, '<id>')
    .replace(/\d+(?:\.\d+)*/g, '<n>');
}

export function fingerprint(service: string, message: string): string {
  return createHash('sha256')
    .update(`${service}\n${messageTemplate(message)}`)
    .digest('hex')
    .slice(0, 16);
}
