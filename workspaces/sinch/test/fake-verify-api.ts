import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { sinchApplicationSignature } from '../src/verify/sinch-application-signature.ts';
import { useFakeApi, type FakeApi } from './fake-api.ts';

/** The Verification application of the tests: a made-up key and a made-up base64 secret. */
export const VERIFY_KEYS = {
  applicationKey: 'velo-application',
  applicationSecret: Buffer.from('velo-secret').toString('base64'),
};

/** The path of the verifications. */
export const VERIFICATIONS = '/verification/v1/verifications';

/** A verification the fake keeps. */
interface FakeVerification {
  readonly method: string;
  readonly code: string;
  status: string;
  reason?: string;
}

/** A fake of Sinch's Verification API, which knows the codes it "sent". */
export interface FakeVerifyApi extends FakeApi {
  /**
   * The code of a verification, by the id the driver answered (`sms:1`) or Sinch's own (`1`), as
   * its owner would read it; `''` for an unknown one.
   */
  readonly codeOf: (verificationId: string) => string;
  /** Sets where a verification stands, as Sinch would after a time or a callback. */
  readonly stand: (verificationId: string, status: string, reason?: string) => void;
  /**
   * How a wrong code is answered: the error 40003 (`error`, the default), or a report with
   * `FAIL` and `Invalid code` (`fail`). Sinch's documents name both.
   */
  wrong: 'error' | 'fail';
}

/** Sinch's error answer: `{ errorCode, message, reference }`. */
export function errorOf(status: number, errorCode: number, asText = false): TestHttpReply {
  return {
    status,
    body: {
      errorCode: asText ? String(errorCode) : errorCode,
      message: `Error ${String(errorCode)} (fake)`,
      reference: 'a2028355-5164-41b6-aae9-2b8a546e0784',
    },
  };
}

/** Sinch's answer of a report or a status call. */
export function reportOf(
  id: string,
  status: string,
  reason?: string,
  method = 'sms',
): TestHttpReply {
  return { status: 200, body: { id, method, status, ...(reason === undefined ? {} : { reason }) } };
}

/** Whether a request carries the application signature of `VERIFY_KEYS` over what it sent. */
export function isSigned(request: TestHttpRequest): boolean {
  const timestamp = request.headers['x-timestamp'];
  const expected = sinchApplicationSignature.authorizationOf({
    key: VERIFY_KEYS.applicationKey,
    secret: VERIFY_KEYS.applicationSecret,
    method: request.method,
    path: request.path,
    contentType: request.headers['content-type'] ?? '',
    body: Buffer.from(request.text, 'utf8'),
    timestamp: typeof timestamp === 'string' ? timestamp : '',
  });
  return request.headers.authorization === expected;
}

/** Sinch's own id of an id of the driver. */
const ownOf = (verificationId: string): string => verificationId.replace(/^[a-z]+:/, '');

/**
 * Starts the fake: `POST /verification/v1/verifications` starts a verification with a code of its
 * own, `PUT .../id/{id}` reports a code (a wrong one as `wrong` says, an unknown id 404 with
 * 40400), `GET .../id/{id}` answers where it stands.
 */
export function useFakeVerifyApi(): FakeVerifyApi {
  const kept = new Map<string, FakeVerification>();
  let count = 0;
  const answer = (request: TestHttpRequest): TestHttpReply => {
    const body = (request.body ?? {}) as Readonly<Record<string, unknown>>;
    if (request.method === 'POST' && request.path === VERIFICATIONS) {
      count++;
      const id = String(1_087_000 + count);
      const method = typeof body['method'] === 'string' ? body['method'] : '';
      kept.set(id, { method, code: String(100_000 + count), status: 'PENDING' });
      return {
        status: 200,
        body: {
          id,
          method,
          ...(method === 'sms'
            ? { sms: { template: 'Your code is {{CODE}}', interceptionTimeout: 120 } }
            : {}),
        },
      };
    }
    const id = decodeURIComponent(request.path.slice(`${VERIFICATIONS}/id/`.length));
    const found = request.path.startsWith(`${VERIFICATIONS}/id/`) ? kept.get(id) : undefined;
    if (found === undefined) {
      return errorOf(404, 40400);
    }
    if (request.method === 'GET') {
      return reportOf(id, found.status, found.reason, found.method);
    }
    const reported = body[found.method] as { code?: unknown } | undefined;
    if (request.method !== 'PUT' || body['method'] !== found.method) {
      return errorOf(400, 40001);
    }
    if (found.status !== 'PENDING' || reported?.code !== found.code) {
      return api.wrong === 'error'
        ? errorOf(400, 40003)
        : reportOf(id, 'FAIL', 'Invalid code', found.method);
    }
    found.status = 'SUCCESSFUL';
    return reportOf(id, 'SUCCESSFUL', undefined, found.method);
  };
  const api: FakeVerifyApi = Object.assign(useFakeApi(answer), {
    codeOf: (verificationId: string) => kept.get(ownOf(verificationId))?.code ?? '',
    stand: (verificationId: string, status: string, reason?: string) => {
      const found = kept.get(ownOf(verificationId));
      if (found !== undefined) {
        found.status = status;
        if (reason === undefined) {
          delete found.reason;
        } else {
          found.reason = reason;
        }
      }
    },
    wrong: 'error' as const,
  });
  return api;
}
