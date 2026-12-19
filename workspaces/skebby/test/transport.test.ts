import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSkebby } from '@leyyo/sms-skebby';

describe('transport policy (common-1660)', () => {
  test('[sms-t930] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'skebby',
      attach: (name, address, insecure) =>
        SmsSkebby.named(name)
          .configure({ userKey: 'u', accessToken: 't', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
