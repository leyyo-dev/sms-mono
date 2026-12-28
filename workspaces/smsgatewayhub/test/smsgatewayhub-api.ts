import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The account of the tests: a made-up API key, and made-up DLT ids. */
export const KEYS = {
  apiKey: 'velo-api-key',
  entityId: '1101000000000000001',
  dltTemplateId: '1107000000000000001',
};

/** The body of a send. */
export interface FakeSend {
  readonly Account: Readonly<Record<string, string>>;
  readonly Messages: readonly Readonly<Record<string, string>>[];
}

/** The JSON body of a request of the fake. */
export function bodyOf(request: TestHttpRequest | undefined): FakeSend {
  return JSON.parse(request?.text ?? '{}') as FakeSend;
}

/** A recipient SMSGatewayHub took, with the id of its message. */
export function takenOf(number: string, id = `BqTiw66A2UGLFV3D-${number}`): object {
  return { Number: number, MessageId: id };
}

/** An answer of SMSGatewayHub: its code, with a `200` unless `status` is given. */
export function answerOf(
  code: unknown,
  data: unknown = null,
  status = 200,
  jobId: unknown = data === null ? null : '20047',
): TestHttpReply {
  return {
    status,
    body: { ErrorCode: code, ErrorMessage: 'fake', JobId: jobId, MessageData: data },
  };
}

/** How SMSGatewayHub answers a send it takes for every recipient. */
export function sentOf(request: TestHttpRequest): TestHttpReply {
  return answerOf(
    '000',
    bodyOf(request).Messages.map((m) => takenOf(m['Number'] ?? '')),
  );
}
