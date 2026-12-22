import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { useFakeApi, type FakeApi } from './fake-api.ts';
import { errorOf, formOf } from './twilio-api.ts';

/** The Verify Service and the API key of the tests: made-up SIDs and a made-up secret. */
export const VERIFY_KEYS = {
  serviceSid: `VA${'0'.repeat(31)}1`,
  apiKeySid: `SK${'0'.repeat(31)}1`,
  apiKeySecret: 'velo-secret',
};

/** How many checks Twilio gives a verification before it answers 60202. */
const MAX_CHECKS = 5;

/** A verification the fake keeps. */
interface FakeVerification {
  readonly code: string;
  checks: number;
}

/** A fake of Twilio's Verify API v2, which knows the codes it "sent". */
export interface FakeVerifyApi extends FakeApi {
  /** The code of a verification, as its owner would read it; `''` for an unknown or ended one. */
  readonly codeOf: (verificationSid: string) => string;
  /** The form of the last request. */
  readonly lastForm: () => Readonly<Record<string, string>>;
}

/** Twilio's answer of a Verification or a VerificationCheck: the resource with its `status`. */
export function verificationOf(sid: string, status: string, to = '+447700900123'): TestHttpReply {
  return {
    status: status === 'approved' ? 200 : 201,
    body: {
      sid,
      service_sid: VERIFY_KEYS.serviceSid,
      to,
      channel: 'sms',
      status,
      valid: status === 'approved',
    },
  };
}

/**
 * Starts the fake: `POST .../Verifications` starts a verification with a code of its own,
 * `POST .../VerificationCheck` checks it as Twilio's documents say (a wrong code is `pending`, the
 * sixth check 60202, an approved or unknown verification 404 with 20404), `GET` of the Service
 * answers it.
 */
export function useFakeVerifyApi(): FakeVerifyApi {
  const kept = new Map<string, FakeVerification>();
  let count = 0;
  const service = `/v2/Services/${VERIFY_KEYS.serviceSid}`;
  const answer = (request: TestHttpRequest): TestHttpReply => {
    const form = formOf(request);
    if (request.method === 'GET' && request.path === service) {
      return { status: 200, body: { sid: VERIFY_KEYS.serviceSid } };
    }
    if (request.method === 'POST' && request.path === `${service}/Verifications`) {
      count++;
      const sid = `VE${String(count).padStart(32, '0')}`;
      kept.set(sid, { code: String(100_000 + count), checks: 0 });
      return verificationOf(sid, 'pending', form['To']);
    }
    if (request.method === 'POST' && request.path === `${service}/VerificationCheck`) {
      const sid = form['VerificationSid'] ?? '';
      const found = kept.get(sid);
      if (found === undefined) {
        return errorOf(404, 20404);
      }
      found.checks++;
      if (found.checks > MAX_CHECKS) {
        return errorOf(429, 60202);
      }
      if (form['Code'] !== found.code) {
        return verificationOf(sid, 'pending');
      }
      // Twilio deletes an approved verification.
      kept.delete(sid);
      return verificationOf(sid, 'approved');
    }
    return errorOf(404, 20404);
  };
  const api = useFakeApi(answer);
  return Object.assign(api, {
    codeOf: (sid: string) => kept.get(sid)?.code ?? '',
    lastForm: () => {
      const last = api.requests().at(-1);
      return last === undefined ? {} : formOf(last);
    },
  });
}
