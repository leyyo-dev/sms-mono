import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsClicksend } from '@leyyo/sms-clicksend';
import { KEYS } from './clicksend-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The fields of a receipt, as ClickSend's `sms_receipt` schema names them. */
const RECEIPT = {
  timestamp_send: 1722565411,
  timestamp: 1722565420,
  message_id: '31BC271B-1E0C-45F6-9E7E-97186C46BB82',
  status_code: 201,
  status_text: 'Success: Message received on handset.',
  error_code: null,
  error_text: null,
  custom_string: null,
  subaccount_id: 563840,
  message_type: 'sms',
};

/** A receipt as a form body; `null` is written out. */
function formOf(fields: Readonly<Record<string, unknown>>): string {
  return new URLSearchParams(
    Object.entries(fields).map(([key, value]) => [key, String(value)]),
  ).toString();
}

describe('delivery reports', () => {
  test('[sms-t999] a receipt is one report by message_id, as JSON and as a form; a wrong secret or none is refused', async () => {
    const sms = SmsClicksend.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const expected = [
      {
        messageId: '31BC271B-1E0C-45F6-9E7E-97186C46BB82',
        status: 'delivered',
        providerStatus: '201',
        at: '2024-08-02T02:23:40.000Z',
      },
    ];
    const url = 'https://app.example/sms/clicksend?secret=k';
    assert.deepEqual(
      await sms.report({ url, headers: {}, body: JSON.stringify(RECEIPT) }),
      expected,
    );
    assert.deepEqual(await sms.report({ url, headers: {}, body: formOf(RECEIPT) }), expected);
    for (const refused of ['/sms/clicksend?secret=x', '/sms/clicksend']) {
      const error = await testTool.rejectionOf(
        sms.report({ url: refused, headers: {}, body: JSON.stringify(RECEIPT) }),
      );
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });

  test('[sms-t1000] the status follows status_code, error_code is the reason; no message_id gives no report, a broken JSON is refused', async () => {
    const sms = SmsClicksend.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = async (fields: Readonly<Record<string, unknown>>): Promise<unknown[]> => {
      const [report] = await sms.report({
        url: '/sms/clicksend?secret=k',
        headers: {},
        body: formOf({ ...RECEIPT, ...fields }),
      });
      return [report?.status, report?.providerStatus, report?.reason ?? null];
    };
    assert.deepEqual(await read({ status_code: 200 }), ['sent', '200', null]);
    assert.deepEqual(await read({ status_code: 300 }), ['unknown', '300', null]);
    assert.deepEqual(await read({ status_code: 301, error_code: 27 }), ['failed', '301', '27']);
    assert.deepEqual(await read({ status_code: 999 }), ['unknown', '999', null]);
    assert.deepEqual(
      await sms.report({
        url: '/sms/clicksend?secret=k',
        headers: {},
        body: JSON.stringify({ ...RECEIPT, message_id: null }),
      }),
      [],
    );
    const error = await testTool.rejectionOf(
      sms.report({ url: '/sms/clicksend?secret=k', headers: {}, body: '{"message_id":' }),
    );
    assert.ok(error instanceof SmsReportSignatureError);
  });
});
