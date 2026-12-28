import { createServer } from 'node:net';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key, which a path must encode. */
export const KEYS = { apiKey: 'velo/key+4A7F' };

/** The API key as the path of the address holds it. */
export const ENCODED_KEY = encodeURIComponent(KEYS.apiKey);

/** One message of an answer. */
export interface Entry {
  readonly messageid?: number;
  readonly status?: number;
  readonly receptor?: string;
}

/** The fields of the form body of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** An answer of Kavenegar; its HTTP status is its code, unless one is given. */
export function answerOf(code: number, entries: unknown = null, status = code): TestHttpReply {
  return { status, body: { return: { status: code, message: 'fake' }, entries } };
}

/** An answer of messages, one per entry. */
export function entriesOf(...entries: readonly Entry[]): TestHttpReply {
  return answerOf(
    200,
    entries.map((e) => ({ message: 'fake', statustext: 'fake', sender: '10004346', ...e })),
  );
}

/** A number as Kavenegar answers it: an Iranian one from its `0`, another from `00`. */
function receptorOf(given: string): string {
  return given.replace(/^0098/, '0');
}

/** How Kavenegar answers a request it queued: one message per number of `receptor`. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  const receptors = (formOf(request)['receptor'] ?? '').split(',');
  return entriesOf(
    ...receptors.map((r, i) => ({ messageid: 8792343 + i, status: 1, receptor: receptorOf(r) })),
  );
}

/** The address of a port nothing listens on: one the system gave, closed again. */
export async function closedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
}
