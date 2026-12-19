import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and webhook secret. */
export const KEYS = {
  apiKey: 'velo-dexatel-key',
  webhookSecret: 'velo-webhook-secret',
};

/** The `data` of a request of the fake. */
export function dataOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  const body = JSON.parse(request.text) as { data?: Record<string, unknown> };
  return body.data ?? {};
}

/**
 * How Dexatel answers a created message (`MessageResponseDto`): 201, the message's `id`, its
 * recipient, `status` and `segment_count`; the `count`-th message of the fake.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  status = 'enroute',
  segments = 1,
): TestHttpReply {
  const data = dataOf(request);
  const [to] = Array.isArray(data['to']) ? (data['to'] as string[]) : [];
  return {
    status: 201,
    body: {
      id: `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
      account_id: '11111111-0000-4000-8000-000000000001',
      from: data['from'],
      to,
      channel: 'SMS',
      status,
      text: data['text'],
      create_date: '2026-12-18 10:00:00',
      update_date: '2026-12-18 10:00:00',
      segment_count: segments,
      encoding: 'GSM-7',
      country: 'GB',
    },
  };
}

/** Dexatel's error answer: `{ errors: [{ timestamp, path, method, status, message, code }] }`. */
export function errorOf(status: number, code: number, message = 'fake'): TestHttpReply {
  return {
    status,
    body: {
      errors: [
        {
          timestamp: '2026-12-18T10:00:00Z',
          path: '/v1/messages',
          method: 'POST',
          status,
          message,
          code,
        },
      ],
    },
  };
}
