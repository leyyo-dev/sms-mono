import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The API key and the application of the tests. */
export const KEYS = { secretId: 'AKIDvelo', secretKey: 'velo-secret', smsSdkAppId: '1400006666' };

/** The numbers of a request of the fake: its `PhoneNumberSet`. */
function numbersOf(request: TestHttpRequest): readonly string[] {
  const body = request.body as { PhoneNumberSet?: unknown } | undefined;
  return Array.isArray(body?.PhoneNumberSet) ? (body.PhoneNumberSet as string[]) : [];
}

/**
 * How Tencent answers `SendSms`: a status per number, `Ok` with its serial number and `Fee`, or
 * the `Code` of `refused` for the numbers in it.
 */
export function sentOf(
  request: TestHttpRequest,
  count: number,
  fee = 1,
  refused: Readonly<Record<string, string>> = {},
): TestHttpReply {
  return {
    body: {
      Response: {
        SendStatusSet: numbersOf(request).map((phone, index) => {
          const code = refused[phone];
          return code === undefined
            ? {
                SerialNo: `5000:${String(count)}-${String(index)}`,
                PhoneNumber: phone,
                Fee: fee,
                SessionContext: '',
                Code: 'Ok',
                Message: 'send success',
                IsoCode: 'GB',
              }
            : {
                SerialNo: '',
                PhoneNumber: phone,
                Fee: 0,
                SessionContext: '',
                Code: code,
                Message: `${code} (fake)`,
                IsoCode: 'GB',
              };
        }),
        RequestId: `req-${String(count)}`,
      },
    },
  };
}

/** A status of one number that Tencent refused with `code`, alone in the answer. */
export function statusOf(phone: string, code: string): TestHttpReply {
  return {
    body: {
      Response: {
        SendStatusSet: [
          { SerialNo: '', PhoneNumber: phone, Fee: 0, Code: code, Message: `${code} (fake)` },
        ],
        RequestId: 'req-status',
      },
    },
  };
}

/** Tencent's error answer: 200 with `Response.Error`. */
export function errorOf(code: string): TestHttpReply {
  return {
    body: {
      Response: { Error: { Code: code, Message: `${code} (fake)` }, RequestId: 'req-error' },
    },
  };
}
