import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up user name and password. */
export const KEYS = {
  username: 'velo',
  password: 'velo-secret',
};

/** The form of a request of the fake. */
export function formOf(request: TestHttpRequest | undefined): Readonly<Record<string, string>> {
  return Object.fromEntries(new URLSearchParams(request?.text ?? ''));
}

/** How Cellsynt answers an accepted send: `OK:` and a tracking id per part, comma separated. */
export function sentOf(count: number, parts = 1): TestHttpReply {
  const ids = Array.from({ length: parts }, (_, i) =>
    (count * 10 + i).toString(16).padStart(32, '0'),
  );
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=UTF-8' },
    body: `OK: ${ids.join(',')}\n`,
  };
}

/** A plain-text answer of the gateway (`Error: <text>`), with a status. */
export function textOf(text: string, status = 200): TestHttpReply {
  return { status, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: `${text}\n` };
}
