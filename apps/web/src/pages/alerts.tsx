import { type AlertRule, describeCondition, formatConditionValue, type Incident } from '@logkestrel/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { RuleDialog } from '../components/rule-dialog.tsx';
import { PageHeader } from '../components/shell.tsx';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconButton,
  Panel,
  SeverityIcon,
  Skeleton,
  useToast,
} from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { formatAgo, formatDateTime, formatDuration } from '../lib/format.ts';
import { useIncidents, useIsAdmin, useTitle } from '../lib/hooks.ts';
import { incidentLink } from '../lib/links.ts';

function IncidentRow({ incident: i, isAdmin }: { incident: Incident; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const acknowledge = useMutation({
    mutationFn: () => api.post(`/alerts/incidents/${i.id}/acknowledge`),
    onError: (error) => toast({ title: error.message, tone: 'error' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['incidents'] }),
  });
  const active = i.status !== 'resolved';
  return (
    <li
      className={clsx(
        'flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-0',
        active && (i.severity === 'critical' ? 'bg-error-wash' : 'bg-sunken'),
      )}
    >
      <SeverityIcon severity={i.severity} resolved={!active} />
      <div className="min-w-0 flex-1 basis-64">
        <p>
          <Link to={incidentLink(i)} className="font-semibold underline-offset-4 hover:underline">
            {i.ruleName}
          </Link>
          <span className="text-ink-2"> ({i.severity})</span>
        </p>
        <p className="text-ink-2">{describeCondition(i.condition)}</p>
      </div>
      <p className="w-52 text-ink-2">
        {active ? (
          <>
            <span className="font-medium text-ink">{formatConditionValue(i.condition, i.value)} now</span>
            <span className="block text-[13px]">Started {formatAgo(i.openedAt)}</span>
          </>
        ) : (
          <>
            Peaked at {formatConditionValue(i.condition, i.peakValue)}
            <span className="block text-[13px]">
              {formatDateTime(i.openedAt)}, lasted{' '}
              {formatDuration(Date.parse(i.resolvedAt ?? i.openedAt) - Date.parse(i.openedAt))}
            </span>
          </>
        )}
      </p>
      <div className="flex text-[13px] text-ink-2 sm:w-40 sm:justify-end sm:text-right">
        {i.status === 'open' && isAdmin ? (
          <Button busy={acknowledge.isPending} onClick={() => acknowledge.mutate()}>
            Acknowledge
          </Button>
        ) : (
          i.acknowledgedBy && `Acknowledged by ${i.acknowledgedBy}`
        )}
      </div>
    </li>
  );
}

function RuleRow({
  rule,
  isAdmin,
  onEdit,
  onDelete,
}: {
  rule: AlertRule;
  isAdmin: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const toggle = useMutation({
    mutationFn: ({ name, severity, condition, enabled }: AlertRule) =>
      api.put(`/alerts/rules/${rule.id}`, { name, severity, condition, enabled: !enabled }),
    onError: (error) => toast({ title: error.message, tone: 'error' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['rules'] }),
  });
  const on = toggle.isPending ? !rule.enabled : rule.enabled;
  return (
    <li className="flex items-center gap-4 border-b px-4 py-3 last:border-0">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${rule.name} is active`}
        disabled={!isAdmin || toggle.isPending}
        onClick={() => toggle.mutate(rule)}
        className={clsx(
          'relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60',
          on ? 'bg-ink' : 'bg-line-strong',
        )}
      >
        <span
          className={clsx(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-surface transition-transform',
            on && 'translate-x-4',
          )}
        />
      </button>
      <div className={clsx('min-w-0 flex-1', !on && 'opacity-60')}>
        <p className="font-semibold">{rule.name}</p>
        <p className="break-words text-ink-2">{describeCondition(rule.condition)}</p>
      </div>
      <span className="text-[13px] text-ink-2 max-sm:hidden">
        {!on ? 'Paused' : rule.firing ? <span className="font-semibold text-error-text">Firing</span> : 'OK'}
      </span>
      {isAdmin && (
        <div className="flex">
          <IconButton label={`Edit ${rule.name}`} onClick={onEdit}>
            <Pencil size={16} />
          </IconButton>
          <IconButton label={`Delete ${rule.name}`} onClick={onDelete}>
            <Trash2 size={16} />
          </IconButton>
        </div>
      )}
    </li>
  );
}

export function AlertsPage() {
  useTitle('Alerts');
  const isAdmin = useIsAdmin();
  const queryClient = useQueryClient();
  const incidents = useIncidents();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api.get<AlertRule[]>('/alerts/rules') });
  const [editing, setEditing] = useState<AlertRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AlertRule | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/alerts/rules/${id}`),
    onSuccess: () => {
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: ['rules'] });
      void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    },
  });

  return (
    <div className="mx-auto grid w-full max-w-[1100px] gap-4 p-4 sm:p-6">
      <PageHeader title="Alerts">
        {isAdmin && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus size={16} aria-hidden /> New rule
          </Button>
        )}
      </PageHeader>

      <Panel title="Rules">
        {rules.error ? (
          <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />
        ) : !rules.data ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : rules.data.length === 0 ? (
          <EmptyState title="No rules yet">
            A rule watches your logs or metrics and opens an incident when a limit is crossed.
          </EmptyState>
        ) : (
          <ul className="mt-2 border-t">
            {rules.data.map((rule) => (
              <RuleRow
                key={rule.id}
                rule={rule}
                isAdmin={isAdmin}
                onEdit={() => setEditing(rule)}
                onDelete={() => setDeleting(rule)}
              />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Incidents">
        {incidents.error ? (
          <ErrorState error={incidents.error} onRetry={() => void incidents.refetch()} />
        ) : !incidents.data ? (
          <div className="p-4">
            <Skeleton className="h-40" />
          </div>
        ) : incidents.data.length === 0 ? (
          <EmptyState title="No incidents yet">
            When a rule crosses its limit, it shows up here and closes by itself on recovery.
          </EmptyState>
        ) : (
          <ul className="mt-2 border-t">
            {incidents.data.map((incident) => (
              <IncidentRow key={incident.id} incident={incident} isAdmin={isAdmin} />
            ))}
          </ul>
        )}
      </Panel>

      {editing && <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`Delete "${deleting.name}"?`}
          body="Its incident history is deleted too. To stop alerts but keep the history, pause the rule instead."
          action="Delete rule"
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate(deleting.id)}
          onClose={() => {
            remove.reset();
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}
