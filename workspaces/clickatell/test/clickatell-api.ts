import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The integration of the tests: a made-up API key. */
export const KEYS = {
  apiKey: 'velo-api-key',
};

/** The recipients of a request of the fake (`messages[].to`). */
function recipientsOf(request: TestHttpRequest): readonly string[] {
  const body = request.body as { messages?: { to?: string }[] } | undefined;
  return (body?.messages ?? []).map((m) => m.to ?? '');
}

/**
 * How Clickatell answers a send: `202` with an accepted message per recipient, or `207` when
 * `codes[i]` rejects the recipient at `i` with that error code.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  codes: readonly (number | undefined)[] = [],
): TestHttpReply {
  const isMixed = codes.some((c) => c !== undefined);
  return {
    status: isMixed ? 207 : 202,
    body: {
      messages: recipientsOf(request).map((to, i) => {
        const code = codes[i];
        return code === undefined
          ? { apiMessageId: `msg-${String(count)}-${String(i)}`, accepted: true, to }
          : { accepted: false, to, error: { code, description: `Error ${String(code)} (fake)` } };
      }),
    },
  };
}

/** Clickatell's global error answer: `{ error: { code, description } }` with its status. */
export function errorOf(status: number, code: number): TestHttpReply {
  return {
    status,
    body: { messages: [], error: { code, description: `Error ${String(code)} (fake)` } },
  };
}

/** Clickatell's answer of a send whose every message was rejected: `400`, message-level errors. */
export function rejectedOf(code: number, to = '447700900123'): TestHttpReply {
  return {
    status: 400,
    body: {
      messages: [
        { accepted: false, to, error: { code, description: `Error ${String(code)} (fake)` } },
      ],
    },
  };
}

/** The answer of `GET /v1/balance`. */
export const BALANCE: TestHttpReply = { status: 200, body: { balance: 12.5, currency: 'USD' } };
