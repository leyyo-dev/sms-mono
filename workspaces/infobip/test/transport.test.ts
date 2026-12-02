import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsInfobip } from '@leyyo/sms-infobip';

describe('transport policy (common-1660)', () => {
  test('[sms-t312] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'infobip',
      attach: (name, address, insecure) =>
        SmsInfobip.named(name)
          .configure({ username: 'u', password: 'p', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
