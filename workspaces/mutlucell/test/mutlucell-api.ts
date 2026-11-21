import type { TestHttpReply } from '@leyyo/test';

/** The account of the tests: a made-up user name and password. */
export const KEYS = {
  username: 'velo',
  password: 'velo-secret',
};

/** Fictional Turkish numbers (area code 000, never assigned), in E.164. */
export const RECIPIENTS: readonly [string, string, string] = [
  '+900000000001',
  '+900000000002',
  '+900000000003',
];

/** A plain-text answer of the gateway. */
export function textOf(text: string, status = 200): TestHttpReply {
  return { status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: text };
}

/** How the gateway answers a new package: `$`, its id, `#` and the credits used. */
export function sentOf(count: number): TestHttpReply {
  return textOf(`$${String(34672 + count)}#1.0`);
}

/** How the gateway answers the credits: `$` and the credits left. */
export function balanceOf(): TestHttpReply {
  return textOf('$1250.0');
}
