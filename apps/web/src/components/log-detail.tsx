import type { LogEntry, QueryTerm } from '@logkestrel/shared';
import { ListFilter, ListTree, X } from 'lucide-react';
import { Link } from 'react-router';
import { formatDateTime } from '../lib/format.ts';
import { traceLink } from '../lib/links.ts';
import { ExplainPanel } from './explain-panel.tsx';
import { Button, buttonClass, CopyButton, IconButton, LevelText } from './ui.tsx';

export function LogDetail({
  log,
  onClose,
  onFilter,
  onReplace,
  inTrace,
}: {
  log: LogEntry;
  onClose: () => void;
  onFilter: (term: QueryTerm) => void;
  onReplace: (q: string) => void;
  /** Already on the timeline, so don't offer to go there. */
  inTrace?: boolean;
}) {
  const field = (name: 'service' | 'host' | 'level', value: string) => ({
    name,
    value,
    term: { type: 'field', field: name, values: [value], negate: false } as QueryTerm,
  });
  const fields = [
    field('level', log.level),
    field('service', log.service),
    field('host', log.host),
    ...Object.entries(log.attributes).map(([key, value]) => ({
      name: `@${key}`,
      value: String(value),
      term: { type: 'attribute', key, values: [String(value)], negate: false } as QueryTerm,
    })),
  ];

  return (
    <aside
      aria-label="Log details"
      className="flex w-[26rem] shrink-0 animate-[rise_0.14s_ease-out] flex-col border-l bg-surface max-lg:fixed max-lg:inset-0 max-lg:z-40 max-lg:w-full"
    >
      <header className="flex items-center gap-2 border-b py-1.5 pr-2 pl-4">
        <span className="font-mono text-[13px]">
          <LevelText level={log.level} />
        </span>
        <time dateTime={log.timestamp} className="text-ink-2">
          {formatDateTime(log.timestamp, true)}
        </time>
        <IconButton label="Close details" className="ml-auto" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <pre className="whitespace-pre-wrap break-words rounded-md bg-sunken p-3 font-mono text-[12.5px] leading-relaxed">
          {log.message}
        </pre>
        <div className="mt-3 flex flex-wrap gap-2">
          {log.traceId && !inTrace && (
            <Link to={traceLink(log.traceId)} className={buttonClass('primary')}>
              <ListTree size={16} aria-hidden /> Follow this request
            </Link>
          )}
          {log.fingerprint && (
            <Button onClick={() => onReplace(`fingerprint:${log.fingerprint}`)}>
              <ListFilter size={16} aria-hidden /> Similar errors
            </Button>
          )}
          <CopyButton text={JSON.stringify(log, null, 2)} label="Copy JSON" />
        </div>
        {log.fingerprint && <ExplainPanel key={log.id} logId={log.id} />}
        <dl className="mt-5 border-t">
          {fields.map(({ name, value, term }) => (
            <div key={name} className="group flex items-start gap-3 border-b py-1.5 font-mono text-[12.5px]">
              <dt className="w-32 shrink-0 break-words text-ink-2">{name}</dt>
              <dd className="min-w-0 flex-1 break-words">{value}</dd>
              <button
                type="button"
                aria-label={`Only show logs where ${name} is ${value}`}
                title="Add to search"
                onClick={() => onFilter(term)}
                className="rounded p-0.5 text-ink-3 hover:bg-hover hover:text-ink"
              >
                <ListFilter size={15} />
              </button>
            </div>
          ))}
          {log.traceId && (
            <div className="flex gap-3 border-b py-1.5 font-mono text-[12.5px]">
              <dt className="w-32 shrink-0 text-ink-2">trace</dt>
              <dd className="min-w-0 flex-1 break-all">{log.traceId}</dd>
            </div>
          )}
        </dl>
      </div>
    </aside>
  );
}
