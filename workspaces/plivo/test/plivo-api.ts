import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up Auth ID and Auth Token. */
export const KEYS = {
  authId: 'MAVELO0000000000TEST',
  authToken: 'velo-token',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How the Message API answers a queued message: 202, its id in `message_uuid`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 202,
    body: {
      api_id: `api-${String(count)}`,
      message: 'message(s) queued',
      message_uuid: [`00000000-0000-4000-8000-${String(count).padStart(12, '0')}`],
    },
  };
}

/** How the Message API answers a number it refuses: 202, the number in `invalid_number`. */
export function invalidOf(number: string): TestHttpReply {
  return {
    status: 202,
    body: { api_id: 'api-invalid', message: 'message(s) queued', invalid_number: [number] },
  };
}

/** Plivo's error answer: `{ api_id, error }`. */
export function errorOf(status: number, error: string): TestHttpReply {
  return { status, body: { api_id: 'api-error', error } };
}
