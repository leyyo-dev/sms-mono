import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsAlibaba } from '@leyyo/sms-alibaba';

describe('transport policy (common-1660)', () => {
  test('[sms-t307] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'alibaba',
      attach: (name, address, insecure) =>
        SmsAlibaba.named(name)
          .configure({ accessKeyId: 'id', accessKeySecret: 'secret', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
