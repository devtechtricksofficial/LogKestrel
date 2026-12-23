import { type DemoStatus, describeCondition, type IncidentEvent, type Scenario } from '@logkestrel/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { LogOut, Moon, Sun, Zap } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { api, withParams } from '../lib/api.ts';
import { useDemo, useEventStream, useIncidents, useIsAdmin, useNow, useUser } from '../lib/hooks.ts';
import { incidentLink } from '../lib/links.ts';
import { menuItemClass, Popover } from './menu.tsx';
import { IconButton, useToast } from './ui.tsx';

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/logs', label: 'Logs' },
  { to: '/metrics', label: 'Metrics' },
  { to: '/alerts', label: 'Alerts' },
  { to: '/services', label: 'Services' },
];

export const Wordmark = () => (
  <span className="flex items-center gap-2 font-semibold text-base tracking-tight">
    <img src="/favicon.svg" alt="" className="size-6 rounded-[5px] dark:ring-1 dark:ring-line-strong" />
    LogKestrel
  </span>
);

export function ThemeToggle() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <IconButton
      label={`Switch to ${next} theme`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        localStorage.setItem('theme', next);
        setTheme(next);
      }}
    >
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </IconButton>
  );
}

const SCENARIO_COPY: Record<Scenario, { title: string; body: string }> = {
  'payments-timeout': {
    title: 'Card provider stops responding',
    body: 'Charges time out and checkout fails with them.',
  },
  'catalog-db': {
    title: 'Catalog runs out of database connections',
    body: 'Product pages return 503 and workers crash.',
  },
};

function OutageButton() {
  const demo = useDemo();
  const queryClient = useQueryClient();
  const toast = useToast();
  const start = useMutation({
    mutationFn: (scenario: Scenario) => api.post<DemoStatus>('/demo/outage', { scenario }),
    onSuccess: (status) => {
      queryClient.setQueryData(['demo'], status);
      toast({
        title: 'Outage started',
        body: 'Alerts usually fire within 30 seconds. Watch the overview or live tail.',
      });
    },
    onError: (error) => toast({ title: error.message, tone: 'error' }),
  });
  const endsAt = demo.data?.outage ? Date.parse(demo.data.outage.endsAt) : 0;
  const now = useNow(1_000, endsAt > 0);
  const secondsLeft = Math.ceil((endsAt - now) / 1_000);

  if (!demo.data?.enabled) return null;
  if (secondsLeft > 0) {
    return (
      <span className="flex h-9 items-center gap-2 whitespace-nowrap rounded-md bg-error-wash px-3 font-medium text-error-text tabular-nums">
        <Zap size={15} aria-hidden /> <span className="max-sm:sr-only">Simulated outage</span> {secondsLeft} s
      </span>
    );
  }
  return (
    <Popover
      label="Simulate an outage"
      className="w-80"
      trigger={
        <>
          <Zap size={15} aria-hidden /> <span className="max-md:hidden">Simulate an outage</span>
        </>
      }
    >
      {(close) =>
        (Object.keys(SCENARIO_COPY) as Scenario[]).map((scenario) => (
          <button
            key={scenario}
            type="button"
            className={menuItemClass}
            onClick={() => {
              start.mutate(scenario);
              close();
            }}
          >
            <span>
              <span className="block font-medium">{SCENARIO_COPY[scenario].title}</span>
              <span className="text-[13px] text-ink-2">{SCENARIO_COPY[scenario].body}</span>
            </span>
          </button>
        ))
      }
    </Popover>
  );
}

/** Keeps incident data fresh on every page and announces changes as they happen. */
function useIncidentAnnouncements() {
  const queryClient = useQueryClient();
  const toast = useToast();
  useEventStream<IncidentEvent>(withParams('/alerts/stream'), 'incident', ({ type, incident }) => {
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['rules'] });
    if (type === 'acknowledged') return;
    toast({
      title: type === 'opened' ? incident.ruleName : `Resolved: ${incident.ruleName}`,
      body: type === 'opened' ? describeCondition(incident.condition) : 'Back within its limit.',
      tone: type === 'opened' ? 'error' : 'good',
      action: type === 'opened' && (
        <Link to={incidentLink(incident)} className="font-medium underline underline-offset-4">
          Investigate
        </Link>
      ),
    });
  });
}

export function Shell() {
  useIncidentAnnouncements();
  const user = useUser().data;
  const isAdmin = useIsAdmin();
  const active = useIncidents().data?.filter((i) => i.status !== 'resolved').length ?? 0;
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSuccess: () => {
      queryClient.clear();
      window.location.assign('/');
    },
  });

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 border-b bg-surface">
        <div className="flex flex-wrap items-center gap-x-6 px-4 sm:px-6">
          <Link to="/" className="flex h-14 items-center">
            <Wordmark />
          </Link>
          <nav
            aria-label="Main"
            className="-mx-4 order-last flex w-[calc(100%+2rem)] overflow-x-auto px-2 lg:order-none lg:mx-0 lg:w-auto lg:px-0"
          >
            {NAV.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  clsx(
                    'flex items-center gap-1.5 border-b-2 px-3 pt-1 pb-2 font-medium lg:h-14 lg:py-0',
                    isActive ? 'border-ink text-ink' : 'border-transparent text-ink-2 hover:text-ink',
                  )
                }
              >
                {label}
                {to === '/alerts' && active > 0 && (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-error px-1.5 font-semibold text-white text-xs">
                    {active}
                    <span className="sr-only"> active</span>
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {isAdmin && <OutageButton />}
            <ThemeToggle />
            <IconButton
              label={`Sign out ${user?.name ?? ''}`}
              busy={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut size={17} />
            </IconButton>
          </div>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        <Outlet />
      </main>
    </div>
  );
}

/** Heading row shared by the pages. Filters go on the right, above everything they affect. */
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-semibold text-xl tracking-tight">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
