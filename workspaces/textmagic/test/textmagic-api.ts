import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up user name and API key. */
export const KEYS = {
  username: 'velo-rentals',
  apiKey: 'velo-textmagic-test-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How `POST /api/v2/messages` answers a send to one number: 201, `type: message` and its ids. */
export function sentOf(count: number): TestHttpReply {
  const id = 49576000 + count;
  return {
    status: 201,
    body: {
      id,
      href: `/api/v2/messages/${String(id)}`,
      type: 'message',
      sessionId: 34436600 + count,
      bulkId: null,
      messageId: id,
      scheduleId: null,
      chatId: null,
    },
  };
}

/** How `POST /api/v2/messages` answers a scheduled send: 201, `type: schedule` and its id. */
export function scheduledOf(count: number): TestHttpReply {
  const id = 7200 + count;
  return {
    status: 201,
    body: {
      id,
      href: `/api/v2/schedules/${String(id)}`,
      type: 'schedule',
      sessionId: null,
      bulkId: null,
      messageId: null,
      scheduleId: id,
      chatId: null,
    },
  };
}

/** Textmagic's error answer: `{ code, message, errors }`. */
export function errorOf(status: number, message: string, errors: unknown = null): TestHttpReply {
  return { status, body: { code: status, message, errors } };
}

/** The 400 of an invalid number: `phones` among the invalid fields. */
export function invalidPhonesOf(): TestHttpReply {
  return errorOf(400, 'Validation Failed', {
    common: [],
    fields: { phones: ['Phone number 4477009001 is not valid.'] },
  });
}
