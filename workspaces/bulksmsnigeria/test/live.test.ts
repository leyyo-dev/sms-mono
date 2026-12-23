import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_BULKSMSNIGERIA_CONFIG, SmsBulksmsnigeria } from '@leyyo/sms-bulksmsnigeria';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through BulkSMSNigeria when the token, the sender and the recipient are set:
// SMS_BULKSMSNIGERIA_API_TOKEN, SMS_BULKSMSNIGERIA_FROM and SMS_BULKSMSNIGERIA_TEST_TO. Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_BULKSMSNIGERIA');
const isSet =
  env['apiToken'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-bulksmsnigeria',
    target: 'BulkSMSNigeria REST API v2',
    kind: 'account',
  });
  test('[sms-t917] sends one real SMS through BulkSMSNigeria and answers its message id', async () => {
    attachFetch();
    const sms = SmsBulksmsnigeria.configure(SMS_BULKSMSNIGERIA_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-bulksmsnigeria live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
