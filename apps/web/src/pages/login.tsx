import type { LoginBody, User } from '@logkestrel/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ThemeToggle, Wordmark } from '../components/shell.tsx';
import { Button, Field, InlineError, inputClass } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { useTitle } from '../lib/hooks.ts';

export function LoginPage() {
  useTitle('Sign in');
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const options = useQuery({
    queryKey: ['login-options'],
    queryFn: () => api.get<{ demoAccount: LoginBody | null }>('/auth/options'),
  });
  const login = useMutation({
    mutationFn: (body: LoginBody) => api.post<User>('/auth/login', body),
    onSuccess: (user) => queryClient.setQueryData(['me'], user),
  });
  const demo = options.data?.demoAccount;

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="fixed top-3 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm">
        <Wordmark />
        <form
          className="mt-5 grid gap-4 rounded-xl border bg-surface p-5"
          onSubmit={(e) => {
            e.preventDefault();
            login.mutate({ email, password });
          }}
        >
          <h1 className="font-semibold text-xl tracking-tight">Sign in</h1>
          <Field label="Email">
            {(p) => (
              <input
                {...p}
                type="email"
                autoComplete="username"
                required
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </Field>
          <Field label="Password">
            {(p) => (
              <input
                {...p}
                type="password"
                autoComplete="current-password"
                required
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </Field>
          {login.error && <InlineError error={login.error} />}
          <Button type="submit" variant="primary" busy={login.isPending}>
            Sign in
          </Button>
          {demo && (
            <Button busy={login.isPending} onClick={() => login.mutate(demo)}>
              Use the demo account
            </Button>
          )}
        </form>
      </div>
    </main>
  );
}
