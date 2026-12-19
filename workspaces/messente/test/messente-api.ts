import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = {
  username: 'velo-user',
  password: 'velo-password',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/**
 * How the Omnichannel API answers a created omnimessage: 201, the SMS in `messages` with its
 * `message_id`, the `omnimessage_id` of the whole.
 */
export function sentOf(request: TestHttpRequest, count: number): TestHttpReply {
  const body = bodyOf(request);
  const n = String(count).padStart(12, '0');
  return {
    status: 201,
    body: {
      messages: [{ channel: 'sms', message_id: `00000000-0000-4000-8000-${n}`, sender: 'Velo' }],
      to: body['to'],
      omnimessage_id: `11111111-0000-4000-8000-${n}`,
    },
  };
}

/** Messente's error answer: `{ errors: [{ title, detail, code, source }] }`. */
export function errorOf(
  status: number,
  code: string,
  source: string | null = null,
  detail = 'fake',
): TestHttpReply {
  return { status, body: { errors: [{ title: 'Invalid data', detail, code, source }] } };
}
