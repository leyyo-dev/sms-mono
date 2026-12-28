import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses } from '@leyyo/sms';
import { SmsAltiria } from '@leyyo/sms-altiria';
import { KEYS } from './altiria-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** A connection that takes reports. */
function reporting(): SmsAltiria {
  return SmsAltiria.configure({ ...KEYS, reportSecret: 'k' }).attach();
}

/** The address of a report of a message, its escapes filled in. */
function urlOf(status: string, secret = 'k'): string {
  return `/sms/altiria?secret=${secret}&id=5f3fbce6126a1&phone=447700900123&status=${status}`;
}

/** The form of an event notification of the account. */
function formOf(fields: Readonly<Record<string, string>>): string {
  return new URLSearchParams({
    id: '5f3fbce6126a1',
    channel: 'sms',
    contactId: '12',
    campaignId: '100000',
    event: 'delivered',
    eventDate: '2026-12-18 10:00:00',
    ...fields,
  }).toString();
}

describe('delivery reports', () => {
  test('[sms-t1253] the GET of a message: its id, the number in E.164, the status mapped', async () => {
    const sms = reporting();
    const cases: [string, string, string | undefined][] = [
      ['DELIVRD', 'delivered', undefined],
      ['ACCEPTD', 'sent', undefined],
      ['EXPIRED', 'expired', 'EXPIRED'],
      ['UNDELIV', 'failed', 'UNDELIV'],
      ['DELETED', 'failed', 'DELETED'],
      ['REJECTD', 'rejected', 'REJECTD'],
      ['UNKNOWN', 'unknown', 'UNKNOWN'],
      ['RECEIVED', 'unknown', 'RECEIVED'],
      ['VELO', 'unknown', 'VELO'],
    ];
    for (const [given, status, reason] of cases) {
      assert.deepEqual(await sms.report({ url: urlOf(given), headers: {}, body: '' }), [
        {
          messageId: '5f3fbce6126a1',
          to: '+447700900123',
          status,
          providerStatus: given,
          ...(reason === undefined ? {} : { reason }),
        },
      ]);
    }
    assert.deepEqual(
      await sms.report({ url: '/sms/altiria?secret=k&status=DELIVRD', headers: {}, body: '' }),
      [],
    );
  });

  test('[sms-t1254] the form POST of an event; other channels and events are skipped', async () => {
    const sms = reporting();
    const url = '/sms/altiria?secret=k';
    const cases: [Record<string, string>, string | undefined][] = [
      [{}, 'delivered'],
      [{ event: 'sent' }, 'sent'],
      [{ event: 'undelivered' }, 'failed'],
      [{ event: 'expired' }, 'expired'],
      [{ event: 'rejected' }, 'rejected'],
      [{ event: 'clicked' }, undefined],
      [{ event: 'unsubscribed' }, undefined],
      [{ channel: 'mailing' }, undefined],
      // Sent from the web: no id.
      [{ id: '' }, undefined],
    ];
    for (const [fields, status] of cases) {
      const reports = await sms.report({ url, headers: {}, body: formOf(fields) });
      assert.deepEqual(
        reports.map((r) => [r.messageId, r.status]),
        status === undefined ? [] : [['5f3fbce6126a1', status]],
        JSON.stringify(fields),
      );
    }
  });

  test('[sms-t1255] a wrong secret is refused, for both forms', async () => {
    const sms = reporting();
    for (const [url, body] of [
      [urlOf('DELIVRD', 'x'), ''],
      ['/sms/altiria', formOf({ secret: 'k' })],
    ] as const) {
      const e = await testTool.rejectionOf(sms.report({ url, headers: {}, body }));
      assert.ok(e instanceof SmsReportSignatureError);
    }
  });
});
