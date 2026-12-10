'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError, apiClient } from '@/lib/api';
import { Icon } from '@/components/icons';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next') || '/dashboard';

  const [email, setEmail] = useState('owner@northwindmart.com');
  const [password, setPassword] = useState('demo1234');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // If a valid session already exists, go straight to the target page.
  useEffect(() => {
    let cancelled = false;
    async function checkSession() {
      try {
        await apiClient.get('/auth/me', { redirectOnUnauthorized: false });
        if (!cancelled) {
          router.replace(next.startsWith('/') ? next : '/dashboard');
        }
      } catch {
        // No valid session; show the login form.
      }
    }
    checkSession();
    return () => {
      cancelled = true;
    };
  }, [router, next]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await apiClient.post('/auth/login', { email, password });
      router.replace(next.startsWith('/') ? next : '/dashboard');
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the API. Is it running?');
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-8 space-y-4">
      <label className="block">
        <span className="label mb-2 block">Email</span>
        <input
          className="input"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@shop.com"
        />
      </label>

      <label className="block">
        <span className="label mb-2 block">Password</span>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="••••••••"
        />
      </label>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-critical/25 bg-critical/[0.06] px-3 py-2.5 text-xs text-critical">
          <Icon name="alert" className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <button type="submit" className="btn btn-primary w-full" disabled={pending}>
        {pending ? (
          <>
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
            Opening the console…
          </>
        ) : (
          <>
            Enter the console
            <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </>
        )}
      </button>
    </form>
  );
}
