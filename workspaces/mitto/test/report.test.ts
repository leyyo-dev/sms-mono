import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsMitto } from '@leyyo/sms-mitto';
import { KEYS } from './mitto-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The query of a GET delivery report of Mitto, with the secret of the address. */
function queryOf(status: string, errorcode = '0'): string {
  return new URLSearchParams({
    secret: 'k',
    msgid: 'd8d9505a-161b-4776-9efb-4939d5b02e99',
    sendtime: '2026-12-18 09:51:06',
    status,
    receiver: '447700900123',
    mcc: '234',
    mnc: '10',
    cost: '1.4',
    errorcode,
    sendtimestamp: '1797587466',
    reference: 'R-1001',
  }).toString();
}

describe('delivery reports', () => {
  test('[sms-t786] a GET report is one report from its query; the statuses map, errorcode the reason', async () => {
    const sms = SmsMitto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const delivered = await sms.report({
      url: `/sms/mitto?${queryOf('DELIVERED')}`,
      headers: {},
      body: '',
    });
    assert.deepEqual(delivered, [
      {
        messageId: 'd8d9505a-161b-4776-9efb-4939d5b02e99',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'DELIVERED',
        at: new Date(1797587466 * 1000).toISOString(),
      },
    ]);
    const statuses: [string, string, string, string | undefined][] = [
      ['SENT', '0', 'sent', undefined],
      ['BUFFERED', '27', 'sent', undefined],
      ['UNDELIVERED', '1', 'failed', '1'],
      ['FAILED', '0', 'rejected', 'FAILED'],
      ['EXPIRED', '27', 'expired', '27'],
      ['ACCEPTED', '0', 'unknown', 'ACCEPTED'],
    ];
    for (const [given, code, status, reason] of statuses) {
      const [r] = await sms.report({
        url: `/sms/mitto?${queryOf(given, code)}`,
        headers: {},
        body: '',
      });
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
    }
  });

  test('[sms-t787] a POST report reads its JSON or form body, keys in any case; a wrong or missing secret is refused', async () => {
    const sms = SmsMitto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const [json] = await sms.report({
      url: '/sms/mitto?secret=k',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        MsgId: 'a1',
        Status: 'UNDELIVERED',
        Receiver: '+12025550142',
        ErrorCode: 6,
      }),
    });
    assert.deepEqual(
      [json?.messageId, json?.to, json?.status, json?.reason],
      ['a1', '+12025550142', 'failed', '6'],
    );
    const [form] = await sms.report({
      url: '/sms/mitto?secret=k',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'msgid=a2&status=DELIVERED&receiver=12025550143&errorcode=0',
    });
    assert.deepEqual(
      [form?.messageId, form?.to, form?.status],
      ['a2', '+12025550143', 'delivered'],
    );
    assert.deepEqual(
      await sms.report({ url: '/sms/mitto?secret=k&status=SENT', headers: {}, body: '' }),
      [],
    );
    for (const url of ['/sms/mitto?secret=x&msgid=a3', '/sms/mitto?msgid=a3']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body: '' }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    const none = SmsMitto.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/mitto?secret=k&msgid=a3', headers: {}, body: '' }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});
