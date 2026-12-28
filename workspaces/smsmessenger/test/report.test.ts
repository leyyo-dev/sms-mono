import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsSmsmessenger } from '@leyyo/sms-smsmessenger';
import { KEYS } from './smsmessenger-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The secret key of the "Developer settings" page of the tests. */
const SECRET = 'velo-made-up-secret';

const HOUR_MS = 60 * 60 * 1000;

/** A wall time as `nonce-date` has it (`yyyyMMddHHmmss`), in UTC. */
function dateOf(time: number): string {
  return new Date(time).toISOString().replace(/\D/g, '').slice(0, 14);
}

/** The parameters of a report, with `extra` over the usual ones. */
function paramsOf(extra: Record<string, string> = {}): Record<string, string> {
  return {
    nonce: '6110900b-a3e3-4ae7-9c80-c446086f8882',
    status: 'DELIVERED',
    messageId: '40124213',
    'nonce-date': dateOf(Date.now() + 5 * 60 * 1000),
    ...extra,
  };
}

/** The parameters with their checksum: over the values as they are, as the getting started guide. */
function signed(params: Record<string, string>, secret = SECRET): string {
  const text = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k] ?? ''}`)
    .join('&');
  const checksum = createHmac('sha1', secret).update(text).digest('hex');
  return new URLSearchParams({ ...params, checksum }).toString();
}

/** A connection that knows the secret. */
function attached(reportSecret = SECRET): SmsSmsmessenger {
  return SmsSmsmessenger.configure({ ...KEYS, reportSecret }).attach();
}

/** Reads a report posted as a form. */
function read(sms: SmsSmsmessenger, body: string): Promise<readonly SmsReport[]> {
  return sms.report({ url: '/sms/smsmessenger', headers: {}, body });
}

describe('delivery reports', () => {
  test('[sms-t1560] a signed report is one report, from a form body or the query of a POST; the statuses map', async () => {
    const sms = attached();
    const expected = [{ messageId: '40124213', status: 'delivered', providerStatus: 'DELIVERED' }];
    const report = signed(paramsOf({ campaign: 'shoe & campaign', dataField: 'R-1001 +50%' }));
    assert.deepEqual(await read(sms, report), expected);
    assert.deepEqual(
      await sms.report({ url: `https://velo.example/report?${report}`, headers: {}, body: '' }),
      expected,
    );
    const statuses: [string, string, string | undefined][] = [
      ['SCHEDULED', 'queued', undefined],
      ['SENT', 'sent', undefined],
      ['FAILED', 'failed', 'FAILED'],
      ['FAILED_REFUNDED', 'failed', 'FAILED_REFUNDED'],
      ['FAILED_OPTOUT', 'rejected', 'FAILED_OPTOUT'],
      ['UNKNOWN', 'unknown', 'UNKNOWN'],
      ['VELO', 'unknown', 'VELO'],
    ];
    for (const [given, status, reason] of statuses) {
      const [r] = await read(sms, signed(paramsOf({ status: given })));
      assert.equal(r?.status, status, given);
      assert.equal(r.reason, reason, given);
    }
  });

  test('[sms-t1561] the checksum of the REST API documentation, over URL-encoded values, is read as the docs give it', async (context) => {
    // The example of the page, signed with "secret"; its nonce-date is of 2014.
    context.onTestFinished(() => {
      Date.now = now;
    });
    const now = Date.now;
    Date.now = () => Date.UTC(2014, 4, 16, 10, 0);
    const example =
      'campaign=campaign&charset=UTF-8&dataField=data&date=201405161005&from=27726661234' +
      '&message=Test+Message&messageId=124567&nonce=e273f1776275974f1a120d8b92c5b3cb' +
      '&nonce-date=2014051610050102&to=27725551234';
    const checksum = 'a3bd75254890a862c64eeb5d8dd153d91c308161';
    const sms = attached('secret');
    // It is a reply, not a delivery report: checked, and no report.
    assert.deepEqual(await read(sms, `${example}&checksum=${checksum}`), []);
    const e = await testTool.rejectionOf(
      read(sms, `${example.replace('124567', '124568')}&checksum=${checksum}`),
    );
    assert.ok(e instanceof SmsReportSignatureError);
  });

  test('[sms-t1562] another checksum, a changed or an added parameter and none at all are refused', async () => {
    const sms = attached();
    const good = signed(paramsOf({ status: 'FAILED' }));
    const bodies = [
      signed(paramsOf(), 'another-secret'),
      good.replace('FAILED', 'DELIVERED'),
      `${good}&campaign=x`,
      good.replace(/checksum=\w+/, 'checksum='),
      good.replace(/&checksum=\w+/, ''),
      good.replace(/checksum=(\w{38})\w\w/, 'checksum=$1'),
      '',
      '{}',
    ];
    for (const body of bodies) {
      const e = await testTool.rejectionOf(read(sms, body));
      assert.ok(e instanceof SmsReportSignatureError, body);
    }
  });

  test('[sms-t1563] a nonce-date that is over in every time zone, or none, is refused', async () => {
    const sms = attached();
    const taken = [Date.now() - 11 * HOUR_MS, Date.now() + 14 * HOUR_MS];
    for (const time of taken) {
      const reports = await read(sms, signed(paramsOf({ 'nonce-date': dateOf(time) })));
      assert.equal(reports.length, 1);
    }
    for (const date of [dateOf(Date.now() - 13 * HOUR_MS), '20160120103235', '', 'soon']) {
      const e = await testTool.rejectionOf(read(sms, signed(paramsOf({ 'nonce-date': date }))));
      assert.ok(e instanceof SmsReportSignatureError, date);
    }
  });

  test('[sms-t1564] a report without an id or a status is checked and answers none', async () => {
    const sms = attached();
    assert.deepEqual(await read(sms, signed(paramsOf({ messageId: '' }))), []);
    assert.deepEqual(await read(sms, signed(paramsOf({ status: ' ' }))), []);
  });

  test('[sms-t1565] no secret is a developer error, and the secret is in no error', async () => {
    const none = SmsSmsmessenger.named('none').configure(KEYS).attach();
    assert.equal(
      await testTool.rejectionCodeOf(read(none, signed(paramsOf()))),
      'leyyo.sms.smsmessenger.no-report-secret',
    );
    const e = await testTool.rejectionOf(read(attached(), signed(paramsOf(), 'x')));
    assert.ok(e instanceof SmsReportSignatureError);
    assert.equal(JSON.stringify([e.params, e.sensitive, e.message]).includes(SECRET), false);
  });
});
