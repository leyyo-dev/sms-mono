import { createHash } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The token of the tests: made-up keys of a made-up SMS account. */
export const KEYS = {
  applicationKey: 'velo-application-key',
  applicationSecret: 'velo-application-secret',
  consumerKey: 'velo-consumer-key',
  serviceName: 'sms-vl11111-1',
};

/** How far the fake's clock is ahead of the tests', in seconds. */
export const CLOCK_OFFSET_S = 3600;

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How OVHcloud answers `GET /auth/time`: its clock in seconds, as a JSON number. */
export function timeOf(): TestHttpReply {
  return { status: 200, body: Math.floor(Date.now() / 1000) + CLOCK_OFFSET_S };
}

/**
 * How OVHcloud answers a job (`sms.SmsSendingReportUser`): an id per valid receiver, the valid
 * receivers in `+` form and the ones in `invalid`.
 */
function sentOf(
  request: TestHttpRequest,
  count: number,
  invalid: readonly string[] = [],
): TestHttpReply {
  const receivers = (bodyOf(request)['receivers'] as string[] | undefined) ?? [];
  const valid = receivers.filter((r) => !invalid.includes(r));
  return {
    status: 200,
    body: {
      totalCreditsRemoved: valid.length,
      creditsLeft: 100,
      invalidReceivers: receivers.filter((r) => invalid.includes(r)),
      ids: valid.map((_, i) => 27_000_000 + count * 10 + i),
      validReceivers: valid,
      tag: '',
    },
  };
}

/** OVHcloud's answer to everything else: the clock for `GET /auth/time`, else a sent job. */
export function answerOf(
  request: TestHttpRequest,
  count: number,
  invalid: readonly string[] = [],
): TestHttpReply {
  return request.method === 'GET' && request.path.endsWith('/auth/time')
    ? timeOf()
    : sentOf(request, count, invalid);
}

/** OVHcloud's error answer: `{ class, message, httpCode }` and an `errorCode` when given. */
export function errorOf(status: number, errorCode?: string): TestHttpReply {
  return {
    status,
    body: {
      class: 'Client::Fake',
      message: `Error ${String(status)} (fake)`,
      httpCode: `${String(status)} Fake`,
      ...(errorCode === undefined ? {} : { errorCode }),
    },
  };
}

/** The signature OVHcloud expects of a request of the fake, from its full URL. */
export function signatureOf(request: TestHttpRequest, baseUrl: string): string {
  const parts = [
    KEYS.applicationSecret,
    KEYS.consumerKey,
    request.method,
    `${baseUrl}${request.url}`,
    request.text,
    String(request.headers['x-ovh-timestamp']),
  ];
  return `$1$${createHash('sha1').update(parts.join('+')).digest('hex')}`;
}
