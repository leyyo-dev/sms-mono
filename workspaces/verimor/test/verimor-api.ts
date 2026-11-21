import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up user name and API password. */
export const KEYS = {
  username: '908500000000',
  password: 'velo-secret',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How Verimor answers a new campaign: its id as plain text. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: String(20212 + count),
  };
}

/** Verimor's error answer: a status and a plain-text message (`INSUFFICIENT_CREDITS`). */
export function errorOf(status: number, text: string): TestHttpReply {
  return { status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: `${text}\n` };
}
