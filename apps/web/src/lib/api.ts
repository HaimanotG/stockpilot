export class ApiError extends Error {
  status: number;
  issues?: Array<{ path: string; message: string }>;

  constructor(message: string, status: number, issues?: Array<{ path: string; message: string }>) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

export type RequestOptions = {
  /**
   * Redirect to /login when the API answers 401. Defaults to true; disable it for
   * calls where an unauthenticated response is expected (e.g. probing /auth/me).
   */
  redirectOnUnauthorized?: boolean;
};

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const response = await fetch(`/api/backend${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const { redirectOnUnauthorized = true } = options;
  // Never reload while already on /login: the 401 is the expected "no session"
  // answer there, and reloading the page would re-trigger the session probe.
  if (
    response.status === 401 &&
    redirectOnUnauthorized &&
    typeof window !== 'undefined' &&
    window.location.pathname !== '/login'
  ) {
    window.location.href = '/login';
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { message?: string | string[]; issues?: Array<{ path: string; message: string }> }
      | null;
    const message = Array.isArray(payload?.message)
      ? payload?.message.join(', ')
      : payload?.message ?? `Request failed (${response.status})`;
    throw new ApiError(message ?? `Request failed (${response.status})`, response.status, payload?.issues);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, undefined, options),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};
