import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The line of the tests: a made-up username and API key. */
export const KEYS = { username: 'veloline', apiKey: 'velo-key-4A7F' };

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** An answer of a send that took the message to `number`. */
export function sentOf(
  number: string,
  id: unknown = `id-${number}`,
  blocked = false,
): TestHttpReply {
  return {
    status: 201,
    body: {
      acknowledgment: 'Message queued for sending.',
      contacts: [{ id: 1, name: number, number, blocked }],
      message_id: id,
      scheduled_at: null,
      text: 'fake',
    },
  };
}

/** How SendHub answers a request when nothing is wrong. */
export function answerOf(request: TestHttpRequest): TestHttpReply {
  const contacts = bodyOf(request)['contacts'] as readonly string[] | undefined;
  return request.path === '/v1/messages' ? sentOf(contacts?.[0] ?? '') : { status: 404 };
}

/** An error answer: `{ error, status }`. */
export function errorOf(code: number, status = code): TestHttpReply {
  return { status, body: { error: 'fake', status: code } };
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
