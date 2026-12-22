import { connections } from '@leyyo/core';
import {
  InjectSmsVerify,
  SmsVerifyHost,
  SmsVerifyUnavailableError,
  smsVerifies,
  smsVerifyMetrics,
  type SmsVerifyBase,
} from '@leyyo/sms/verify';
import { SmsVerifyMemory } from '@leyyo/sms/testing';
import { dataSourceContractSuite } from '@leyyo/test/vitest';

// The contract of a data source area (the leyyo `dsr` rule) for the verification area, through
// its memory connection.
dataSourceContractSuite<SmsVerifyBase>(10, {
  area: 'smsverify',
  tech: 'memory',
  pool: smsVerifies,
  setup: (name) => SmsVerifyMemory.create(name).configure({}),
  bare: (name) => SmsVerifyMemory.create(name),
  host: () => new SmsVerifyHost(),
  operate: (connection) => connection.sendCode({ to: '+12025550142' }),
  unavailable: SmsVerifyUnavailableError,
  failOpen: (connection, isFailing) => {
    if (connection instanceof SmsVerifyMemory) {
      connection.failOpen(
        isFailing
          ? new SmsVerifyUnavailableError({ connection: connection.name, op: 'connect' })
          : undefined,
      );
    }
  },
  drop: (connection, isDropped) => {
    if (connection instanceof SmsVerifyMemory) {
      connection.$testDrop(
        isDropped
          ? new SmsVerifyUnavailableError({ connection: connection.name, op: 'ping' })
          : undefined,
      );
    }
  },
  inject: (name) => InjectSmsVerify(name),
  infra: true,
  lazy: {
    setup: (name) => SmsVerifyMemory.create(name).configure({ eager: false }),
    native: (connection) => connection.native,
  },
  reset: () => {
    connections.$testReset();
    smsVerifyMetrics.$testReset();
  },
});
