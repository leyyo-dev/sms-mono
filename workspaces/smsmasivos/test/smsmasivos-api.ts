import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo/key+4A7F' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The numbers of a send, ten digits each. */
function numbersOf(request: TestHttpRequest | undefined): readonly string[] {
  const { numbers } = bodyOf(request);
  return typeof numbers === 'string' ? numbers.split(',') : [];
}

/** The reference the fake gives a number. */
function referenceOf(number: string): string {
  return `ref-${number.slice(-4)}`;
}

/** An error of SMS Masivos: `success: false` with its code, with a `400` unless `status` is given. */
export function errorOf(code: string, status = 400): TestHttpReply {
  return { status, body: { success: false, message: 'something (fake)', status, code } };
}

/** The answer of a send that names these numbers. */
export function answerOf(numbers: readonly string[]): TestHttpReply {
  return {
    status: 200,
    body: {
      success: true,
      message: 'sent_messages',
      status: 200,
      code: 'sms_11',
      total_messages: numbers.length,
      references: numbers.map((n) => ({ reference: referenceOf(n), number: `52${n}` })),
      credit: 3,
    },
  };
}

/** How SMS Masivos answers: the credit, or a reference per number. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return request.path === '/credits/consult'
    ? { status: 200, body: { success: true, credit: 182 } }
    : answerOf(numbersOf(request));
}
