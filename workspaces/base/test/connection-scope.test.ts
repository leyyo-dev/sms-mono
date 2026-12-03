import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { Config, config, connections, Field, testResets, type HookSet } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsConnectionScopeItems,
  SmsHost,
  SmsSetup,
  smses,
  type SmsConnectionScope,
  type SmsHook,
  type SmsOptions,
  type SmsSettings,
} from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

afterEach(async () => {
  connections.$testReset();
  smses.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

@Config('sms.test.ScopedMemoryConfig', { prefix: 'SMS_SCOPED_MEMORY', onDemand: true })
class ScopedMemoryConfig implements SmsOptions {
  @Field('leyyo.core.Integer')
  callTimeoutMs!: number;
}

/**
 * A memory connection with a config whose options ask for a client per request, as a driver that
 * turns its config's values (`toOptions`) might.
 */
class ScopedMemory extends SmsMemory {
  static scoped(name?: string): SmsSetup<ScopedMemory, SmsOptions, ScopedMemoryConfig> {
    return new SmsSetup<ScopedMemory, SmsOptions, ScopedMemoryConfig>(
      name,
      (settings, n, _library, hooks) => new ScopedMemory(n, settings, hooks),
      ScopedMemoryConfig,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsOptions, ScopedMemoryConfig>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super(name, settings, hooks);
  }

  protected override toOptions(values: SmsOptions): SmsOptions {
    return { callTimeoutMs: values.callTimeoutMs, connectionScope: 'request' };
  }
}

/** A memory connection that opens a client per request, as an edge driver would. */
class EdgeMemory extends SmsMemory {
  static edge(name?: string): SmsSetup<EdgeMemory, SmsOptions> {
    return new SmsSetup<EdgeMemory, SmsOptions>(
      name,
      (settings, n, _library, hooks) => new EdgeMemory(n, settings, hooks),
      undefined,
    );
  }

  protected override get connectionScopes(): readonly SmsConnectionScope[] {
    return ['process', 'request'];
  }
}

describe('connection scope', () => {
  test('[sms-t297] a connection runs for the process; a driver without request refuses it at attach, or at start from a config; the lazy open stays', async () => {
    config.load({ sources: [testTool.source()] });
    const main = SmsMemory.create('main').configure({}).attach();
    const given = SmsMemory.create('given')
      .configure({ connectionScope: 'process', eager: false })
      .attach();
    assert.equal(main.connectionScope, 'process');
    assert.equal(given.connectionScope, 'process');
    // The scope does not change when a connection opens (dsr.3.8): read at start, opened on use.
    const host = new SmsHost();
    await host.connect();
    assert.equal(main.isConnected, true);
    assert.equal(given.isConnected, false);
    await given.ping();
    assert.equal(given.isConnected, true);
    await host.close();
    assert.equal(
      testTool.codeOf(() =>
        SmsMemory.create('edge').configure({ connectionScope: 'request' }).attach(),
      ),
      'leyyo.sms.unsupported-scope',
    );

    connections.$testReset();
    smses.$testReset();
    config.$testReset();
    ScopedMemory.scoped().configure(ScopedMemoryConfig).attach();
    config.load({ sources: [testTool.source({ SMS_SCOPED_MEMORY_CALL_TIMEOUT_MS: '1000' })] });
    assert.equal(
      await testTool.rejectionCodeOf(new SmsHost().connect()),
      'leyyo.sms.unsupported-scope',
    );
  });

  test('[sms-t298] a driver that runs per request takes the request scope; every scope has a text', async () => {
    config.load({ sources: [testTool.source()] });
    const edge = EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    assert.equal(edge.connectionScope, 'request');
    const host = new SmsHost();
    await host.connect();
    // The memory driver is eager by default; under the request scope that default is ignored.
    assert.equal(edge.isConnected, false);
    await edge.ping();
    assert.equal(edge.isConnected, true);
    await host.close();

    // Never eager with the request scope: `eager: true` is refused at attach, `SMS_EAGER` at start.
    assert.equal(
      testTool.codeOf(() =>
        EdgeMemory.edge('eager').configure({ connectionScope: 'request', eager: true }).attach(),
      ),
      'leyyo.sms.eager-request',
    );
    connections.$testReset();
    smses.$testReset();
    config.$testReset();
    EdgeMemory.edge('edge').configure({ connectionScope: 'request' }).attach();
    config.load({ sources: [testTool.source({ SMS_EAGER: 'true' }, 'env')] });
    assert.equal(
      await testTool.rejectionCodeOf(new SmsHost().connect()),
      'leyyo.sms.eager-request',
    );

    const texts = (en as Record<string, Record<string, string> | undefined>)[
      'leyyo.sms.SmsConnectionScope'
    ];
    testMatch.same(Object.keys(texts ?? {}).sort(), [...SmsConnectionScopeItems].sort());
  });
});
