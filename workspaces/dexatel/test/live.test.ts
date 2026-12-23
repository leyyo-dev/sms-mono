import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_DEXATEL_CONFIG, SmsDexatel } from '@leyyo/sms-dexatel';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Dexatel when the account and the recipient are set:
// SMS_DEXATEL_API_KEY, SMS_DEXATEL_FROM and SMS_DEXATEL_TEST_TO. Skipped otherwise; it waits for
// an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_DEXATEL');
const isSet =
  env['apiKey'] !== undefined && env['from'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-dexatel',
    target: 'Dexatel Messages API v1',
    kind: 'account',
  });
  test('[sms-t944] sends one real SMS through Dexatel and answers its message id', async () => {
    attachFetch();
    const sms = SmsDexatel.configure(SMS_DEXATEL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-dexatel live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.results[0]?.messageId, undefined);
    } finally {
      await sms.close();
    }
  }, 60_000);
});
