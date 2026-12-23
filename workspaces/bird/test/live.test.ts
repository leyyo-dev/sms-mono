import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_BIRD_CONFIG, SmsBird } from '@leyyo/sms-bird';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Bird when the account and the recipient are set:
// SMS_BIRD_API_KEY, SMS_BIRD_FROM and SMS_BIRD_TEST_TO. Skipped otherwise; it waits for
// an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_BIRD');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({ package: '@leyyo/sms-bird', target: 'Bird SMS API v1', kind: 'account' });
  test('[sms-t1037] sends one real SMS through Bird and answers its message id', async () => {
    attachFetch();
    const sms = SmsBird.configure(SMS_BIRD_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-bird live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.results[0]?.messageId, undefined);
    } finally {
      await sms.close();
    }
  }, 60_000);
});
