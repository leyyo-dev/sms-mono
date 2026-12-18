import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up product token. */
export const KEYS = {
  productToken: '00000000-0000-4000-8000-000000000001',
};

/** How the fake answers one recipient: `Accepted`, or `Rejected` with a code. */
export interface FakeOutcome {
  readonly status: 'Accepted' | 'Rejected';
  readonly messageErrorCode: number;
  readonly messageDetails: string | null;
}

/** A recipient CM.com accepted. */
const ACCEPTED: FakeOutcome = { status: 'Accepted', messageErrorCode: 0, messageDetails: null };

/** A recipient CM.com rejected, by its code. */
export function rejected(code: number): FakeOutcome {
  return { status: 'Rejected', messageErrorCode: code, messageDetails: `Code ${String(code)}` };
}

/** The first message of a request of the fake: its recipients and reference. */
function messageOf(request: TestHttpRequest): { numbers: readonly string[]; reference: string } {
  const body = request.body as
    { messages?: { msg?: { to?: { number: string }[]; reference?: string }[] } } | undefined;
  const msg = body?.messages?.msg?.[0];
  return {
    numbers: (msg?.to ?? []).map((t) => t.number),
    reference: msg?.reference ?? '',
  };
}

/**
 * How CM.com answers a send: a message per recipient with `outcomes[i]` (`Accepted` by default)
 * and its parts; `200` while one is accepted, else `400` with `errorCode` 201.
 */
export function sentOf(
  request: TestHttpRequest,
  outcomes: readonly FakeOutcome[] = [],
  parts = 1,
): TestHttpReply {
  const { numbers, reference } = messageOf(request);
  const messages = numbers.map((to, i) => {
    const outcome = outcomes[i] ?? ACCEPTED;
    return { to, ...outcome, reference, parts: outcome.status === 'Accepted' ? parts : 0 };
  });
  const created = messages.filter((m) => m.status === 'Accepted').length;
  return {
    status: created === 0 ? 400 : 200,
    body: {
      details: `Created ${String(created)} message(s)`,
      errorCode: created === messages.length ? 0 : 201,
      messages,
    },
  };
}

/** CM.com's answer to a request it refused as a whole: `errorCode` and no messages. */
export function errorOf(status: number, errorCode: number): TestHttpReply {
  return {
    status,
    body: { details: `Error ${String(errorCode)} (fake)`, errorCode, messages: [] },
  };
}
