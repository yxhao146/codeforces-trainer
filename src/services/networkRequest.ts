const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export interface NetworkRequestOptions {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (milliseconds: number) => Promise<void>;
  attempts?: number;
  timeoutMs?: number;
}

export function retryDelayMs(attempt: number, retryAfter: string | null): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const date = Number.isFinite(seconds) ? Number.NaN : Date.parse(retryAfter);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Number.isFinite(date) ? date - Date.now() : 0;
    if (delay > 0) return Math.min(30_000, delay);
  }
  return Math.min(4000, 500 * 2 ** attempt);
}

export async function fetchWithRetry(url: string, init: RequestInit = {}, options: NetworkRequestOptions = {}): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? (milliseconds => new Promise<void>(resolve => setTimeout(resolve, milliseconds)));
  const method = (init.method ?? 'GET').toUpperCase();
  const attempts = method === 'GET' || method === 'HEAD' ? Math.max(1, options.attempts ?? 3) : 1;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(options.timeoutMs ?? 20_000) });
    } catch (error) {
      if (init.signal?.aborted || attempt + 1 >= attempts) throw error;
      lastError = error;
      await sleep(retryDelayMs(attempt, null));
      continue;
    }
    if (!RETRYABLE_STATUSES.has(response.status) || attempt + 1 >= attempts) return response;
    await response.body?.cancel().catch(() => undefined);
    await sleep(retryDelayMs(attempt, response.headers.get('retry-after')));
  }
  throw lastError;
}
