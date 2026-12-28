import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsPrimotexto } from '@leyyo/sms-primotexto';
import { KEYS } from './primotexto-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** An event of a webhook, in the shape of Primotexto's docs, with `extra` over it. */
function eventOf(event: unknown, extra: object = {}): Record<string, unknown> {
  return {
    snapshotId: 37924260,
    accountId: '5315a282e4b0656b1a95b114',
    campaignId: '57d2bb266004e5621ee230de',
    contact: { id: '57d2bb366004e5621ee230df', identifier: '+447700900123', countryCode: 44 },
    event,
    eventDate: 1473429780000,
    ...extra,
  };
}

/** Reads an event sent to the address with `secret`. */
function read(sms: SmsPrimotexto, event: object, secret = 'k'): Promise<readonly SmsReport[]> {
  return sms.report({
    url: `/sms/primotexto?secret=${secret}`,
    headers: {},
    body: JSON.stringify(event),
  });
}

describe('delivery reports', () => {
  test('[sms-t1311] an event answers one report: the snapshotId, the number, the status and the time', async () => {
    const sms = SmsPrimotexto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    assert.deepEqual(await read(sms, eventOf('delivered')), [
      {
        messageId: '37924260',
        to: '+447700900123',
        status: 'delivered',
        providerStatus: 'delivered',
        at: '2016-09-09T14:03:00.000Z',
      },
    ]);
    const cases: [string, string, string | null][] = [
      ['submitted', 'sent', null],
      ['sent', 'sent', null],
      ['bounced', 'failed', 'bounced'],
      ['error', 'failed', 'error'],
      ['velo', 'unknown', 'velo'],
    ];
    for (const [event, status, reason] of cases) {
      const [report] = await read(sms, eventOf(event));
      assert.equal(report?.status, status, event);
      assert.equal(report.reason ?? null, reason, event);
    }
  });

  test('[sms-t1312] what the recipient did, and an event without an id, answer no report; a field that cannot be read is left out', async () => {
    const sms = SmsPrimotexto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    for (const event of ['reply', 'opened', 'unsubscribed']) {
      assert.deepEqual(await read(sms, eventOf(event, { replyMessage: 'STOP' })), [], event);
    }
    assert.deepEqual(await read(sms, eventOf('delivered', { snapshotId: null })), []);
    const odd = { contact: { identifier: '0700000000' }, eventDate: 'yesterday' };
    assert.deepEqual(await read(sms, eventOf('delivered', odd)), [
      { messageId: '37924260', status: 'delivered', providerStatus: 'delivered' },
    ]);
    assert.deepEqual(await read(sms, eventOf(undefined, { contact: null, eventDate: 9e15 })), [
      { messageId: '37924260', status: 'unknown', providerStatus: '' },
    ]);
  });

  test('[sms-t1313] a wrong secret and a body that is no JSON are refused; no reportSecret is a mistake of the setup', async () => {
    const sms = SmsPrimotexto.configure({ ...KEYS, reportSecret: 'k' }).attach();
    await assert.rejects(read(sms, eventOf('delivered'), 'x'), SmsReportSignatureError);
    await assert.rejects(
      sms.report({ url: '/sms/primotexto?secret=k', headers: {}, body: 'event=delivered' }),
      SmsReportSignatureError,
    );
    const none = SmsPrimotexto.named('no-secret').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(read(none, eventOf('delivered'))),
      'leyyo.sms.report.no-secret',
    );
  });
});
