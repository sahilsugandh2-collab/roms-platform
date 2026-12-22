export const API_BASE = '/api/v1';
const TOKEN_KEY = 'roms_token';

let activeOutletHeader: string | null = null;

/** The app shell calls this whenever the active outlet changes; sent as `x-outlet-id` on GET requests. */
export function setApiOutlet(outletId: string | null): void {
  activeOutletHeader = outletId;
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage disabled */
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  /** Do not send the selected-outlet header (used by public/auth endpoints). */
  noOutlet?: boolean;
  /** Suppress the global unauthorized callback (used by the session bootstrap probe). */
  silent401?: boolean;
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

interface Envelope<T> {
  data: T;
  meta?: Record<string, unknown>;
  error?: { code?: string; message?: string; details?: unknown };
}

async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<{ data: T; meta?: Record<string, any> }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getStoredToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (activeOutletHeader && !options.noOutlet) headers['x-outlet-id'] = activeOutletHeader;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the ROMS API. Check that the API server is running.');
  }

  let json: Envelope<T> | null = null;
  const text = await res.text();
  if (text) {
    try {
      json = JSON.parse(text) as Envelope<T>;
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const err = json && typeof json === 'object' && 'error' in json ? json.error : undefined;
    const code = err?.code ?? `HTTP_${res.status}`;
    const message = err?.message ?? `Request failed with status ${res.status}`;
    if (res.status === 401 && !options.silent401) {
      setStoredToken(null);
      if (onUnauthorized) onUnauthorized();
    }
    throw new ApiError(res.status, code, message, err?.details);
  }

  return { data: (json?.data ?? undefined) as T, meta: json?.meta as Record<string, any> | undefined };
}

export interface PageResult<T> {
  data: T[];
  meta: { page?: number; pageSize?: number; total?: number; totalPages?: number; [key: string]: any };
}

export const api = {
  /** GET returning the unwrapped `data` payload. */
  async get<T = any>(path: string, options?: RequestOptions): Promise<T> {
    const res = await request<T>('GET', path, undefined, options);
    return res.data;
  },
  /** GET for list endpoints returning both `data` and pagination/extra `meta`. */
  async page<T = any>(path: string, options?: RequestOptions): Promise<PageResult<T>> {
    const res = await request<T[]>('GET', path, undefined, options);
    return { data: Array.isArray(res.data) ? res.data : [], meta: res.meta ?? {} };
  },
  async post<T = any>(path: string, body: unknown = {}, options?: RequestOptions): Promise<T> {
    const res = await request<T>('POST', path, body, options);
    return res.data;
  },
  async patch<T = any>(path: string, body: unknown = {}, options?: RequestOptions): Promise<T> {
    const res = await request<T>('PATCH', path, body, options);
    return res.data;
  },
  async put<T = any>(path: string, body: unknown = {}, options?: RequestOptions): Promise<T> {
    const res = await request<T>('PUT', path, body, options);
    return res.data;
  },
  async del<T = any>(path: string, options?: RequestOptions): Promise<T> {
    const res = await request<T>('DELETE', path, undefined, options);
    return res.data;
  },
  async upload<T = any>(path: string, formData: FormData, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getStoredToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    if (activeOutletHeader && !options.noOutlet) headers['x-outlet-id'] = activeOutletHeader;

    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: 'POST',
        headers,
        credentials: 'include',
        cache: 'no-store',
        body: formData,
      });
    } catch {
      throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the ROMS API. Check that the API server is running.');
    }

    let json: Envelope<T> | null = null;
    const text = await res.text();
    if (text) {
      try {
        json = JSON.parse(text) as Envelope<T>;
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      const err = json && typeof json === 'object' && 'error' in json ? json.error : undefined;
      const code = err?.code ?? `HTTP_${res.status}`;
      const message = err?.message ?? `Request failed with status ${res.status}`;
      if (res.status === 401 && !options.silent401) {
        setStoredToken(null);
        if (onUnauthorized) onUnauthorized();
      }
      throw new ApiError(res.status, code, message, err?.details);
    }

    return (json?.data ?? undefined) as T;
  },
};

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
