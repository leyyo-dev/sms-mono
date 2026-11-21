import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { createHmac } from 'node:crypto';

/** The AccessKey of the tests. */
export const KEYS = { accessKeyId: 'LTAIvelo', accessKeySecret: 'velo-secret' };

/** The parameters of a request of the fake: its form body. */
export function paramsOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * Whether the `Signature` of a request is right: computed again here, apart from the driver's
 * code, from the parameters and the secret.
 */
export function isSigned(request: TestHttpRequest, secret = KEYS.accessKeySecret): boolean {
  const { Signature: signature, ...params } = paramsOf(request);
  const encode = (v: string): string =>
    encodeURIComponent(v).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  const query = Object.keys(params)
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k] ?? '')}`)
    .join('&');
  const expected = createHmac('sha1', `${secret}&`)
    .update(`POST&%2F&${encode(query)}`)
    .digest('base64');
  return signature === expected;
}

/**
 * How Alibaba Cloud answers a send: `SendSms` with `Code: OK` and the `BizId`,
 * `SendMessageToGlobe` with `ResponseCode: OK`, the `MessageId` and the `Segments`.
 */
export function sentOf(request: TestHttpRequest, count: number, segments = '1'): TestHttpReply {
  const params = paramsOf(request);
  if (params['Action'] === 'SendSms') {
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
