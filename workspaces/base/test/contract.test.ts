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
  // The contract opens every connection at bootstrap: eager, as before connections opened on
  // their first send (dsr.3.8); the lazy open is covered by sms-t291 and the tests after it.
  setup: (name) => SmsMemory.create(name).configure({ from: 'Velo', eager: true }),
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
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    smsMetrics.$testReset();
  },
});
