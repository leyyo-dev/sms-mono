import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up username and API token. */
export const KEYS = {
  username: 'ops@velo.example',
  apiToken: 'velo-api-token',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How LabsMobile answers a request it took: its `subid` and the code `0`. */
export function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      subid: `65f33a88ceb${String(count).padStart(2, '0')}`,
      code: '0',
      message: 'Message has been successfully sent.',
    },
  };
}

/** LabsMobile's error answer; a `200` unless `status` is given. */
export function errorOf(code: string | number, status = 200): TestHttpReply {
  return {
    status,
    body: { subid: '65f7f7041385d', code, message: `Error ${String(code)} (fake)` },
  };
}

/** The answer of `GET /json/balance`. */
export function balanceOf(): TestHttpReply {
  return { status: 200, body: { code: 0, credits: '1023.10' } };
}
