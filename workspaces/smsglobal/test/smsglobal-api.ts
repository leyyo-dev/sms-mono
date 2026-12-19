import { createHmac } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The keys of the tests: a made-up API key and secret. */
export const KEYS = {
  apiKey: 'velo-api-key',
  apiSecret: 'velo-api-secret',
};

/** The JSON body of a request of the fake. */
function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The messages of a request of the fake. */
export function messagesOf(request: TestHttpRequest | undefined): Record<string, unknown>[] {
  return (bodyOf(request)['messages'] as Record<string, unknown>[] | undefined) ?? [];
}

/**
 * How SMSGlobal answers `POST /v2/sms` (`SmsOutsResponse`): a part per message, with its ids and
 * the `errorCode` of a destination in `refused`.
 */
function sentOf(
  request: TestHttpRequest,
  count: number,
  refused: Readonly<Record<string, number>> = {},
): TestHttpReply {
  return {
    status: 200,
    body: {
      messages: messagesOf(request).map((m, i) => {
        const destination = String(m['destination']);
        const errorCode = refused[destination];
        return {
          id: 6_419_785_166_510_000 + count * 10 + i,
          outgoing_id: 5_346_900_000 + count * 10 + i,
          origin: m['origin'] ?? 'SMSGlobal',
          destination,
          message: m['message'],
          status: errorCode === undefined ? 'Processing' : 'Failed',
          ...(errorCode === undefined ? {} : { errorCode }),
          dateTime: '2026-12-18 10:00:00 +0000',
        };
      }),
    },
  };
}

/** How SMSGlobal answers `GET /v2/user/credit-balance`. */
export function balanceOf(): TestHttpReply {
  return { status: 200, body: { balance: 42.5, currency: 'AUD' } };
}

/** SMSGlobal's answer to everything else: the balance for a `GET`, else a sent message. */
export function answerOf(
  request: TestHttpRequest,
  count: number,
  refused: Readonly<Record<string, number>> = {},
): TestHttpReply {
  return request.method === 'GET' ? balanceOf() : sentOf(request, count, refused);
}

/** An error answer of SMSGlobal: the status and a body naming it. */
export function errorOf(status: number): TestHttpReply {
  return { status, body: { errors: { message: `Error ${String(status)} (fake)` } } };
}

/** The fields of the `Authorization: MAC ...` header of a request. */
export function macFieldsOf(request: TestHttpRequest): Record<string, string> {
  const header = request.headers.authorization ?? '';
  const fields: Record<string, string> = {};
  for (const [, key, value] of header.matchAll(/(\w+)="([^"]*)"/g)) {
    if (key !== undefined && value !== undefined) {
      fields[key] = value;
    }
  }
  return fields;
}

/** The `mac` SMSGlobal expects of a request of the fake at `baseUrl`, from its `ts` and `nonce`. */
export function macOf(request: TestHttpRequest, baseUrl: string): string {
  const { ts, nonce } = macFieldsOf(request);
  const url = new URL(`${baseUrl}${request.url}`);
  const signed = [ts, nonce, request.method, request.url, url.hostname, url.port, ''];
  return createHmac('sha256', KEYS.apiSecret)
    .update(`${signed.join('\n')}\n`)
    .digest('base64');
}
