import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsmasivos } from '@leyyo/sms-smsmasivos';

describe('transport policy (common-1660)', () => {
  test('[sms-t1781] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsmasivos',
      attach: (name, address, insecure) =>
        SmsSmsmasivos.named(name).configure({ apiKey: 'k', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
