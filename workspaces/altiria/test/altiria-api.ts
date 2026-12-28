import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and sender. */
export const KEYS = { apiKey: 'velo-api-key', from: 'Velo' };

/** The user of the tests: a made-up username and API password. */
export const USER = { username: 'velo', apiPassword: 'velo-api-password' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The result of a recipient Altiria took. */
export function takenOf(to: string, id = `id-${to}`, parts = 1): Record<string, unknown> {
  return { accepted: true, to, id, parts, scheduledAt: null, expiresAt: null };
}

/** The result of a recipient Altiria refused. */
export function refusedOf(to: string, code = 102): Record<string, unknown> {
  return { accepted: false, to, error: { code, description: `Error ${String(code)} (fake)` } };
}

/** An answer with these results: `202`, or `207` when one is refused. */
export function resultsOf(result: readonly Record<string, unknown>[]): TestHttpReply {
  return {
    status: result.every((r) => r['accepted'] === true) ? 202 : 207,
    body: { campaignId: 100000, sendingId: 100001, result },
  };
}

/** How Altiria answers a request it took: a result per recipient. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const { to, parts } = bodyOf(request);
  return resultsOf((to as string[]).map((n) => takenOf(n, `id-${n}`, Number(parts))));
}

/** Altiria's error answer; a `400` unless `status` is given. */
export function errorOf(code: number, status = 400): TestHttpReply {
  return { status, body: { error: { code, description: `Error ${String(code)} (fake)` } } };
}

/** An answer of `GET /api/rest/account`; its form is not in the docs. */
export function accountOf(): TestHttpReply {
  return { status: 200, body: { username: 'velo', country: 'ES' } };
}
