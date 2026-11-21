import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up Account SID and Auth Token. */
export const KEYS = {
  accountSid: `AC${'0'.repeat(31)}1`,
  authToken: 'velo-token',
};

/** The form of a request of the fake. */
export function formOf(request: TestHttpRequest): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request.text));
}

/** How Twilio answers a new message: its SID, `queued`, the parts as a string. */
export function sentOf(count: number, segments = '1'): TestHttpReply {
  return {
    status: 201,
    body: {
      sid: `SM${String(count).padStart(32, '0')}`,
      status: 'queued',
      num_segments: segments,
      error_code: null,
    },
  };
}

/** Twilio's error answer: `{ code, message, more_info, status }`. */
export function errorOf(status: number, code: number): TestHttpReply {
  return {
    status,
    body: {
      code,
      message: `Error ${String(code)} (fake)`,
      more_info: `https://www.twilio.com/docs/errors/${String(code)}`,
      status,
    },
  };
}
