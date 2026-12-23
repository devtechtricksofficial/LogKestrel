import type { Level, Severity } from '@logkestrel/shared';
import clsx from 'clsx';
import { Check, CircleAlert, Copy, Flame, TriangleAlert, X } from 'lucide-react';
import {
  type ButtonHTMLAttributes,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';

/* ---------- Controls ---------- */

const BUTTON = {
  primary: 'bg-ink text-surface hover:opacity-85',
  secondary: 'border border-line-strong bg-surface hover:bg-hover',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink',
  danger: 'border border-line-strong bg-surface text-error-text hover:bg-error-wash',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTON;
  busy?: boolean;
};

export const buttonClass = (variant: keyof typeof BUTTON = 'secondary', className?: string) =>
  clsx(
    'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
    BUTTON[variant],
    className,
  );

export function Button({ variant = 'secondary', busy, className, children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, className)}
    >
      {children}
    </button>
  );
}

export function IconButton({ label, className, ...props }: ButtonProps & { label: string }) {
  return (
    <Button
      variant="ghost"
      aria-label={label}
      title={label}
      className={clsx('w-9 !px-0', className)}
      {...props}
    />
  );
}

export const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-ink placeholder:text-ink-3 focus:outline-2 focus:outline-offset-0 focus:outline-ink';

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null | undefined;
  children: (props: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': boolean;
  }) => ReactNode;
}) {
  const id = useId();
  const note = error || hint;
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children({ id, 'aria-describedby': note ? `${id}-note` : undefined, 'aria-invalid': !!error })}
      {note && (
        <p id={`${id}-note`} className={clsx('text-[13px]', error ? 'text-error-text' : 'text-ink-2')}>
          {note}
        </p>
      )}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();
  return (
    <Button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1_500);
        } catch {
          toast({
            title: 'Your browser blocked copying. Select the text and copy it instead',
            tone: 'error',
          });
        }
      }}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

/* ---------- Dialog ---------- */

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] rounded-xl border bg-surface text-ink shadow-2xl"
    >
      <div className="flex items-center justify-between gap-4 pt-4 pr-3 pl-5">
        <h2 id={titleId} className="font-semibold text-lg">
          {title}
        </h2>
        <IconButton label="Close" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </div>
      <div className="px-5 pt-3 pb-5">{children}</div>
    </dialog>
  );
}

export function ConfirmDialog({
  title,
  body,
  action,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  action: string;
  busy: boolean;
  error?: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="text-ink-2">{body}</p>
      {error && <InlineError error={error} />}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" busy={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------- Status marks ---------- */

export const LEVEL_FILL: Record<Level, string> = {
  debug: 'bg-debug',
  info: 'bg-info',
  warn: 'bg-warn',
  error: 'bg-error',
  fatal: 'bg-error',
};
const LEVEL_TEXT: Record<Level, string> = {
  debug: 'text-ink-3',
  info: 'text-ink-2',
  warn: 'text-warn-text',
  error: 'text-error-text',
  fatal: 'text-error-text font-bold',
};

export const LevelText = ({ level }: { level: Level }) => <span className={LEVEL_TEXT[level]}>{level}</span>;

export function SeverityIcon({ severity, resolved }: { severity: Severity; resolved?: boolean }) {
  if (resolved) return <Check size={18} className="shrink-0 text-good-text" aria-hidden />;
  return severity === 'critical' ? (
    <Flame size={18} className="shrink-0 text-error-text" aria-hidden />
  ) : (
    <TriangleAlert size={18} className="shrink-0 text-warn-text" aria-hidden />
  );
}

/* ---------- Page states ---------- */

export function InlineError({ error }: { error: Error }) {
  return (
    <p role="alert" className="mt-3 flex items-start gap-2 text-error-text">
      <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
      {error.message}.
    </p>
  );
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div role="alert" className="grid justify-items-center gap-3 px-6 py-14 text-center">
      <CircleAlert className="text-error-text" aria-hidden />
      <p className="max-w-[46ch]">{error.message}.</p>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 px-6 py-14 text-center">
      <p className="font-semibold text-base">{title}</p>
      <div className="max-w-[46ch] text-ink-2">{children}</div>
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={clsx('animate-pulse rounded-md bg-hover', className)} />
);

export function Panel({
  title,
  action,
  className,
  children,
}: {
  title?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={clsx('min-w-0 rounded-lg border bg-surface', className)}>
      {title && (
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pt-2">
          <h2 className="font-semibold text-[15px]">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

/* ---------- Toasts ---------- */

interface Toast {
  title: string;
  body?: string;
  tone?: 'error' | 'good' | 'neutral';
  action?: ReactNode;
}
const ToastContext = createContext<(toast: Toast) => void>(() => {});
export const useToast = () => useContext(ToastContext);

const TOAST_TONE = { error: 'bg-error', good: 'bg-good', neutral: 'bg-info' };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<(Toast & { id: number })[]>([]);
  const nextId = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (toast: Toast) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-2), { ...toast, id }]);
      setTimeout(() => dismiss(id), 8_000);
    },
    [dismiss],
  );
  return (
    <ToastContext value={useMemo(() => push, [push])}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 grid w-[min(24rem,calc(100vw-2rem))] gap-2"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex animate-[rise_0.2s_ease-out] gap-3 rounded-lg border bg-surface p-3 shadow-xl"
          >
            <span className={clsx('w-1 shrink-0 rounded-full', TOAST_TONE[t.tone ?? 'neutral'])} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{t.title}</p>
              {t.body && <p className="text-ink-2">{t.body}</p>}
              {t.action && <div className="mt-1.5">{t.action}</div>}
            </div>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => dismiss(t.id)}
              className="h-6 text-ink-3 hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
