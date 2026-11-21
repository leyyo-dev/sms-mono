import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up user. */
export const KEYS = {
  username: 'velo-user',
  password: 'velo-password',
};

/** A status of Infobip's answer: its group and name. */
export interface FakeStatus {
  readonly groupName: string;
  readonly name: string;
}

/** The status of a message Infobip took. */
const PENDING: FakeStatus = { groupName: 'PENDING', name: 'PENDING_ACCEPTED' };

/** A status of a message Infobip rejected, by its name. */
export function rejected(name: string): FakeStatus {
  return { groupName: 'REJECTED', name };
}

/** The destinations of the first message of a request of the fake. */
function destinationsOf(request: TestHttpRequest): readonly string[] {
  const body = request.body as { messages?: { destinations?: { to: string }[] }[] } | undefined;
  return (body?.messages?.[0]?.destinations ?? []).map((d) => d.to);
}

/**
 * How Infobip answers a send: `200`, the bulk id and a message per destination with
 * `statuses[i]` (`PENDING_ACCEPTED` by default) and its parts.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  statuses: readonly FakeStatus[] = [],
  parts = 1,
): TestHttpReply {
  return {
    status: 200,
    body: {
      bulkId: `bulk-${String(count)}`,
      messages: destinationsOf(request).map((to, i) => {
        const status = statuses[i] ?? PENDING;
        return {
          messageId: `msg-${String(count)}-${String(i)}`,
          status: { groupId: status.groupName === 'PENDING' ? 1 : 5, ...status, id: 26 },
          destination: to,
          details: { messageCount: parts },
        };
      }),
    },
  };
}

/** Infobip's error answer of the SMS API v3: `{ errorCode, description, ... }`. */
export function errorOf(status: number): TestHttpReply {
  return {
    status,
    body: {
      errorCode: `E${String(status)}`,
      description: `Error ${String(status)} (fake)`,
      action: 'Check the request.',
      violations: [],
      resources: [],
    },
  };
}

/** Infobip's older error answer: `requestError.serviceException`. */
export function serviceErrorOf(status: number, messageId: string): TestHttpReply {
  return {
    status,
    body: { requestError: { serviceException: { messageId, text: `${messageId} (fake)` } } },
  };
}
