import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up static access key and IAM token. */
export const KEYS = {
  accessKeyId: 'velo-key-id',
  secretAccessKey: 'velo-secret-key',
};

/** A made-up IAM token. */
export const IAM_TOKEN = 't1.velo-iam-token';

/** Three numbers of a Russian code no operator has (`+7 000`), for the sends of the tests. */
export const NUMBERS = ['+70000000001', '+70000000002', '+70000000003'] as const;

/** The form of a request of the fake. */
export function formOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/**
 * How the fake answers a `Publish`: 200 and, as the documented JSON answers of the other actions
 * do, `ResponseMetadata.RequestId` next to the result (`MessageId`); the `count`-th message.
 * The reference of `Publish` documents the status only.
 */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      ResponseMetadata: { RequestId: `req-${String(count)}` },
      MessageId: `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
    },
  };
}

/** The error answer in JSON: `{ ErrorResponse: { RequestId, Error: { Code, SubCode, Message } } }`. */
export function errorOf(status: number, code: string, subCode?: string): TestHttpReply {
  return {
    status,
    body: {
      ErrorResponse: {
        RequestId: 'req-failed',
        Error: {
          Code: code,
          ...(subCode === undefined ? {} : { SubCode: subCode }),
          Message: 'fake',
        },
      },
    },
  };
}
