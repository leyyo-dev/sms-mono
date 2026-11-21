import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The credentials of the tests: a made-up API key and hash. */
export const KEYS = {
  apiKey: 'a1b2c3d4e5f6',
  apiHash: 'f6e5d4c3b2a1',
};

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): Record<string, unknown> {
  return JSON.parse(request?.text ?? '{}') as Record<string, unknown>;
}

/** How iletiMerkezi answers a new order: `200` and the order's id. */
function sentOf(count: number): TestHttpReply {
  return {
    status: 200,
    body: {
      response: {
        status: { code: 200, message: 'İşlem başarılı' },
        order: { id: String(312891245 + count) },
      },
    },
  };
}

/** How iletiMerkezi answers the balance. */
function balanceOf(): TestHttpReply {
  return {
    status: 200,
    body: {
      response: {
        status: { code: 200, message: 'İşlem başarılı' },
        balance: { amount: '0', sms: '100' },
      },
    },
  };
}

/** The fake's answer: the balance or a new order. */
export function answerOf(request: TestHttpRequest, count: number): TestHttpReply {
  return request.path.startsWith('/v1/get-balance') ? balanceOf() : sentOf(count);
}

/** iletiMerkezi's error answer: `response.status` only, with the code as the HTTP status too. */
export function errorOf(code: number, status = code): TestHttpReply {
  return {
    status,
    body: { response: { status: { code, message: `Hata ${String(code)} (fake)` } } },
  };
}
