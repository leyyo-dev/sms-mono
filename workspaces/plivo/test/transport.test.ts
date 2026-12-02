import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsPlivo } from '@leyyo/sms-plivo';

describe('transport policy (common-1660)', () => {
  test('[sms-t316] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'plivo',
      attach: (name, address, insecure) =>
        SmsPlivo.named(name)
          .configure({ authId: 'id', authToken: 't', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
