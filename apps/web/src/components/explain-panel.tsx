import type { Explanation, ExplanationStatus } from '@logkestrel/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Sparkles } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { api, postStream, RequestError } from '../lib/api.ts';
import { formatAgo } from '../lib/format.ts';
import { Button, InlineError } from './ui.tsx';

/** `code` spans only. Everything stays text, so nothing a log or the model says can become markup. */
const inline = (text: string): ReactNode =>
  text.split(/`([^`]+)`/g).map((part, i) =>
    i % 2 ? (
      <code key={`${i}-${part}`} className="rounded bg-hover px-1 font-mono text-[12.5px]">
        {part}
      </code>
    ) : (
      <Fragment key={`${i}-${part}`}>{part.replaceAll('**', '')}</Fragment>
    ),
  );

function Markdown({ text }: { text: string }) {
  return text
    .split('\n')
    .map((line, i) => ({ id: `line-${i}`, line: line.trim() }))
    .filter(({ line }) => line)
    .map(({ id, line }) => {
      if (line.startsWith('#')) {
        return (
          <h3 key={id} className="mt-3 font-semibold first:mt-0">
            {line.replace(/^#+\s*/, '')}
          </h3>
        );
      }
      const bullet = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
      return (
        <p key={id} className={bullet ? 'relative mt-1 pl-4' : 'mt-1'}>
          {bullet && <span className="absolute left-1">•</span>}
          {inline(bullet?.[1] ?? line)}
        </p>
      );
    });
}

export function ExplainPanel({ logId }: { logId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ['explanation', logId];
  const { data } = useQuery({
    queryKey,
    queryFn: () => api.get<ExplanationStatus>(`/logs/${logId}/explanation`),
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const busy = draft !== null;

  const explain = async (refresh: boolean) => {
    setDraft('');
    setError(null);
    try {
      let finished = false;
      for await (const { event, data } of postStream(`/logs/${logId}/explanation`, { refresh })) {
        if (event === 'delta') setDraft((d) => (d ?? '') + (data as { text: string }).text);
        if (event === 'failed') throw new Error((data as { message: string }).message);
        if (event === 'done') {
          finished = true;
          queryClient.setQueryData<ExplanationStatus>(queryKey, {
            enabled: true,
            latest: data as Explanation,
          });
        }
      }
      if (!finished)
        throw new Error('The connection was lost before the explanation was complete. Try again');
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e
          : new RequestError(0, 'offline', 'The connection was lost. Try again'),
      );
    } finally {
      setDraft(null);
    }
  };

  if (!data) return null;
  const { enabled, latest } = data;
  const text = draft ?? latest?.body;

  return (
    <section aria-label="Explanation" className="mt-5 rounded-md border p-3">
      {!text && !busy ? (
        <>
          <Button disabled={!enabled} onClick={() => void explain(false)}>
            <Sparkles size={16} aria-hidden /> Explain this error
          </Button>
          <p className="mt-2 text-[13px] text-ink-2">
            {enabled
              ? 'Sends this error and the related log lines to Claude, with common secrets masked.'
              : 'To turn this on, set ANTHROPIC_API_KEY on the server.'}
          </p>
        </>
      ) : (
        <>
          <div aria-live="polite" aria-busy={busy}>
            {text ? (
              <Markdown text={text} />
            ) : (
              <p className="flex items-center gap-2 text-ink-2">
                <LoaderCircle size={16} className="animate-spin" aria-hidden /> Reading the logs…
              </p>
            )}
          </div>
          {!busy && latest && (
            <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[13px] text-ink-2">
              <span>
                Written by AI {formatAgo(latest.createdAt)}
                {latest.logId !== logId && ', for another occurrence of this error'}. Check it before acting.
              </span>
              {enabled && (
                <button
                  type="button"
                  onClick={() => void explain(true)}
                  className="underline underline-offset-4 hover:text-ink"
                >
                  Explain again
                </button>
              )}
            </footer>
          )}
        </>
      )}
      {error && <InlineError error={error} />}
    </section>
  );
}
