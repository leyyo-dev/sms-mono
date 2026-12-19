import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsSmsglobal } from '@leyyo/sms-smsglobal';
import { KEYS } from './smsglobal-api.ts';

describe('transport policy (common-1660)', () => {
  test('[sms-t969] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'smsglobal',
      attach: (name, address, insecure) =>
        SmsSmsglobal.named(name)
          .configure({ ...KEYS, baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
