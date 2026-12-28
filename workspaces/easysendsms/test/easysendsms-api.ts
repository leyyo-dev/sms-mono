import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key. */
export const KEYS = { apiKey: 'velo-key-4A7F' };

/** The path of a send. */
export const SEND_PATH = '/v1/rest/sms/send';

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** An answer of a send with these `messageIds`. */
export function idsOf(...messageIds: readonly unknown[]): TestHttpReply {
  return { status: 200, body: { status: 'OK', scheduled: 'Now', messageIds } };
}

/** How EasySendSMS answers a send it took: an id made of the number, so a test can tell them. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return idsOf(`OK: 69991a73-a560-429f-9c5a-${String(bodyOf(request)['to'])}`);
}

/** An error answer: `{ error, description }`. */
export function errorOf(error: number | string, status = 400): TestHttpReply {
  return { status, body: { error, description: 'fake' } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
