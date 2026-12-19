import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsSkebby } from '@leyyo/sms-skebby';
import { KEYS } from './skebby-api.ts';

afterEach(() => {
  smses.$testReset();
});

describe('delivery reports', () => {
  test('[sms-t929] a report by GET (query) or POST (form), keyed by order_id; a wrong secret is refused', async () => {
    const sms = SmsSkebby.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const read = async (url: string, body = ''): Promise<unknown[]> =>
      (await sms.report({ url, headers: {}, body })).map((r) => [
        r.messageId,
        r.to ?? null,
        r.status,
        r.providerStatus,
        r.reason ?? null,
        r.at ?? null,
      ]);
    assert.deepEqual(
      await read(
        '/reports?secret=k&order_id=ord-1&recipient=%2B447700900123&status=DLVRD&delivery_date=20261218100000',
      ),
      [['ord-1', '+447700900123', 'delivered', 'DLVRD', null, null]],
    );
    const form = (status: string, recipient = '0012025550142'): string =>
      new URLSearchParams({ order_id: 'ord-2', recipient, status }).toString();
    assert.deepEqual(await read('/reports?secret=k', form('KO')), [
      ['ord-2', '+12025550142', 'rejected', 'KO', 'KO', null],
    ]);
    assert.deepEqual(await read('/reports?secret=k', form('TIMEOUT', '12025550142')), [
      ['ord-2', '+12025550142', 'expired', 'TIMEOUT', 'TIMEOUT', null],
    ]);
    assert.deepEqual(await read('/reports?secret=k', form('WAIT4DLVR')), [
      ['ord-2', '+12025550142', 'sent', 'WAIT4DLVR', null, null],
    ]);
    assert.deepEqual(await read('/reports?secret=k', form('DEMO')), [
      ['ord-2', '+12025550142', 'unknown', 'DEMO', 'DEMO', null],
    ]);
    const wrong = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=x', headers: {}, body: form('DLVRD') }),
    );
    assert.ok(wrong instanceof SmsReportSignatureError);
    const empty = await testTool.rejectionOf(
      sms.report({ url: '/reports?secret=k', headers: {}, body: 'status=DLVRD' }),
    );
    assert.ok(empty instanceof SmsReportSignatureError);
  });
});
