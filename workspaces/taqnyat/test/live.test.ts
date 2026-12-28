import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_TAQNYAT_CONFIG, SmsTaqnyat } from '@leyyo/sms-taqnyat';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Taqnyat when the token, the sender and the recipient are set:
// SMS_TAQNYAT_TOKEN, SMS_TAQNYAT_FROM and SMS_TAQNYAT_TEST_TO. Skipped otherwise; it waits for an
// account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_TAQNYAT');
const isSet =
  env['token'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-taqnyat',
    target: 'Taqnyat SMS API v1',
    kind: 'account',
  });
  test('[sms-t1275] sends one real SMS through Taqnyat and answers its message id', async () => {
    attachFetch();
    const sms = SmsTaqnyat.configure(SMS_TAQNYAT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-taqnyat live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
