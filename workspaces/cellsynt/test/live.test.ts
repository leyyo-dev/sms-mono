import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_CELLSYNT_CONFIG, SmsCellsynt } from '@leyyo/sms-cellsynt';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through Cellsynt when the account and the recipient are set:
// SMS_CELLSYNT_USERNAME, SMS_CELLSYNT_PASSWORD and SMS_CELLSYNT_TEST_TO (SMS_CELLSYNT_FROM
// optional: the account's default sender without it). Skipped otherwise; it waits for an account.
// It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_CELLSYNT');
const isSet =
  env['username'] !== undefined && env['password'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-cellsynt',
    target: 'Cellsynt HTTP SMS gateway',
    kind: 'account',
  });
  test('[sms-t654] sends one real SMS through Cellsynt and answers its tracking id', async () => {
    attachFetch();
    const sms = SmsCellsynt.configure(SMS_CELLSYNT_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-cellsynt live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
