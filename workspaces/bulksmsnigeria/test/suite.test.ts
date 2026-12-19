import { SmsBulksmsnigeria } from '@leyyo/sms-bulksmsnigeria';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms-testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { errorOf, KEYS, sentOf } from './bulksmsnigeria-api.ts';

/** BulkSMSNigeria's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<SmsSuiteFailure, FakeAnswer>> = {
  authentication: errorOf(401, 'BSNG-1000', 'Invalid or missing API token'),
  quota: errorOf(402, 'BSNG-3000', 'Insufficient wallet balance'),
  timeout: 'hang',
  rejected: errorOf(409, 'BSNG-2012', 'Duplicate message'),
  'invalid-number': errorOf(422, 'BSNG-2001', 'Invalid phone number format'),
  provider: errorOf(500, 'BSNG-5000', 'Internal server error'),
  unavailable: errorOf(503, 'BSNG-5001', 'Service temporarily unavailable'),
};

const api = useFakeApi(() => sentOf(api.delivered));

// The behaviour of every driver, against a fake of BulkSMSNigeria's REST API v2.
smsSuite(1, async () => {
  attachFetch();
  const sms = SmsBulksmsnigeria.create('suite')
    .configure({ ...KEYS, baseUrl: api.url(), from: 'Velo', callTimeoutMs: 1000 })
    .attach();
  await sms.connect();
  return {
    sms,
    // The API has no templates, no validity and no documented scheduling.
    refuses: ['template', 'validity', 'send-at'],
    failNext: (failure) => {
      api.next.push(FAILURES[failure]);
      return true;
    },
    deliveries: () => api.delivered,
  };
});
