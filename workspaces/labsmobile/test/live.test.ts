import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_LABSMOBILE_CONFIG, SmsLabsmobile } from '@leyyo/sms-labsmobile';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through LabsMobile when the account and the recipient are set:
// SMS_LABSMOBILE_USERNAME, SMS_LABSMOBILE_API_TOKEN and SMS_LABSMOBILE_TEST_TO
// (SMS_LABSMOBILE_FROM optional: the account's default sender without it). Skipped otherwise; it
// waits for an account. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_LABSMOBILE');
const isSet =
  env['username'] !== undefined && env['apiToken'] !== undefined && env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-labsmobile',
    target: 'LabsMobile http/POST JSON API',
    kind: 'account',
  });
  test('[sms-t1235] sends one real SMS through LabsMobile and answers the subid of its request', async () => {
    attachFetch();
    const sms = SmsLabsmobile.configure(SMS_LABSMOBILE_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-labsmobile live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
