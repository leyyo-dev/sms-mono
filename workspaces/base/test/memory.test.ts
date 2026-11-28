import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsTimeoutError,
  SmsUnavailableError,
  smses,
} from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';
import { smsSuite, type SmsSuiteFailure } from '@leyyo/sms/testing/suite';

/** The errors a memory connection fails with, as a test of a caller would give them. */
const ERRORS: Readonly<Record<SmsSuiteFailure, () => Error>> = {
  unavailable: () => new SmsUnavailableError({ connection: 'suite', op: 'send' }),
  authentication: () => new SmsAuthenticationError({ connection: 'suite', op: 'send' }),
  quota: () => new SmsQuotaError({ connection: 'suite', op: 'send' }),
  timeout: () => new SmsTimeoutError({ connection: 'suite', op: 'send' }),
  rejected: () => new SmsRejectedError({ connection: 'suite', op: 'send' }),
  'invalid-number': () => new SmsInvalidNumberError({ connection: 'suite', op: 'send' }),
  // Anything else of a library.
  provider: () => new Error('boom'),
};

// The shared behaviour of the drivers, through the memory connection.
smsSuite(6, async () => {
  const sms = SmsMemory.create('suite').configure({ from: 'Velo' }).attach();
  await sms.connect();
  return {
    sms,
    recipients: ['+12025550142', '+1 (514) 555-0142', '+447700900123'],
    failNext: (failure) => {
      sms.failNext(ERRORS[failure]());
      return true;
    },
    deliveries: () => sms.sent.length,
    dispose: () => {
      smses.$testReset();
      return Promise.resolve();
    },
  };
});

afterEach(() => {
  smses.$testReset();
});

describe('memory connection', () => {
  test('[sms-t100] keeps what it sent, answers memory-<n> and forgets on clear', async () => {
    const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
    await sms.connect();
    const first = await sms.send({ to: '+12025550142', text: 'One' });
    const second = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Two' });
    testMatch.same([first.messageId, second.messageId], ['memory-1', 'memory-2']);
    testMatch.same(
      second.results.map((r) => r.messageId),
      ['memory-2.0', 'memory-2.1'],
    );
    testMatch.same(
      sms.sent.map((m) => [m.messageId, m.text]),
      [
        ['memory-1', 'One'],
        ['memory-2', 'Two'],
      ],
    );
    sms.clear();
    testMatch.same(sms.sent, []);
    const third = await sms.send({ to: '+12025550142', text: 'Three' });
    assert.equal(third.messageId, 'memory-3');
    await sms.close();
    assert.equal(sms.last?.text, 'Three');
  });

  test('[sms-t101] failNext fails one send and keeps nothing of it', async () => {
    const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
    await sms.connect();
    sms.failNext(new Error('the provider said no'));
    const e = await testTool.rejectionOf(sms.send({ to: '+12025550142', text: 'Hi' }));
    assert.ok(e instanceof SmsProviderError);
    testMatch.same(sms.sent, []);
    await sms.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(sms.sent.length, 1);
  });

  test('[sms-t102] a config source is refused: the memory connection has no config', () => {
    const setup = SmsMemory.create().configure('leyyo.sms.memory.SmsMemoryConfig');
    assert.equal(
      testTool.codeOf(() => setup.attach()),
      'leyyo.core.config.no-config',
    );
  });

  test('[sms-t103] refused numbers: a partial send answers both lists; none accepted is a rejection', async () => {
    const sms = SmsMemory.create().configure({}).attach();
    await sms.connect();
    sms.refuseNumbers(['+15145550142']);
    const sent = await sms.send({ to: ['+12025550142', '+15145550142'], text: 'Hi' });
    testMatch.same(sent.accepted, ['+12025550142']);
    testMatch.same(sent.refused, ['+15145550142']);
    testMatch.like(sent.results[1], { isAccepted: false, reason: 'refused' });
    testMatch.same(sms.last?.accepted, ['+12025550142']);
    const e = await testTool.rejectionOf(sms.send({ to: '+15145550142', text: 'Hi' }));
    assert.ok(e instanceof SmsRejectedError);
    assert.equal(e.params['reason'], 'refused');
    sms.refuseNumbers([]);
    testMatch.same((await sms.send({ to: '+15145550142', text: 'Hi' })).refused, []);
  });
});
