import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsapi } from '@leyyo/sms-smsapi';

describe('transport policy (common-1660)', () => {
  test('[sms-t731] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsapi',
      attach: (name, address, insecure) =>
        SmsSmsapi.named(name).configure({ token: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
