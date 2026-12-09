import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL || 'http://localhost:4000';

/** Server-side GET that forwards the session cookie to the NestJS API. */
export async function apiGet<T>(path: string): Promise<T> {
  const cookieStore = await cookies();
  const response = await fetch(`${API_INTERNAL_URL}/api${path}`, {
    headers: { cookie: cookieStore.toString() },
    cache: 'no-store',
  });

  if (response.status === 401) redirect('/login');
  if (!response.ok) {
    throw new Error(`API ${response.status} for ${path}`);
  }
  return (await response.json()) as T;
}
