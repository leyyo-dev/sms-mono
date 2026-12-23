import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ILETIMERKEZI_CONFIG, SmsIletimerkezi } from '@leyyo/sms-iletimerkezi';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through iletiMerkezi when the key, the hash, a sender and the recipient are
// all set: SMS_ILETIMERKEZI_API_KEY, SMS_ILETIMERKEZI_API_HASH, SMS_ILETIMERKEZI_FROM (an approved
// sender id, or APITEST, which sends a fixed test text) and SMS_ILETIMERKEZI_TEST_TO. Skipped
// otherwise. It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_ILETIMERKEZI');
const isSet =
  env['apiKey'] !== undefined &&
  env['apiHash'] !== undefined &&
  env['from'] !== undefined &&
  env['testTo'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-iletimerkezi',
    target: 'İletimerkezi REST API v1',
    kind: 'account',
  });
  test('[sms-t147] reads the balance and sends one SMS through iletiMerkezi', async () => {
    attachFetch();
    const sms = SmsIletimerkezi.configure(SMS_ILETIMERKEZI_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-iletimerkezi live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
