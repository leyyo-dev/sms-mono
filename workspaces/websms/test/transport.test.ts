import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsWebsms } from '@leyyo/sms-websms';

describe('transport policy (common-1660)', () => {
  test('[sms-t768] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'websms',
      attach: (name, address, insecure) =>
        SmsWebsms.named(name).configure({ accessToken: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
