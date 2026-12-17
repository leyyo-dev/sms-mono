import { connections } from '@leyyo/core';
import {
  SmsHost,
  SmsUnavailableError,
  smsMetrics,
  smses,
  InjectSms,
  type SmsBase,
} from '@leyyo/sms';
import { SmsMemory } from '@leyyo/sms/testing';
import { dataSourceContractSuite } from '@leyyo/test/vitest';

// The contract of a data source area (the leyyo `dsr` rule), through the memory connection.
dataSourceContractSuite<SmsBase>(9, {
  area: 'sms',
  tech: 'memory',
  pool: smses,
  setup: (name) => SmsMemory.create(name).configure({ from: 'Velo' }),
  bare: (name) => SmsMemory.create(name),
  host: () => new SmsHost(),
  operate: (connection) => connection.send({ to: '+12025550142', text: 'Hi' }),
  unavailable: SmsUnavailableError,
  failOpen: (connection, isFailing) => {
    if (connection instanceof SmsMemory) {
      connection.failOpen(
        isFailing
          ? new SmsUnavailableError({ connection: connection.name, op: 'connect' })
          : undefined,
      );
    }
  },
  drop: (connection, isDropped) => {
    if (connection instanceof SmsMemory) {
      connection.$testDrop(
        isDropped
          ? new SmsUnavailableError({ connection: connection.name, op: 'ping' })
          : undefined,
      );
    }
  },
  inject: (name) => InjectSms(name),
  // Health checks and metrics through the core contracts, read from testTool.infra().
  infra: true,
  // The memory connection opens at bootstrap by default; the contract keeps that. `lazy` tests the
  // open on the first send (dsr.3.8), sms-t291 and the tests after it what is the area's own. The
  // memory connection cannot hold its open, so it has no `hold`.
  lazy: {
    setup: (name) => SmsMemory.create(name).configure({ from: 'Velo', eager: false }),
    native: (connection) => connection.native,
  },
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    smsMetrics.$testReset();
  },
});
