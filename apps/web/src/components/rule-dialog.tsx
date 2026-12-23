import {
  type AlertCondition,
  type AlertRule,
  AlertRuleInput,
  conditionUnit,
  formatConditionValue,
  METRIC_META,
  METRICS,
  type MetricName,
  parseQuery,
  type Severity,
} from '@logkestrel/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useDeferredValue, useState } from 'react';
import { api } from '../lib/api.ts';
import { useServices } from '../lib/hooks.ts';
import { Button, Dialog, Field, InlineError, inputClass } from './ui.tsx';

const KINDS = [
  { kind: 'log_count', label: 'Matching logs' },
  { kind: 'error_rate', label: 'Error rate' },
  { kind: 'metric', label: 'Metric' },
] as const;

/** Shows what the condition measures at this moment, so the limit is a choice and not a guess. */
function Preview({ condition }: { condition: AlertCondition }) {
  // The limit doesn't affect the measurement, so typing in it shouldn't cause requests.
  const measured = useDeferredValue({ ...condition, threshold: 0 });
  const valid = AlertRuleInput.shape.condition.safeParse(measured).success;
  const { data, isPlaceholderData } = useQuery({
    queryKey: ['preview', measured],
    queryFn: () => api.post<{ value: number | null }>('/alerts/preview', measured),
    enabled: valid,
    placeholderData: keepPreviousData,
  });
  const firing = data?.value != null && data.value > condition.threshold;
  return (
    <p
      aria-live="polite"
      className={clsx('min-h-10 rounded-md bg-sunken px-3 py-2.5', isPlaceholderData && 'opacity-60')}
    >
      {!valid || !data ? (
        <span className="text-ink-2">The current value appears here.</span>
      ) : data.value === null ? (
        <span className="text-ink-2">Not enough data in this window to measure yet.</span>
      ) : (
        <>
          Right now: <strong>{formatConditionValue(condition, data.value)}</strong>.{' '}
          <span className={firing ? 'text-error-text' : 'text-ink-2'}>
            {firing ? 'This rule would fire immediately.' : 'This rule would stay quiet.'}
          </span>
        </>
      )}
    </p>
  );
}

export function RuleDialog({ rule, onClose }: { rule: AlertRule | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const services = useServices();
  const initial = rule?.condition;
  const [name, setName] = useState(rule?.name ?? '');
  const [severity, setSeverity] = useState<Severity>(rule?.severity ?? 'warning');
  const [kind, setKind] = useState<AlertCondition['kind']>(initial?.kind ?? 'log_count');
  const [query, setQuery] = useState(initial?.kind === 'log_count' ? initial.query : 'level:error');
  const [metric, setMetric] = useState<MetricName>(initial?.kind === 'metric' ? initial.metric : 'latency');
  const [service, setService] = useState(
    initial && initial.kind !== 'log_count' ? (initial.service ?? '') : '',
  );
  const [threshold, setThreshold] = useState(String(initial?.threshold ?? 10));
  const [windowMinutes, setWindowMinutes] = useState(initial?.windowMinutes ?? 5);

  const limit = threshold.trim() === '' ? Number.NaN : Number(threshold);
  const shared = { threshold: limit, windowMinutes };
  const condition: AlertCondition =
    kind === 'log_count'
      ? { kind, query, ...shared }
      : kind === 'error_rate'
        ? { kind, service: service || null, ...shared }
        : { kind, metric, service: service || null, ...shared };
  const parsed = AlertRuleInput.safeParse({ name, severity, enabled: rule?.enabled ?? true, condition });
  const thresholdOk =
    Number.isFinite(limit) &&
    limit >= 0 &&
    (kind !== 'log_count' || Number.isInteger(limit)) &&
    (kind !== 'error_rate' || limit <= 100);

  const save = useMutation({
    mutationFn: (input: AlertRuleInput) =>
      rule ? api.put(`/alerts/rules/${rule.id}`, input) : api.post('/alerts/rules', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
      onClose();
    },
  });

  return (
    <Dialog title={rule ? 'Edit rule' : 'New rule'} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed.success) save.mutate(parsed.data);
        }}
      >
        <Field label="Name" hint="Shown in alerts, so say what is wrong.">
          {(p) => (
            <input
              {...p}
              required
              maxLength={120}
              placeholder="Checkout is failing"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>

        <fieldset>
          <legend className="mb-1.5 font-medium">Watch</legend>
          <div className="grid grid-cols-3 gap-1 rounded-md bg-sunken p-1">
            {KINDS.map((k) => (
              <label
                key={k.kind}
                className={clsx(
                  'cursor-pointer rounded px-2 py-1.5 text-center has-focus-visible:outline-2 has-focus-visible:outline-ink',
                  kind === k.kind
                    ? 'bg-surface font-medium shadow-sm ring-1 ring-line-strong'
                    : 'text-ink-2 hover:text-ink',
                )}
              >
                <input
                  type="radio"
                  name="kind"
                  className="sr-only"
                  checked={kind === k.kind}
                  onChange={() => setKind(k.kind)}
                />
                {k.label}
              </label>
            ))}
          </div>
        </fieldset>

        {kind === 'log_count' ? (
          <Field
            label="Logs matching"
            hint="Same syntax as the log search."
            error={parseQuery(query).errors[0]}
          >
            {(p) => (
              <input
                {...p}
                spellCheck={false}
                className={clsx(inputClass, 'font-mono text-[13px]')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {kind === 'metric' && (
              <Field label="Metric">
                {(p) => (
                  <select
                    {...p}
                    className={inputClass}
                    value={metric}
                    onChange={(e) => setMetric(e.target.value as MetricName)}
                  >
                    {METRICS.map((m) => (
                      <option key={m} value={m}>
                        {METRIC_META[m].label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Field label="Service">
              {(p) => (
                <select
                  {...p}
                  className={inputClass}
                  value={service}
                  onChange={(e) => setService(e.target.value)}
                >
                  <option value="">All services</option>
                  {services.data?.map((s) => (
                    <option key={s.id}>{s.name}</option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field
            label={`Fires above (${conditionUnit(condition)})`}
            error={thresholdOk ? null : 'Enter a valid limit.'}
          >
            {(p) => (
              <input
                {...p}
                type="number"
                min={0}
                step="any"
                required
                className={inputClass}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            )}
          </Field>
          <Field label="Measured over">
            {(p) => (
              <select
                {...p}
                className={inputClass}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(Number(e.target.value))}
              >
                {[...new Set([1, 2, 5, 10, 15, 30, 60, windowMinutes])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {m} min
                    </option>
                  ))}
              </select>
            )}
          </Field>
          <Field label="Severity">
            {(p) => (
              <select
                {...p}
                className={inputClass}
                value={severity}
                onChange={(e) => setSeverity(e.target.value as Severity)}
              >
                <option value="critical">Critical</option>
                <option value="warning">Warning</option>
              </select>
            )}
          </Field>
        </div>

        <Preview condition={condition} />
        {save.error && <InlineError error={save.error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!parsed.success}>
            {rule ? 'Save changes' : 'Create rule'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
