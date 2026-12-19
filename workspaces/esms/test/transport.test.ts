import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsEsms } from '@leyyo/sms-esms';

describe('transport policy (common-1660)', () => {
  test('[sms-t903] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'esms',
      attach: (name, address, insecure) =>
        SmsEsms.named(name)
          .configure({ apiKey: 'k', secretKey: 's', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
