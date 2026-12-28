import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsIsms } from '@leyyo/sms-isms';
import { KEYS } from './isms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The reports of a GET of the callback address with `query`. */
function reportsOf(query: string): Promise<readonly SmsReport[]> {
  const sms = SmsIsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms.report({ url: `/sms/isms${query}`, headers: {}, body: '' }).finally(() => {
    smses.$testReset();
  });
}

describe('delivery reports', () => {
  test('[sms-t1599] the status and the number, by trx_id; also after a second question mark; DELIVERED is only the operator', async () => {
    for (const [code, status, reason] of [
      ['DELIVERED', 'sent'],
      ['SENT', 'sent'],
      ['ACCEPTED', 'sent'],
      ['PENDING', 'queued'],
      ['UNDELIVERED', 'failed', 'UNDELIVERED'],
      ['FAIL', 'rejected', 'FAIL'],
      ['OTHER', 'unknown'],
    ] as const) {
      const report = {
        messageId: 'x7',
        to: '+447700900123',
        status,
        providerStatus: code,
        ...(reason === undefined ? {} : { reason }),
      };
      const fields = `msisdn=447700900123&trx_id=x7&dn_status=${code}`;
      assert.deepEqual(await reportsOf(`?secret=k&${fields}`), [report]);
      assert.deepEqual(await reportsOf(`?secret=k?${fields}`), [report]);
    }
    assert.deepEqual(await reportsOf('?secret=k&msisdn=447700900123&dn_status=SENT'), []);
  });

  test('[sms-t1600] a wrong or missing secret is refused', async () => {
    for (const query of ['?secret=x&trx_id=x7', '?trx_id=x7', '']) {
      const e = await testTool.rejectionOf(reportsOf(query));
      assert.ok(e instanceof SmsReportSignatureError);
    }
  });
});
