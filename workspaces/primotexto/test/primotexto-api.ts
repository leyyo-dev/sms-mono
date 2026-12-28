import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo-api-key-4A7F' };

/** The path of a notification. */
export const SEND_PATH = '/v2/notification/messages/send';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How Primotexto answers a message it took: the credits and its id. */
export function sentOf(count: number): TestHttpReply {
  return { status: 200, body: { creditsUsed: 1.0, snapshotId: String(386479 + count) } };
}

/** An error of Primotexto: its own code, with a `400` unless `status` is given. */
export function errorOf(code: number, status = 400): TestHttpReply {
  return { status, body: { code } };
}

/** The answer of `GET /v2/account/stats`. */
export function statsOf(): TestHttpReply {
  return {
    status: 200,
    body: { bounces: 1247, credits: 279, delivered: 12484, sent: 14925, submitted: 14811 },
  };
}
