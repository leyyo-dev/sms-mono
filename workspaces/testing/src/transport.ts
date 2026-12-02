import { strict as assert } from 'node:assert';
import {
  config,
  transportPolicy,
  type TransportException,
  type TransportInsecure,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { smses } from '@leyyo/sms';

/** A driver under the transport check: how to attach one of its connections. */
export interface SmsTransportCase {
  /** The driver's tech, the `kind` it reports (`sendgrid`). */
  readonly kind: string;
  /**
   * Attaches a connection named `name` (options in code) whose address (its `baseUrl`, `endpoint`,
   * ...) is `address`, with `insecure` when given.
   */
  readonly attach: (name: string, address: string, insecure?: TransportInsecure) => unknown;
}

/** The address off loopback the check attaches to (RFC 2606). */
const REMOTE = 'api.vendor.example';

/**
 * Checks that a SMS driver reports its address to the transport policy of `@leyyo/core`
 * (common-1660), in `production`: plain `http://` off loopback is refused at attach
 * (`leyyo.core.transport.refused`), and with a blank reason (`leyyo.core.transport.no-reason`);
 * with `insecure: { reason }` it is accepted and listed in `transportPolicy.exceptions()`; plain
 * `http://` on loopback and `https://` anywhere go without an entry. Call it inside a test; it
 * resets the config, the policy and the pool when it ends.
 * @returns the exceptions the policy accepted: the one of the connection `excepted`.
 */
export function smsTransportCheck(given: SmsTransportCase): readonly TransportException[] {
  config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
  try {
    const plain = `http://${REMOTE}`;
    assert.equal(
      testTool.codeOf(() => given.attach('plain', plain)),
      'leyyo.core.transport.refused',
    );
    assert.equal(
      testTool.codeOf(() => given.attach('blank', plain, { reason: '' })),
      'leyyo.core.transport.no-reason',
    );
    given.attach('excepted', plain, { reason: 'a fake of the provider on a closed network' });
    given.attach('local', 'http://127.0.0.1:9');
    given.attach('secure', `https://${REMOTE}`);
    testMatch.like(transportPolicy.exceptions(), [
      {
        kind: given.kind,
        name: 'excepted',
        address: `http://${REMOTE}`,
        tls: 'none',
        reason: 'a fake of the provider on a closed network',
      },
    ]);
    assert.equal(transportPolicy.exceptions().length, 1);
    return transportPolicy.exceptions();
  } finally {
    smses.$testReset();
    config.$testReset();
    transportPolicy.$testReset();
  }
}
