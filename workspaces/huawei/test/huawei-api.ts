import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { createHash } from 'node:crypto';

/** The application of the tests. */
export const KEYS = { appKey: 'velo-app-key', appSecret: 'velo-app-secret' };

/** The channel number of the tests. */
export const CHANNEL = 'isms100000001';

/** The fields of the form body of a request. */
export function paramsOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * Whether the X-WSSE of a request is right: computed again here, apart from the signer's code,
 * as Huawei's Java and Node.js samples compute `PasswordDigest` (the base64 of the raw SHA-256 of
 * nonce, created and the App Secret).
 */
export function isSigned(request: TestHttpRequest, appSecret = KEYS.appSecret): boolean {
  const wsse = String(request.headers['x-wsse']);
  const match =
    /^UsernameToken Username="([^"]*)",PasswordDigest="([^"]*)",Nonce="([^"]*)",Created="([^"]*)"$/.exec(
      wsse,
    );
  if (match === null) {
    return false;
  }
  const [, user, digest, nonce, created] = match;
  const expected = createHash('sha256')
    .update(`${nonce ?? ''}${created ?? ''}${appSecret}`)
    .digest('base64');
  return (
    request.headers.authorization === 'WSSE realm="SDP",profile="UsernameToken",type="Appkey"' &&
    user === KEYS.appKey &&
    digest === expected &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(created ?? '')
  );
}

/**
 * How Huawei answers `batchSendSms`: a status per number, `000000` with its `smsMsgId`, or the
 * status of `refused` for the numbers in it.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  refused: Readonly<Record<string, string>> = {},
): TestHttpReply {
  const numbers = (paramsOf(request)['to'] ?? '').split(',').filter((n) => n !== '');
  return {
    body: {
      code: '000000',
      description: 'Success',
      result: numbers.map((to, index) => ({
        originTo: to,
        createTime: '2026-11-22T08:00:00Z',
        from: CHANNEL,
        smsMsgId: refused[to] === undefined ? `huawei-${String(count)}-${String(index)}` : '',
        status: refused[to] ?? '000000',
      })),
    },
  };
}

/** A status of one number that Huawei refused with `status`, alone in the answer. */
export function statusOf(to: string, status: string): TestHttpReply {
  return {
    body: {
      code: '000000',
      description: 'Success',
      result: [{ originTo: to, createTime: '2026-11-22T08:00:00Z', from: CHANNEL, status }],
    },
  };
}

/** Huawei's error answer: an error status with the code of the call. */
export function errorOf(status: number, code: string): TestHttpReply {
  return { status, body: { code, description: `${code} (fake)` } };
}
