import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and the sender every account has. */
export const KEYS = { apiKey: 'ss_live_velo-made-up-key', from: '1898' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** An error of the API: its code under its status, with `extra` fields. */
export function errorOf(error: string, status: number, extra: object = {}): TestHttpReply {
  return { status, body: { error, request_id: '75811f2f-209c-4caa-9360-7108a639307e', ...extra } };
}

/** How the API answers a message it took, with `extra` over it. */
export function messageOf(request: TestHttpRequest, extra: object = {}): TestHttpReply {
  const { recipient, sender_id: sender } = bodyOf(request);
  const number = String(recipient).replace(/^\+/, '');
  return {
    status: 200,
    body: {
      id: `3f5828b2-23d7-4ce3-ad8d-${number.padStart(12, '0')}`,
      status: 'sent',
      channel: 'sms',
      sender_id: sender,
      recipient: number,
      parts: 1,
      cost_micro_eur: 35000,
      created_at: 1787738992,
      sent_at: 1787738992,
      request_id: '75811f2f-209c-4caa-9360-7108a639307e',
      ...extra,
    },
  };
}

/** How the API answers: the description of the key, or a message it took. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.path === '/v1'
    ? {
        status: 200,
        body: {
          name: 'sendSMS Hub API',
          version: 'v1',
          key: { name: 'Velo', scopes: ['messages:sms:send'] },
          resources: ['messages'],
        },
      }
    : messageOf(request);
}
