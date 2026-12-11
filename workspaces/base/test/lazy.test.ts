import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, connections, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsHost, SmsInvalidError, SmsUnavailableError, smses } from '@leyyo/sms';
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
  test('[sms-t291] a connection stays closed at start, healthy while optional (a required one is opened by its check), and opens on its first send, once for concurrent ones, as on its first ping; nothing inbound may use it', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const sms = SmsMemory.create().configure({ from: 'Velo', eager: false }).optional().attach();
    const needed = SmsMemory.named('needed').configure({ eager: false }).attach();
    const other = SmsMemory.named('pinged').configure({ eager: false }).attach();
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
      // A required connection left idle is opened by its check, so a server that is down reads
      // DOWN before the first call.
      assert.equal(needed.isConnected, false);
      const neededCheck = infra.checks.get('sms-needed');
      assert.ok(neededCheck !== undefined);
      // The check resolves (UP) with what the ping gives, nothing.
      assert.equal(await neededCheck.check(new AbortController().signal), undefined);
      assert.equal(needed.isConnected, true);
    } finally {
      await host.close();
    }
  });

  test('[sms-t292] eager opens at start; SMS_EAGER wins over the option either way', async () => {
    config.load({ sources: [testTool.source()] });
    const eager = SmsMemory.named('eager').configure({ eager: true }).attach();
    const lazy = SmsMemory.named('lazy').configure({ eager: false }).attach();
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
    const forced = SmsMemory.named('forced').configure({ eager: false }).attach();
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

    const sms = SmsMemory.create().configure({ from: 'Velo', eager: false }).attach();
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

  test('[sms-t325] after shutdown a send fails with SmsUnavailableError and never opens the connection again', async () => {
    config.load({ sources: [testTool.source()] });
    const sms = SmsMemory.create().configure({ from: 'Velo', eager: false }).attach();
    const host = new SmsHost();
    await host.connect();
    await sms.send(MESSAGE);
    assert.equal(sms.isConnected, true);
    await host.close();
    assert.equal(sms.isConnected, false);
    const open = vi.spyOn(sms, 'connect');
    for (const send of [sms.send(MESSAGE), sms.send(MESSAGE)]) {
      await assert.rejects(send, SmsUnavailableError);
    }
    assert.equal(open.mock.calls.length, 0);
    assert.equal(sms.isConnected, false);
    assert.equal(sms.sent.length, 1);
  });

  test('[sms-t296] a memory connection opens at start, so its native reads at once; eager: false or SMS_EAGER=false leave it for its first use', async () => {
    config.load({ sources: [testTool.source()] });
    const memory = SmsMemory.create('memory').configure({}).attach();
    const lazy = SmsMemory.create('lazy').configure({ eager: false }).attach();
    assert.equal(memory.$leyyo.isEager(), true);
    assert.equal(lazy.$leyyo.isEager(), false);
    const host = new SmsHost();
    await host.connect();
    try {
      assert.equal(memory.isConnected, true);
      assert.equal(connections.find('sms', 'memory')?.isIdle, false);
      assert.deepEqual(memory.native, []);
      assert.equal(lazy.isConnected, false);
      assert.equal(
        testTool.codeOf(() => lazy.native),
        'leyyo.sms.not-open',
      );
    } finally {
      await host.close();
    }
    connections.$testReset();
    smses.$testReset();
    config.$testReset();
    await testResets.$testRun();

    // The area's key still wins over the default of the memory driver.
    config.load({ sources: [testTool.source({ SMS_EAGER: 'false' })] });
    const held = SmsMemory.create('held').configure({}).attach();
    assert.equal(held.$leyyo.isEager(), false);
  });
});
