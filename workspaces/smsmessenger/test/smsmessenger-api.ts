import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up e-mail address and API token. */
export const KEYS = { email: 'ops@velo.example', apiToken: 'velo-made-up-token' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** An error of the API (`RestErrorDTO`): its status, its code and its text. */
export function errorOf(status: number, code: number, message: string): TestHttpReply {
  return { status, body: { status: String(status), code, message, developerMessage: message } };
}

/** How the API answers a message it took. */
export function messageOf(request: TestHttpRequest): TestHttpReply {
  const number = String(bodyOf(request)['recipientNumber']).replace(/^\+/, '');
  return { status: 200, body: { messageId: `46${number.slice(-5)}`, error: null } };
}

/** How the API answers: the balance of the account, or a message it took. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.method === 'GET'
    ? { status: 200, body: { creditBalance: 33 } }
    : messageOf(request);
}
