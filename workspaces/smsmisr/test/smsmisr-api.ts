import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up account ID and API key, and a sender. */
export const KEYS = { clientId: 'velo-client-1001', apiKey: 'velo-made-up-key', from: 'Velo' };

/** The `reference` of the fake's answers. */
const REFERENCE = 'fad17dd3e0f34d918f0fca7a4bae19f0';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The number a request goes to: `destination` of a text, `to` of a template. */
export function numberOf(request: TestHttpRequest): string {
  const { destination, to } = bodyOf(request);
  return String(destination ?? to);
}

/** An error of the API: its code under its status. */
export function errorOf(error: string, status: number): TestHttpReply {
  return { status, body: { ok: false, data: null, error, reference: REFERENCE } };
}

/** How the API answers a message it queued, with `extra` over its `data`. */
export function messageOf(request: TestHttpRequest, extra: object = {}): TestHttpReply {
  const number = numberOf(request).replace(/^\+/, '').padStart(12, '0');
  return {
    status: 202,
    body: {
      ok: true,
      data: {
        id: `037b6681-f1fc-4c6e-96a3-${number}`,
        status: 'Queued',
        parts: 1,
        createdUtc: '2026-12-28T13:11:54.1091588Z',
        ...extra,
      },
      error: null,
      reference: REFERENCE,
    },
  };
}

/** How the API answers: the senders of the account, or a message it queued. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.method === 'GET'
    ? {
        status: 200,
        body: {
          ok: true,
          data: {
            items: [{ sender: 'Velo', active: true, networkId: 1, country: 'EG' }],
            page: 1,
            hasMore: false,
          },
          error: null,
          reference: REFERENCE,
        },
      }
    : messageOf(request);
}
