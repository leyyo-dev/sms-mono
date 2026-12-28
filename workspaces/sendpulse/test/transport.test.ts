import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSendpulse } from '@leyyo/sms-sendpulse';

describe('transport policy (common-1660)', () => {
  test('[sms-t1334] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'sendpulse',
      attach: (name, address, insecure) =>
        SmsSendpulse.named(name)
          .configure({ clientId: 'i', clientSecret: 's', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
