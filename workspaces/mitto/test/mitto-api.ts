import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = {
  apiKey: 'velo-mitto-test-key',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest): Readonly<Record<string, unknown>> {
  return JSON.parse(request.text) as Record<string, unknown>;
}

/** How `POST /sms` answers a sent message: 200, `responseCode: 0` and its `id`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      id: `715118ef01aa4480bbd67324${String(count).padStart(8, '0')}`,
      timestamp: '2026-12-18T09:51:06.3091182Z',
      textLength: 2,
      responseCode: 0,
      responseText: 'SMS sent',
    },
  };
}

/** Mitto's answer with a `responseCode` other than `0`, no id. */
export function codeOf(code: number, responseText: string, status = 200): TestHttpReply {
  return {
    status,
    body: { timestamp: '2026-12-18T09:51:06.3091182Z', responseCode: code, responseText },
  };
}

/** An error answer of the HTTP layer (the key, the whitelist, the server). */
export function errorOf(status: number, message: string): TestHttpReply {
  return { status, body: { message } };
}

/** The answer of an invalid receiver (`responseCode: 8`). */
export function invalidToOf(): TestHttpReply {
  return codeOf(8, 'Invalid receiver');
}
