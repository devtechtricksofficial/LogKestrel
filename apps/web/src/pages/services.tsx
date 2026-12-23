import type { ApiKey, CreatedApiKey, Service } from '@logkestrel/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '../components/shell.tsx';
import {
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  InlineError,
  inputClass,
  Panel,
  Skeleton,
} from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { formatAgo } from '../lib/format.ts';
import { useIsAdmin, useServices, useTitle } from '../lib/hooks.ts';
import { logsLink } from '../lib/links.ts';

function ServiceDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const create = useMutation({
    mutationFn: () => api.post('/services', { name, description }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      onClose();
    },
  });
  return (
    <Dialog title="New service" onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Name" hint="Lowercase letters, digits and hyphens. Logs are filed under this name.">
          {(p) => (
            <input
              {...p}
              required
              pattern="[a-z][a-z0-9\-]{1,62}"
              placeholder="billing-api"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="What it does (optional)">
          {(p) => (
            <input
              {...p}
              maxLength={200}
              className={inputClass}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
        </Field>
        {create.error && <InlineError error={create.error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create service
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function KeyDialog({ service, onClose }: { service: Service; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => api.post<CreatedApiKey>(`/services/${service.id}/keys`, { name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['services'] }),
  });

  if (create.data) {
    const { secret } = create.data;
    const example = `curl ${window.location.origin}/v1/logs \\
  -H "Authorization: Bearer ${secret}" \\
  -H "Content-Type: application/json" \\
  -d '{"logs":[{"level":"info","message":"Hello from ${service.name}"}]}'`;
    return (
      <Dialog title="Copy your key now" onClose={onClose}>
        <p className="text-ink-2">Only a hash is stored, so this is the one time the key is shown.</p>
        <div className="mt-3 flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md bg-sunken p-2.5 font-mono text-[13px]">
            {secret}
          </code>
          <CopyButton text={secret} />
        </div>
        <h3 className="mt-5 mb-1.5 font-medium">Send a first log</h3>
        <pre className="overflow-x-auto rounded-md bg-sunken p-3 font-mono text-[12.5px] leading-relaxed">
          {example}
        </pre>
        <div className="mt-3 flex justify-between">
          <CopyButton text={example} label="Copy command" />
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={`New key for ${service.name}`} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Key name" hint="Where it will be used, so you know which one to revoke later.">
          {(p) => (
            <input
              {...p}
              required
              maxLength={80}
              placeholder="production"
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        {create.error && <InlineError error={create.error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create key
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ServicesPage() {
  useTitle('Services');
  const isAdmin = useIsAdmin();
  const queryClient = useQueryClient();
  const { data, error, refetch } = useServices();
  const [creating, setCreating] = useState(false);
  const [keyFor, setKeyFor] = useState<Service | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/keys/${id}`),
    onSuccess: () => {
      setRevoking(null);
      void queryClient.invalidateQueries({ queryKey: ['services'] });
    },
  });

  return (
    <div className="mx-auto grid w-full max-w-[1100px] gap-4 p-4 sm:p-6">
      <PageHeader title="Services">
        {isAdmin && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus size={16} aria-hidden /> New service
          </Button>
        )}
      </PageHeader>
      <Panel>
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : !data ? (
          <div className="p-4">
            <Skeleton className="h-60" />
          </div>
        ) : data.length === 0 ? (
          <EmptyState title="No services yet">Create one, give it a key, and start sending logs.</EmptyState>
        ) : (
          <ul>
            {data.map((service) => (
              <li key={service.id} className="border-b px-4 py-3.5 last:border-0">
                <div className="flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={logsLink(`service:${service.name}`)}
                      className="font-semibold underline-offset-4 hover:underline"
                    >
                      {service.name}
                    </Link>
                    <p className="text-ink-2">{service.description || 'No description'}</p>
                  </div>
                  {isAdmin && (
                    <Button onClick={() => setKeyFor(service)}>
                      <KeyRound size={15} aria-hidden /> New key
                    </Button>
                  )}
                </div>
                {service.keys.length > 0 && (
                  <ul className="mt-2 grid gap-1">
                    {service.keys.map((key) => (
                      <li
                        key={key.id}
                        className="flex flex-wrap items-center gap-x-4 rounded-md bg-sunken py-1 pr-1 pl-3"
                      >
                        <span className="font-medium">{key.name}</span>
                        <code className="font-mono text-[13px] text-ink-2">{key.prefix}…</code>
                        <span className="text-[13px] text-ink-2">
                          {key.lastUsedAt ? `Last used ${formatAgo(key.lastUsedAt)}` : 'Never used'}
                        </span>
                        {isAdmin && (
                          <Button variant="ghost" className="ml-auto h-8" onClick={() => setRevoking(key)}>
                            Revoke
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {creating && <ServiceDialog onClose={() => setCreating(false)} />}
      {keyFor && <KeyDialog service={keyFor} onClose={() => setKeyFor(null)} />}
      {revoking && (
        <ConfirmDialog
          title={`Revoke "${revoking.name}"?`}
          body="Anything still using this key stops being able to send logs within 15 seconds. This can't be undone."
          action="Revoke key"
          busy={revoke.isPending}
          error={revoke.error}
          onConfirm={() => revoke.mutate(revoking.id)}
          onClose={() => {
            revoke.reset();
            setRevoking(null);
          }}
        />
      )}
    </div>
  );
}
