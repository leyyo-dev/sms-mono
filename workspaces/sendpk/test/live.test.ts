import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_SENDPK_CONFIG, SmsSendpk } from '@leyyo/sms-sendpk';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends one real SMS through SendPK when the account, its sender, a template and the recipient are
// set: SMS_SENDPK_API_KEY, SMS_SENDPK_FROM, SMS_SENDPK_TEST_TEMPLATE (the id of an approved
// template without variables) and SMS_SENDPK_TEST_TO. Skipped otherwise; it waits for an account.
// It prints nothing: no secret, no number.
const env = testTool.envOf('SMS_SENDPK');
const isSet = ['apiKey', 'from', 'testTemplate', 'testTo'].every((k) => env[k] !== undefined);

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-sendpk',
    target: 'SendPK HTTP API',
    kind: 'account',
  });
  test('[sms-t1358] sends one real SMS through SendPK and answers its id', async () => {
    attachFetch();
    const sms = SmsSendpk.configure(SMS_SENDPK_CONFIG).attach();
    config.load({ sources: [envSource()] });
    await sms.connect();
    try {
      await sms.ping();
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        template: { id: env['testTemplate'] ?? '' },
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
    }
  }, 60_000);
});
