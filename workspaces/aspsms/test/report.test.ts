import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testTool } from '@leyyo/core/testing';
import { SmsReportSignatureError, smses, type SmsReport } from '@leyyo/sms';
import { SmsAspsms } from '@leyyo/sms-aspsms';
import { KEYS } from './aspsms-api.ts';

afterEach(() => {
  smses.$testReset();
});

/** The reports of a call of the callback address with `query`. */
function reportsOf(query: string): Promise<readonly SmsReport[]> {
  const sms = SmsAspsms.configure({ ...KEYS, reportSecret: 'k' }).attach();
  return sms.report({ url: `/sms/aspsms?${query}`, headers: {}, body: '' }).finally(() => {
    smses.$testReset();
  });
}

describe('delivery notifications', () => {
  test('[sms-t1150] the status, the number, the reason and the time of a notification, by its transaction id', async () => {
    const cases: [string, SmsReport][] = [
      [
        'TRN=a1&RCPNT=%2B447700900123&DST=0&RSN=000&DSCTSUTC=2026-12-28T10:00:05Z&ID=',
        {
          messageId: 'a1',
          to: '+447700900123',
          status: 'delivered',
          providerStatus: '0',
          at: '2026-12-28T10:00:05.000Z',
        },
      ],
      [
        // The `+` of the number and of the offset not encoded; the id appended at the end.
        'TRN=a2&RCPNT=+447700900123&DST=2&RSN=107&DSCTSUTC=2026-12-28T10:00:05+00:00&ID=a2',
        {
          messageId: 'a2',
          to: '+447700900123',
          status: 'failed',
          providerStatus: '2',
          reason: '107',
          at: '2026-12-28T10:00:05.000Z',
        },
      ],
      [
        // Without a zone the time is UTC, as documented.
        'TRN=a3&RCPNT=00447700900123&DST=1&RSN=108&DSCTSUTC=2026-12-28T10:00:05&ID=',
        {
          messageId: 'a3',
          to: '+447700900123',
          status: 'sent',
          providerStatus: '1',
          at: '2026-12-28T10:00:05.000Z',
        },
      ],
      [
        'TRN=a4&RCPNT=0790000000&DST=9&RSN=&DSCTSUTC=28122026100005&ID=',
        { messageId: 'a4', status: 'unknown', providerStatus: '9' },
      ],
      [
        // Tags left as they are: only the appended id is read.
        'TRN=<TRN>&RCPNT=<RCPNT>&DST=<DST>&RSN=<RSN>&DSCTSUTC=<DSCTSUTC>&ID=a5',
        { messageId: 'a5', status: 'unknown', providerStatus: '' },
      ],
    ];
    for (const [query, report] of cases) {
      assert.deepEqual(await reportsOf(`secret=k&${query}`), [report]);
    }
    assert.deepEqual(await reportsOf('secret=k&DST=0'), []);
  });

  test('[sms-t1151] a wrong or missing secret is refused', async () => {
    for (const query of ['secret=x&TRN=a1&DST=0', 'TRN=a1&DST=0']) {
      const error = await testTool.rejectionOf(reportsOf(query));
      assert.ok(error instanceof SmsReportSignatureError);
    }
  });
});
