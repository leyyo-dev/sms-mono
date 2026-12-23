import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, envSource, provider } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';
import { SMS_ALIBABA_CONFIG, SmsAlibaba } from '@leyyo/sms-alibaba';
import { attachFetch } from './fake-api.ts';
import { vitestKit } from '@leyyo/test/vitest';

// Sends real SMS through Alibaba Cloud when the AccessKey and the recipient are set:
// SMS_ALIBABA_ACCESS_KEY_ID, SMS_ALIBABA_ACCESS_KEY_SECRET and SMS_ALIBABA_TEST_TO, with
// SMS_ALIBABA_BASE_URL for the region (Singapore's for an international account). sms-t64 sends a
// text (SendMessageToGlobe; not to the Chinese mainland), with SMS_ALIBABA_FROM as its sender id
// when set. sms-t65 sends a template (SendSms) when SMS_ALIBABA_SIGN_NAME and
// SMS_ALIBABA_TEST_TEMPLATE_CODE are set too; a template without variables, or
// SMS_ALIBABA_TEST_TEMPLATE_PARAM (JSON). Skipped otherwise. It prints nothing: no secret, no
// number.
const env = testTool.envOf('SMS_ALIBABA');
const isSet = ['accessKeyId', 'accessKeySecret', 'testTo'].every((key) => env[key] !== undefined);
const hasTemplate = env['signName'] !== undefined && env['testTemplateCode'] !== undefined;

afterAll(() => {
  smses.$testReset();
  provider.$testClear('http-client');
  config.$testReset();
});

/** A connection of the environment's config, open. */
async function connected(): Promise<SmsAlibaba> {
  attachFetch();
  const sms = SmsAlibaba.configure(SMS_ALIBABA_CONFIG).attach();
  config.load({ sources: [envSource()] });
  await sms.connect();
  return sms;
}

describe.skipIf(!isSet)('live', () => {
  vitestKit.useRealRun({
    package: '@leyyo/sms-alibaba',
    target: 'Alibaba Cloud SMS (Dysmsapi 2017-05-25 and 2018-05-01)',
    kind: 'account',
  });
  test('[sms-t64] sends one text through SendMessageToGlobe and answers its id', async () => {
    const sms = await connected();
    try {
      const sent = await sms.send({
        to: env['testTo'] ?? '',
        text: `leyyo sms-alibaba live test ${new Date().toISOString()}`,
      });
      assert.equal(sent.accepted.length, 1);
      assert.notEqual(sent.messageId, '');
    } finally {
      await sms.close();
      smses.$testReset();
      config.$testReset();
    }
  }, 60_000);

  test.skipIf(!hasTemplate)(
    '[sms-t65] sends one template through SendSms and answers its BizId',
    async () => {
      const sms = await connected();
      try {
        const param = env['testTemplateParam'];
        const sent = await sms.send({
          to: env['testTo'] ?? '',
          template: {
            id: env['testTemplateCode'] ?? '',
            ...(param === undefined
              ? {}
              : { data: JSON.parse(param) as Readonly<Record<string, string>> }),
          },
        });
        assert.equal(sent.accepted.length, 1);
        assert.notEqual(sent.messageId, '');
      } finally {
        await sms.close();
      }
    },
    60_000,
  );
});
