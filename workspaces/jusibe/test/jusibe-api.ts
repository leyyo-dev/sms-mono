import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up public key and access token, and its sender ID. */
export const KEYS = { publicKey: 'velo-public', accessToken: 'velo/token+4A7F', from: 'Velo' };

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** An error of Jusibe: its docs give only the status, a `401` answers an `error` text. */
export function errorOf(status: number, error = 'Something (fake)'): TestHttpReply {
  return { status, body: { error } };
}

/** How Jusibe answers: the credits, or the id of a message, here the last digits of its number. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.path === '/get_credits'
    ? { status: 200, body: { sms_credits: '182' } }
    : {
        status: 200,
        body: {
          status: 'Sent',
          message_id: `xeqd6r${(formOf(request)['to'] ?? '').slice(-4)}`,
          sms_credits_used: 1,
        },
      };
}
