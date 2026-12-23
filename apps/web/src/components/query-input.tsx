import { parseQuery } from '@logkestrel/shared';
import { Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

const EXAMPLES = [
  ['level:>=warn', 'Warnings and worse'],
  ['service:payments,checkout', 'Either service'],
  ['"timed out"', 'Exact phrase in the message'],
  ['-host:catalog-1', 'Everything except one host'],
  ['@status:502', 'An attribute has this value'],
] as const;

/** Runs on Enter. Facets and clicks elsewhere edit the same text, so there is only one place to look. */
export function QueryInput({ value, onSubmit }: { value: string; onSubmit: (q: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, dialog');
      if (e.key === '/' && !typing) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const errors = parseQuery(draft).errors;
  const submit = (q: string) => {
    setDraft(q);
    if (parseQuery(q).errors.length === 0) {
      onSubmit(q.trim());
      input.current?.blur();
    }
  };

  return (
    <search className="relative min-w-0 flex-1 max-sm:basis-full">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <Search size={16} className="absolute top-2.5 left-3 text-ink-3" aria-hidden />
        <input
          ref={input}
          aria-label="Search logs"
          aria-describedby={errors.length ? `${id}-error` : undefined}
          aria-invalid={errors.length > 0}
          placeholder="Search messages, or filter with level: service: host: trace: @attribute:"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') input.current?.blur();
          }}
          className="h-9 w-full rounded-md border border-line-strong bg-surface pr-10 pl-9 font-mono text-[13px] placeholder:font-sans placeholder:text-ink-3 focus:outline-2 focus:outline-offset-0 focus:outline-ink"
        />
        {draft ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => submit('')}
            className="absolute top-0 right-0 grid h-9 w-9 place-items-center text-ink-3 hover:text-ink"
          >
            <X size={16} />
          </button>
        ) : (
          <kbd className="absolute top-2 right-2.5 rounded border px-1.5 text-ink-3 text-xs max-sm:hidden">
            /
          </kbd>
        )}
      </form>
      {errors.length > 0 && (
        <p id={`${id}-error`} role="alert" className="pt-1.5 text-[13px] text-error-text">
          {errors[0]}.
        </p>
      )}
      {focused && !draft && (
        <ul className="absolute top-10 left-0 z-30 w-full max-w-lg rounded-lg border bg-surface p-1.5 shadow-xl">
          {EXAMPLES.map(([example, meaning]) => (
            <li key={example}>
              <button
                type="button"
                tabIndex={-1}
                // Keep focus in the input, or the list would close before the click lands.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => submit(example)}
                className="flex w-full items-baseline gap-4 rounded-md px-2.5 py-1.5 text-left hover:bg-hover"
              >
                <code className="w-52 shrink-0 font-mono text-[13px]">{example}</code>
                <span className="text-ink-2">{meaning}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </search>
  );
}
