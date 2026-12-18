import type { TestHttpReply } from '@leyyo/test';

/** The account of the tests: a made-up auth key. */
export const KEYS = {
  authKey: 'velo-auth-key',
};

/** The template of the tests: a made-up template id and its variables. */
export const TEMPLATE = { id: '65f0c0ffee0000000000velo', data: { branch: 'Kadıköy' } };

/** How MSG91 answers a send: `200`, `type` `success` and the request id in `message`. */
export function sentOf(count: number): TestHttpReply {
  return { status: 200, body: { type: 'success', message: `3366${String(count)}velo` } };
}

/** MSG91's error answer: `type` `error`, its text and, when given, its code. */
export function errorOf(status: number, code?: string): TestHttpReply {
  return {
    status,
    body: {
      type: 'error',
      message: `Error ${code ?? String(status)} (fake)`,
      ...(code === undefined ? {} : { code }),
    },
  };
}
