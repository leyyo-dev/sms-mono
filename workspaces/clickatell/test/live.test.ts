import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CLICKATELL_CONFIG, SmsClickatell } from '@leyyo/sms-clickatell';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Clickatell when the integration and the recipient are set:
// SMS_CLICKATELL_API_KEY and SMS_CLICKATELL_TEST_TO (SMS_CLICKATELL_FROM is optional). Skipped
// otherwise; it waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_CLICKATELL');
const isSet = env['apiKey'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-clickatell',
    target: 'Clickatell One API v1',
    kind: 'account',
  });
  test('[sms-t667] sends one real SMS through Clickatell and answers its message id', async () => {
    attachFetch();
    const sms = SmsClickatell.configure(SMS_CLICKATELL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-clickatell live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
