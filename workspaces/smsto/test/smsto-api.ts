import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = {
  apiKey: 'velo-smsto-test-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How `POST /sms/send` answers a send to one number: 200, `success` and its `message_id`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      message: 'Message is queued for sending! Please check report for update',
      success: true,
      message_id: `11ec-832f-a6f3fcfe-9fea-${String(count).padStart(12, '0')}`,
    },
  };
}

/** How `POST /sms/send` answers a list or a scheduled send: 200, `success` and its `campaign_id`. */
export function campaignOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      message: 'Message is queued for sending! Please check report for update',
      success: true,
      campaign_id: `11ec-8330-49701b2a-9992-${String(count).padStart(12, '0')}`,
    },
  };
}

/** SMS.to's error answer: `{ success: false, message, data, errors }`. */
export function errorOf(status: number, message: string, data: unknown = []): TestHttpReply {
  return { status, body: { success: false, message, data, errors: null } };
}

/** The 422 of an invalid `to`. */
export function invalidToOf(): TestHttpReply {
  return errorOf(422, 'Validation failed', { to: ['The to field is invalid.'] });
}
