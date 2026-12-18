import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsMsg91 } from '@leyyo/sms-msg91';

describe('transport policy (common-1660)', () => {
  test('[sms-t756] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'msg91',
      attach: (name, address, insecure) =>
        SmsMsg91.named(name).configure({ authKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
