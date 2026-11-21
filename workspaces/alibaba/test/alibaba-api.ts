import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { createHash, createHmac } from 'node:crypto';

/** The AccessKey of the tests. */
export const KEYS = { accessKeyId: 'LTAIvelo', accessKeySecret: 'velo-secret' };

/** The parameters of a request of the fake: its form body. */
export function paramsOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * Whether the ACS3-HMAC-SHA256 `Authorization` of a request is right: computed again here, apart
 * from the signer's code, from what the server received.
 */
export function isSigned(request: TestHttpRequest, secret = KEYS.accessKeySecret): boolean {
  const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex');
  const names = Object.keys(request.headers)
    .filter((n) => n === 'host' || n === 'content-type' || n.startsWith('x-acs-'))
    .sort();
  const canonical = [
    'POST',
    '/',
    '',
    names.map((n) => `${n}:${String(request.headers[n]).trim()}\n`).join(''),
    names.join(';'),
    sha256(request.text),
  ].join('\n');
  const signature = createHmac('sha256', secret)
    .update(`ACS3-HMAC-SHA256\n${sha256(canonical)}`)
    .digest('hex');
  return (
    request.headers['x-acs-content-sha256'] === sha256(request.text) &&
    request.headers.authorization ===
      `ACS3-HMAC-SHA256 Credential=${KEYS.accessKeyId},SignedHeaders=${names.join(';')},Signature=${signature}`
  );
}

/**
 * How Alibaba Cloud answers a send: `SendSms` with `Code: OK` and the `BizId`,
 * `SendMessageToGlobe` with `ResponseCode: OK`, the `MessageId` and the `Segments`.
 */
export function sentOf(request: TestHttpRequest, count: number, segments = '1'): TestHttpReply {
  const params = paramsOf(request);
  if (request.headers['x-acs-action'] === 'SendSms') {
    return {
      body: {
        Code: 'OK',
        Message: 'OK',
        BizId: `900619746936498${String(count)}^0`,
        RequestId: 'F655A8D5-B967-440B-8683-DAD6FF8DE990',
      },
    };
  }
  return {
    body: {
      ResponseCode: 'OK',
      ResponseDescription: 'The SMS Send Request was accepted',
      Segments: segments,
      MessageId: `10080303${String(count).padStart(6, '0')}`,
      From: params['From'],
      To: params['To'],
      RequestId: 'F655A8D5-B967-440B-8683-DAD6FF8DE990',
    },
  };
}

/** The answer of 200 of `SendSms` that refuses: `{ Code, Message, RequestId }`. */
export function codeOf(code: string): TestHttpReply {
  return { body: { Code: code, Message: `${code} (fake)`, RequestId: 'A1B2C3D4' } };
}

/** The answer of 200 of `SendMessageToGlobe` that refuses: `{ ResponseCode, ... }`. */
export function responseCodeOf(code: string): TestHttpReply {
  return {
    body: { ResponseCode: code, ResponseDescription: `${code} (fake)`, RequestId: 'A1B2C3D4' },
  };
}

/** The gateway's error answer: a status with `{ Code, Message, RequestId }`. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    body: { Code: code, Message: `${code} (fake)`, RequestId: 'A1B2C3D4' },
  };
}
