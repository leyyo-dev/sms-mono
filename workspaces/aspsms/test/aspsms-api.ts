import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up userkey and password. */
export const KEYS = {
  userKey: 'VELOUSERKEY01',
  password: 'velo-aspsms-password',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** The transaction ids of a send, by recipient. */
export function transactionsOf(request: TestHttpRequest | undefined): Map<string, string> {
  const recipients = bodyOf(request)['Recipients'];
  return new Map(
    (Array.isArray(recipients) ? recipients : []).map((r: unknown): [string, string] => {
      const [number = '', id = ''] = String(r).split(':');
      return [number, id];
    }),
  );
}

/** ASPSMS's answer: a status in a `200`, its JSON sent as `text/html`. */
export function statusOf(code: number, extra: Record<string, string> = {}): TestHttpReply {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: JSON.stringify({
      ...extra,
      StatusCode: String(code),
      StatusInfo: code === 1 ? 'OK' : `Status ${String(code)} (fake)`,
    }),
  };
}
