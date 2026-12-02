import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsAcs } from '@leyyo/sms-acs';

describe('transport policy (common-1660)', () => {
  test('[sms-t306] an http:// endpoint off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'acs',
      attach: (name, address, insecure) =>
        SmsAcs.named(name).configure({ endpoint: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
