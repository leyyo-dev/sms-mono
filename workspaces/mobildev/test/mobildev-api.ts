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

/** A plain-text answer of the API. */
export function textOf(text: string, status = 200): TestHttpReply {
  return { status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: text };
}

/** How the API answers a sent message: `ID:` and its id. */
export function sentOf(count: number): TestHttpReply {
  return textOf(`ID: ${String(500032 + count)}`);
}

/** How the API answers the credits: the credits left, then the originators, a line each. */
export function balanceOf(): TestHttpReply {
  return textOf('9998\nVELO\nVELO RENT\n');
}
