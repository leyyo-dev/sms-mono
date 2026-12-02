import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsHuawei } from '@leyyo/sms-huawei';

describe('transport policy (common-1660)', () => {
  test('[sms-t310] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'huawei',
      attach: (name, address, insecure) =>
        SmsHuawei.named(name)
          .configure({
            appKey: 'k',
            appSecret: 's',
            channel: '8824110605478',
            baseUrl: address,
            insecure,
          })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
