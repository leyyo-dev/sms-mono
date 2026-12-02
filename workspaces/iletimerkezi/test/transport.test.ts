import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsIletimerkezi } from '@leyyo/sms-iletimerkezi';

describe('transport policy (common-1660)', () => {
  test('[sms-t311] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'iletimerkezi',
      attach: (name, address, insecure) =>
        SmsIletimerkezi.named(name)
          .configure({ apiKey: 'k', apiHash: 'h', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
