import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsBandwidth } from '@leyyo/sms-bandwidth';
import { KEYS } from './bandwidth-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A status callback event of one message, as Bandwidth posts it. */
function eventOf(type: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type,
    time: '2026-12-18T10:00:05.160744Z',
    description: 'fake',
    to: '+447700900123',
    message: {
      id: '14762070468292kw2fuqty55yp2b2',
      time: '2026-12-18T10:00:00.000000Z',
      to: ['+447700900123'],
      from: '+12025550100',
      text: '',
      applicationId: KEYS.applicationId,
      owner: '+12025550100',
      direction: 'out',
      segmentCount: 1,
    },
    ...extra,
  };
}

describe('delivery reports', () => {
  test('[sms-t839] a JSON array of status callbacks is one report per event; the error code is the reason; other events give none', async () => {
    const sms = SmsBandwidth.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const reports = await sms.report({
      url: '/sms/bandwidth?secret=k',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        eventOf('message-sending'),
        eventOf('message-sent'),
        eventOf('message-delivered'),
        eventOf('message-failed', { errorCode: 4432, description: 'forbidden to country' }),
        eventOf('message-failed', { errorCode: 4360 }),
        eventOf('message-received'),
        eventOf('message-read'),
      ]),
    });
    assert.deepEqual(
      reports.map((r) => [r.status, r.providerStatus, r.reason]),
      [
        ['queued', 'message-sending', undefined],
        ['sent', 'message-sent', undefined],
        ['delivered', 'message-delivered', undefined],
        ['failed', 'message-failed', '4432'],
        ['expired', 'message-failed', '4360'],
      ],
    );
    assert.deepEqual(reports[2], {
      messageId: '14762070468292kw2fuqty55yp2b2',
      to: '+447700900123',
      status: 'delivered',
      providerStatus: 'message-delivered',
      at: '2026-12-18T10:00:05.160Z',
    });
    // A single event, not in an array, reads the same.
    const [one] = await sms.report({
      url: '/sms/bandwidth?secret=k',
      headers: {},
      body: JSON.stringify(eventOf('message-delivered')),
    });
    assert.equal(one?.status, 'delivered');
  });

  test('[sms-t840] a wrong or missing secret, or a body that is no JSON, is refused; no secret in the options is a developer error', async () => {
    const sms = SmsBandwidth.configure({ ...KEYS, reportSecret: 'k' }).attach();
    const body = JSON.stringify([eventOf('message-delivered')]);
    for (const url of ['/sms/bandwidth?secret=x', '/sms/bandwidth']) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError, url);
    }
    for (const bad of ['not json', '[1]', 'null']) {
      const e = await testTool.rejectionOf(
        sms.report({ url: '/sms/bandwidth?secret=k', headers: {}, body: bad }),
      );
      assert.ok(e instanceof SmsReportSignatureError, bad);
    }
    const none = SmsBandwidth.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(
        none.report({ url: '/sms/bandwidth?secret=k', headers: {}, body }),
      ),
      'leyyo.sms.report.no-secret',
    );
  });
});
