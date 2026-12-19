import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsGatewayapi } from '@leyyo/sms-gatewayapi';

describe('transport policy (common-1660)', () => {
  test('[sms-t957] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'gatewayapi',
      attach: (name, address, insecure) =>
        SmsGatewayapi.named(name).configure({ token: 't', baseUrl: address, insecure }).attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
