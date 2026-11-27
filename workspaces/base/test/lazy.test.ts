import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsHost, SmsInvalidError, smses } from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';

afterEach(async () => {
  vi.restoreAllMocks();
  connections.$testReset();
  smses.$testReset();
  config.$testReset();
  // Unplugs the recorder of the core contracts (healthChecks, metricFactory, drainNeeds).
  await testResets.$testRun();
});

const MESSAGE = { to: '+12025550142', text: 'Hi' };

describe('connections opened on their first send', () => {
  test('[sms-t291] a connection stays closed at start, healthy, and opens on its first send, once for concurrent ones, as on its first ping; nothing inbound may use it', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
    const other = SmsMemory.named('pinged').configure({}).attach();
    assert.equal(sms.direction, 'outbound');
    const host = new SmsHost();
    await host.connect();
    try {
      assert.equal(sms.isConnected, false);
      const connection = connections.find('sms', 'main');
      assert.equal(connection?.isIdle, true);
      const check = infra.checks.get('sms-main');
      assert.ok(check !== undefined);
      testMatch.same(await check.check(new AbortController().signal), {
        status: 'UP',
        details: { connection: 'idle' },
      });
      assert.equal(
        await testTool.rejectionCodeOf(() => {
          connection.use('AlertListener', 'inbound');
        }),
        'leyyo.core.connections.inbound-on-outbound',
      );
      const open = vi.spyOn(sms, 'connect');
      const sent = await Promise.all([1, 2, 3].map(() => sms.send(MESSAGE)));
      assert.equal(sent.length, 3);
      assert.equal(sms.isConnected, true);
      // One open: `connect` is called by the first use only, the others wait for it.
      assert.equal(open.mock.calls.length, 1);
      // A first ping opens an idle connection too, once for concurrent pings.
      assert.equal(other.isConnected, false);
      const pingOpen = vi.spyOn(other, 'connect');
      await Promise.all([1, 2, 3].map(() => other.ping()));
      assert.equal(other.isConnected, true);
      assert.equal(pingOpen.mock.calls.length, 1);
      assert.equal(sms.sent.length, 3);
      // The sender of the options reached the driver also through the first send.
      assert.equal(sms.sent[0]?.from?.value, 'Velo');
      assert.equal(connection.isIdle, false);
      await check.check(new AbortController().signal);
    } finally {
      await host.close();
    }
  });

  test('[sms-t292] eager opens at start; SMS_EAGER wins over the option either way', async () => {
    config.load({ sources: [testTool.source()] });
    const eager = SmsMemory.named('eager').configure({ eager: true }).attach();
    const lazy = SmsMemory.named('lazy').configure({}).attach();
    const host = new SmsHost();
    await host.connect();
    assert.equal(eager.isConnected, true);
    assert.equal(lazy.isConnected, false);
    await host.close();
    connections.$testReset();
    smses.$testReset();
    config.$testReset();

    config.load({ sources: [testTool.source({ SMS_EAGER: 'false' })] });
    const held = SmsMemory.named('held').configure({ eager: true }).attach();
    const offHost = new SmsHost();
    await offHost.connect();
    assert.equal(held.isConnected, false);
    await offHost.close();
    connections.$testReset();
    smses.$testReset();
    config.$testReset();

    config.load({ sources: [testTool.source({ SMS_EAGER: 'true' })] });
    const forced = SmsMemory.named('forced').configure({}).attach();
    const onHost = new SmsHost();
    await onHost.connect();
    assert.equal(forced.isConnected, true);
    await onHost.close();
  });

  test('[sms-t293] a wrong sender stops the start without an open; a wrong message never opens', async () => {
    config.load({ sources: [testTool.source()] });
    const wrong = SmsMemory.named('wrong').configure({ from: 'no+sender!' }).attach();
    assert.equal(await testTool.rejectionCodeOf(new SmsHost().connect()), 'leyyo.sms.wrong-from');
    assert.equal(wrong.isConnected, false);
    connections.$testReset();
    smses.$testReset();

    const sms = SmsMemory.create().configure({ from: 'Velo' }).attach();
    const host = new SmsHost();
    await host.connect();
    try {
      await assert.rejects(sms.send({ ...MESSAGE, to: [] }), SmsInvalidError);
      assert.equal(sms.isConnected, false);
      assert.equal(connections.find('sms', 'main')?.isIdle, true);
    } finally {
      await host.close();
    }
  });
});
