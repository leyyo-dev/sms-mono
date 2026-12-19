import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { smsTransportCheck } from '@leyyo/sms-testing';
import { SmsBulksmsnigeria } from '@leyyo/sms-bulksmsnigeria';

describe('transport policy (common-1660)', () => {
  test('[sms-t916] an http:// baseUrl off loopback is refused at attach in production, accepted with insecure; loopback and https go as they are', () => {
    const accepted = smsTransportCheck({
      kind: 'bulksmsnigeria',
      attach: (name, address, insecure) =>
        SmsBulksmsnigeria.named(name)
          .configure({ apiToken: 'k', baseUrl: address, insecure })
          .attach(),
    });
    assert.equal(accepted.length, 1);
  });
});
