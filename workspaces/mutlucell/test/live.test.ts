import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_MUTLUCELL_CONFIG, SmsMutlucell } from '@leyyo/sms-mutlucell';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Mutlucell when the account and the recipient are set:
// SMS_MUTLUCELL_USERNAME, SMS_MUTLUCELL_PASSWORD and SMS_MUTLUCELL_TEST_TO (a Turkish number;
// SMS_MUTLUCELL_FROM optional). Skipped otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_MUTLUCELL');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-mutlucell',
    target: 'Mutlucell XML SMS gateway',
    kind: 'account',
  });
  test('[sms-t169] reads the credits and sends one SMS through Mutlucell', async () => {
    attachFetch();
    const sms = SmsMutlucell.configure(SMS_MUTLUCELL_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-mutlucell live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
