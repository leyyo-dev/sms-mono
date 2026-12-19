import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up SID and API key. */
export const KEYS = {
  sid: 'HXAP16VELO0097IN',
  apiKey: 'Avelo0000000000000000000000000000',
};

/** The template of the tests (IN pod): a made-up DLT template id and its variables. */
export const TEMPLATE = { id: '1007160000000000042', data: { branch: 'Kadikoy' } };

/** The numbers of a request's `to`, comma separated, without `+` (as Kaleyra answers them). */
function numbersOf(request: TestHttpRequest): string[] {
  const body = request.body as { to?: unknown } | undefined;
  const to = typeof body?.to === 'string' ? body.to : '';
  return to === '' ? [] : to.split(',').map((n) => n.replace(/^\+/, ''));
}

/** How Kaleyra answers a send: the request id and a message id per recipient. */
export function sentOf(request: TestHttpRequest, count: number): TestHttpReply {
  const id = `ee8a0000-velo-0000-0000-${String(count).padStart(12, '0')}`;
  return {
    status: 200,
    body: {
      id,
      sender: 'VELOIN',
      type: 'DEFAULT',
      createdDateTime: '2026-12-18 10:42:23+00:00',
      totalCount: numbersOf(request).length,
      data: numbersOf(request).map((recipient, i) => ({
        message_id: `${id}:${String(i + 1)}`,
        recipient,
      })),
      dlrurl: null,
      error: {},
    },
  };
}

/** Kaleyra's error answer: its code, text and the field it names. */
export function errorOf(status: number, code?: string): TestHttpReply {
  return {
    status,
    body: {
      ...(code === undefined ? {} : { code }),
      message: `Error ${code ?? String(status)} (fake)`,
      data: [],
      error: { body: 'fake' },
    },
  };
}
