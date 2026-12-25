import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  type BaseError,
  config,
  connections,
  Injectable,
  OnBootstrap,
  OnReady,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { SmsHost, SmsUnavailableError, smses } from '@leyyo/sms';
import { SmsVerifyMemory } from '@leyyo/sms/testing';
import { SmsVerifyHost, SmsVerifyUnavailableError, smsVerifies } from '@leyyo/sms/verify';
import { FakeSms } from './fake.ts';

afterEach(async () => {
  connections.$testReset();
  smses.$testReset();
  smsVerifies.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

/** What the application's hooks of a test do; set by the test before the start. */
const steps: { bootstrap: () => Promise<void> | void; ready: () => Promise<void> | void } = {
  bootstrap: () => undefined,
  ready: () => undefined,
};

/** An application class whose bootstrap hook runs after `SmsHost` took its list. */
@Injectable()
class AppSetup {
  @OnBootstrap({ after: [SmsHost] })
  async attach(): Promise<void> {
    await steps.bootstrap();
  }

  @OnReady()
  async use(): Promise<void> {
    await steps.ready();
  }
}

function load(env: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source(env, 'env')] });
}

describe('connections attached after the host took its list (record-39)', () => {
  test('[sms-t1108] a connection attached in a bootstrap hook after the host is opened when eager, known to connections and health-checked', async () => {
    const infra = testTool.infra();
    load();
    let eager: FakeSms | undefined;
    let cold: FakeSms | undefined;
    let wasOpenAtReady: boolean | undefined;
    steps.bootstrap = () => {
      eager = FakeSms.create('late').configure({ eager: true }).attach();
      cold = FakeSms.create('cold').configure({ eager: false }).attach();
    };
    steps.ready = () => {
      wasOpenAtReady = eager?.isConnected;
    };
    const lifecycle = testTool.lifecycle([SmsHost, AppSetup]);
    await lifecycle.start();
    try {
      assert.equal(wasOpenAtReady, true);
      assert.ok(infra.checks.has('sms-late'));
      assert.ok(infra.checks.has('sms-cold'));
      // The one left for its first use is known, idle, and opens through its connection.
      assert.equal(cold?.isConnected, false);
      const connection = connections.find('sms', 'cold');
      assert.equal(connection?.isIdle, true);
      await connection.ensureOpen();
      assert.equal(cold.isConnected, true);
    } finally {
      await lifecycle.stop();
    }
  });

  test('[sms-t1109] an eager connection attached in a bootstrap hook that cannot open fails the start in connectLate', async () => {
    load({ CONNECTIONS_START_TRIES: '1' });
    steps.bootstrap = () => {
      const late = FakeSms.create('late').configure({ eager: true }).attach();
      late.failOpen = new SmsUnavailableError({
        connection: 'late',
        driver: 'fake',
        op: 'connect',
      });
    };
    steps.ready = () => undefined;
    const lifecycle = testTool.lifecycle([SmsHost, AppSetup]);
    const error = (await testTool.rejectionOf(lifecycle.start())) as BaseError;
    testMatch.like(error.params, { target: 'SmsHost', member: 'connectLate' });
    assert.ok(error.$causes[0] instanceof SmsUnavailableError, String(error.$causes[0]));
    assert.equal(lifecycle.state, 'failed');
  });

  test('[sms-t1110] the shutdown closes a connection attached late, and one attached after it is not opened', async () => {
    load();
    let late: FakeSms | undefined;
    steps.bootstrap = () => {
      late = FakeSms.create('late').configure({ eager: true }).attach();
    };
    steps.ready = () => undefined;
    const lifecycle = testTool.lifecycle([SmsHost, AppSetup]);
    await lifecycle.start();
    // Attached while the application runs: opened at once when eager.
    const runtime = FakeSms.create('runtime').configure({ eager: true }).attach();
    await testTool.until(() => runtime.isConnected);
    assert.equal(late?.isConnected, true);
    await lifecycle.stop();
    assert.equal(late.isConnected, false);
    assert.equal(runtime.isConnected, false);
    const after = FakeSms.create('after').configure({ eager: true }).attach();
    await testTool.flush();
    assert.equal(after.isConnected, false);
    assert.equal(connections.find('sms', 'after'), undefined);
  });
});

describe('verification connections of the same host rules', () => {
  test('[sms-t1117] a connection attached after the host took its list is known, health-checked and opens', async () => {
    const infra = testTool.infra();
    config.load({ sources: [testTool.source({}, 'env')] });
    const host = new SmsVerifyHost();
    await host.connect();
    const eager = SmsVerifyMemory.create('late').configure({ eager: true }).attach();
    const cold = SmsVerifyMemory.create('cold').configure({ eager: false }).attach();
    await host.connectLate();
    assert.equal(eager.isConnected, true);
    assert.equal(cold.isConnected, false);
    assert.ok(infra.checks.has('smsverify-late') && infra.checks.has('smsverify-cold'));
    const sent = await cold.sendCode({ to: '+905550000001', channel: 'sms' });
    assert.equal(sent.status, 'pending');
    await host.close();
    assert.equal(eager.isConnected, false);
    SmsVerifyMemory.create('after').configure({ eager: true }).attach();
    assert.equal(connections.find('smsverify', 'after'), undefined);
  });

  test('[sms-t1118] an open its caller aborts fails at once, so the next connect opens again', async () => {
    const verify = SmsVerifyMemory.create('aborted').configure({}).attach();
    const opening = vi.spyOn(verify as unknown as { open(): Promise<unknown> }, 'open');
    opening.mockReturnValueOnce(new Promise(() => undefined));
    const controller = new AbortController();
    const connecting = verify.connect(controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 1));
    controller.abort();
    await assert.rejects(connecting, SmsVerifyUnavailableError);
    await verify.connect();
    assert.equal(verify.isConnected, true);
    assert.equal(opening.mock.calls.length, 2);
  });
});
