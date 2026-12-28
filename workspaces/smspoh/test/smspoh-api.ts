import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key and secret, and its sender ID. */
export const KEYS = { apiKey: 'velo-key', apiSecret: 'velo-secret-4A7F', from: 'Velo' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** One entry of `messages`, as the documentation shows it. */
export function entryOf(
  to: string,
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    messageId: `id-${to}`,
    message: 'Hi',
    to,
    clientReference: '',
    scheduledAt: null,
    createdAt: '2025-01-20 15:01:17',
    messageCount: 1,
    from: 'Velo',
    network: 'MPT',
    type: 'sms.text',
    status: 'Accepted',
    test: false,
    ...extra,
  };
}

/** An answer with `messages`. */
export function sentOf(...messages: readonly unknown[]): TestHttpReply {
  return { status: 201, body: { messages } };
}

/** How SMSPoh answers when nothing is wrong. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  switch (request.path) {
    case '/send':
      return sentOf(entryOf(String(bodyOf(request)['to']).replace('+', '')));
    case '/account/get-balance':
      return { status: 201, body: { balance: 1_227_748, currency: 'MMK' } };
    default:
      return { status: 404 };
  }
}

/** An error answer: `status` in the body, and of the answer unless another one is given. */
export function errorOf(status: number, httpStatus = status): TestHttpReply {
  return { status: httpStatus, body: { name: 'Fake', message: 'fake', code: 0, status } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
