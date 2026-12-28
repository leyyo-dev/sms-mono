import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and line. */
export const KEYS = { apiKey: 'velo-key-7f3a91', lineNumber: '30004505000017' };

/** The id of the sendings the fake answers. */
export const PACK_ID = '2b99e63c-9bf8-4a21-9bfe-3f72dc1b46f1';

/** The JSON body of a request of the fake; empty for one without a body. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  const text = request?.text ?? '';
  return (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>;
}

/** An answer of SMS.ir: its status code, its data and the HTTP status. */
export function answerOf(code: number, data: unknown = null, status = 400): TestHttpReply {
  return { status, body: { status: code, message: 'fake', data } };
}

/** The answer of a text: an entry per number (an id, `0` or `null`). */
export function idsOf(...messageIds: readonly unknown[]): TestHttpReply {
  return answerOf(1, { packId: PACK_ID, messageIds, cost: messageIds.length }, 200);
}

/** The id the fake gives a number: its last digits. */
function idOf(mobile: unknown): number {
  return 86_520_000 + Number(String(mobile).slice(-4));
}

/** How SMS.ir answers a request it took. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const { mobile, mobiles } = bodyOf(request);
  if (request.path.endsWith('/credit')) {
    return answerOf(1, 165.3, 200);
  }
  return request.path.endsWith('/verify')
    ? answerOf(1, { messageId: idOf(mobile), cost: 1 }, 200)
    : idsOf(...(Array.isArray(mobiles) ? mobiles : []).map(idOf));
}
