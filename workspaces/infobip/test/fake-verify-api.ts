import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';
import { useFakeApi, type FakeApi } from './fake-api.ts';

/** The account and the 2FA setup of the tests: a made-up API key, application and template. */
export const VERIFY_KEYS = {
  apiKey: 'velo-key',
  applicationId: 'HJ675435E3A6EA43432G5F37A635KJ8B',
  messageId: '16A8B5FE2BCD6CA716A2D780CB3F3390',
};

/** The `Authorization` header of `VERIFY_KEYS`. */
export const VERIFY_APP = 'App velo-key';

/** How many tries a PIN of the fake takes (`pinAttempts` of its application). */
const PIN_ATTEMPTS = 3;

/** A PIN the fake keeps: the code it "sent", the tries left and whether its time ran out. */
interface FakePin {
  readonly code: string;
  readonly to: string;
  left: number;
  isExpired: boolean;
}

/** A fake of Infobip's 2FA API on a local HTTP server. */
export interface FakeVerify {
  /** The server: its address, its requests, the answers to give next. */
  readonly api: FakeApi;
  /** The code of a PIN, as its owner would read it; `''` for an unknown one. */
  readonly codeOf: (pinId: string) => string;
  /** Lets the time to live of a PIN run out. */
  readonly expire: (pinId: string) => void;
}

/** An error answer of Infobip: its status and the `messageId` of its service exception. */
export function errorOf(status: number, messageId: string): TestHttpReply {
  return {
    status,
    body: { requestError: { serviceException: { messageId, text: `${messageId} (fake)` } } },
  };
}

/** The answer of a PIN request by the path it came to. */
function startedOf(path: string, pinId: string, to: string): Readonly<Record<string, unknown>> {
  if (path.endsWith('/voice')) {
    return { pinId, to, callStatus: 'PENDING_ACCEPTED' };
  }
  if (path.endsWith('/email')) {
    return {
      pinId,
      to,
      emailStatus: { name: 'PENDING_ACCEPTED', description: 'Message accepted (fake).' },
    };
  }
  return { pinId, to, ncStatus: 'NC_DESTINATION_REACHABLE', smsStatus: 'MESSAGE_SENT' };
}

/**
 * Starts the fake: `POST /2fa/2/pin` (and `/voice`, `/email`) answers `200` with a `pinId` and
 * keeps a code of 4 digits; `POST /2fa/2/pin/{pinId}/verify` answers `200` with `verified`, and
 * for a PIN that is not verified its `pinError` (`TTL_EXPIRED`, `NO_MORE_PIN_ATTEMPTS`,
 * `WRONG_PIN`) and the tries left of three; `404` for a PIN it does not know.
 */
export function useFakeVerify(): FakeVerify {
  const kept = new Map<string, FakePin>();
  let count = 0;
  const answer = (request: TestHttpRequest): TestHttpReply => {
    const verify = /^\/2fa\/2\/pin\/([^/]+)\/verify$/.exec(request.path);
    if (request.method !== 'POST') {
      return errorOf(405, 'METHOD_NOT_ALLOWED');
    }
    if (verify === null) {
      count++;
      const pinId = `9C817C6F8AF3D48F9FE5${String(count).padStart(12, '0')}`;
      const to = String((request.body as { to?: unknown } | undefined)?.to);
      kept.set(pinId, {
        code: String(count).padStart(4, '9'),
        to,
        left: PIN_ATTEMPTS,
        isExpired: false,
      });
      return { status: 200, body: startedOf(request.path, pinId, to) };
    }
    const pinId = decodeURIComponent(verify[1] ?? '');
    const found = kept.get(pinId);
    if (found === undefined) {
      return errorOf(404, 'NOT_FOUND');
    }
    const answered = { pinId, msisdn: found.to };
    const refused = (pinError: string): TestHttpReply => ({
      status: 200,
      body: { ...answered, verified: false, attemptsRemaining: found.left, pinError },
    });
    if (found.isExpired) {
      return refused('TTL_EXPIRED');
    }
    if (found.left === 0) {
      return refused('NO_MORE_PIN_ATTEMPTS');
    }
    found.left--;
    if ((request.body as { pin?: unknown } | undefined)?.pin === found.code) {
      return { status: 200, body: { ...answered, verified: true, attemptsRemaining: found.left } };
    }
    return refused('WRONG_PIN');
  };
  const api = useFakeApi(answer);
  return {
    api,
    codeOf: (id) => kept.get(id)?.code ?? '',
    expire: (id) => {
      const found = kept.get(id);
      if (found !== undefined) {
        found.isExpired = true;
      }
    },
  };
}
