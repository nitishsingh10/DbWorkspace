export function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getEngineApiBase(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:4310';
  const proto = window.location.protocol;
  const host = window.location.hostname;
  if ((proto === 'http:' || proto === 'https:') && (host === 'localhost' || host === '127.0.0.1')) {
    return '';
  }
  return 'http://127.0.0.1:4310';
}

async function fetchWithStartupRetry(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    // When Tauri desktop launches the sidecar at startup, port 4310 may take ~300-800ms to bind.
    if (isTauriEnv() && err instanceof TypeError) {
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((r) => setTimeout(r, 250));
        try {
          return await fetch(url, init);
        } catch {
          // continue retrying briefly during sidecar boot
        }
      }
    }
    throw err;
  }
}

export async function apiRequest<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const { method = 'GET', body, timeoutMs = 20000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchWithStartupRetry(`${getEngineApiBase()}${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(json?.error || `Engine server error (HTTP ${res.status})`);
    }
    return json as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        `Connection timed out after ${Math.round(timeoutMs / 1000)}s. Ensure the local engine server is running (pnpm dev).`
      );
    }
    if (err instanceof TypeError && err.message.includes('fetch')) {
      throw new Error(
        'Cannot reach local database engine server on port 4310. Start it in terminal with: pnpm dev'
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function readStore<T>(name: string, fallback: T): Promise<T> {
  try {
    const res = await apiRequest<{ data: T | null }>(`/api/store/${encodeURIComponent(name)}`);
    return res.data ?? fallback;
  } catch {
    try {
      const raw = localStorage.getItem(`omni_wb_${name}`);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }
}

export async function writeStore<T>(name: string, data: T): Promise<void> {
  try {
    await apiRequest('/api/store/' + encodeURIComponent(name), {
      method: 'POST',
      body: { data },
    });
  } catch {
    // fallback if server offline
    try {
      localStorage.setItem(`omni_wb_${name}`, JSON.stringify(data));
    } catch {
      // ignore
    }
  }
}
