import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { DeveloperError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsVonage } from '@leyyo/sms-vonage';
import { KEYS } from './vonage-api.ts';

afterEach(() => {
  smses.$testReset();
});

const DLR = {
  msisdn: '905550000001',
  to: 'Velo',
  'network-code': '28601',
  messageId: '0A0000000123ABCD1',
  status: 'expired',
  'err-code': '1',
  'message-timestamp': '2026-11-26 10:00:00',
};

describe('delivery reports', () => {
  test('[sms-t281] a receipt with the secret of its address is one report, msisdn the recipient', async () => {
    const sms = SmsVonage.configure({ ...KEYS, reportSecret: 's3cret' }).attach();
    const reports = await sms.report({
      url: 'https://velo.example/dlr?secret=s3cret',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(DLR),
    });
    assert.deepEqual(reports, [
      {
        messageId: '0A0000000123ABCD1',
        to: '+905550000001',
        status: 'expired',
        providerStatus: 'expired',
        reason: '1',
        at: '2026-11-26T10:00:00.000Z',
      },
    ]);
    const query = await sms.report({
      url: `https://velo.example/dlr?secret=s3cret&${new URLSearchParams({ ...DLR, status: 'delivered', 'err-code': '0' }).toString()}`,
      headers: {},
      body: '',
    });
    assert.deepEqual(
      query.map((r) => [r.status, r.reason]),
      [['delivered', undefined]],
    );
  });

  test('[sms-t282] another secret or none is refused; a connection without one is a developer error', async () => {
    const sms = SmsVonage.configure({ ...KEYS, reportSecret: 's3cret' }).attach();
    for (const url of ['https://velo.example/dlr?secret=other', 'https://velo.example/dlr']) {
      const error = await testTool.rejectionOf(
        sms.report({ url, headers: {}, body: JSON.stringify(DLR) }),
      );
      assert.ok(error instanceof SmsReportSignatureError, url);
    }
    const open = SmsVonage.named('open').configure(KEYS).attach();
    const error = (await testTool.rejectionOf(
      open.report({ url: 'https://velo.example/dlr?secret=', headers: {}, body: '{}' }),
    )) as DeveloperError;
    assert.equal(error.code, 'leyyo.sms.report.no-secret');
  });
});
