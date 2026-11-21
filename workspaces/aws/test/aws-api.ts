import type { TestHttpReply } from '@leyyo/test';

/** The fixed credentials the SDK signs the fake's requests with. */
export const KEYS = { accessKeyId: 'AKIDVELOEXAMPLE', secretAccessKey: 'velo-secret' };

/** How `SendTextMessage` answers: the id of the message. */
export function sentOf(count: number): TestHttpReply {
  return { body: { MessageId: `velo-aws-${String(count)}` } };
}

/**
 * The error answer of the API (JSON 1.0): the error's type in `__type`, its `Reason` and `Fields`
 * when given.
 */
export function errorOf(
  status: number,
  name: string,
  extra: { readonly Reason?: string; readonly Fields?: readonly object[] } = {},
): TestHttpReply {
  return {
    status,
    headers: { 'content-type': 'application/x-amz-json-1.0' },
    body: {
      __type: `com.amazonaws.pinpointsmsvoicev2#${name}`,
      message: `${name} from the fake`,
      ...extra,
    },
  };
}
