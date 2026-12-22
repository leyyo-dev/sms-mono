import {
  dataSourcePools,
  DeveloperError,
  type DataSourceClass,
  type DataSourcePool,
} from '@leyyo/core';
import type { SmsVerifyBase } from './verify-base.ts';
import { smsVerifyHooks, type SmsVerifyHook } from './verify-hooks.ts';

/**
 * A class of verification connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export type SmsVerifyBaseClass<D extends SmsVerifyBase> = DataSourceClass<D>;

/**
 * The verification connections of the process, by name (the pool of `@leyyo/core`): `get(name?)` and
 * `get(Class, name?)` throw `leyyo.smsverify.not-found` and `leyyo.smsverify.wrong-class`; `hook(...)` takes
 * an `SmsVerifyHook` or a transport of its events. A read attaches the setups left without `.attach()`
 * first.
 */
export type SmsVerifyPool = DataSourcePool<SmsVerifyBase, SmsVerifyHook>;

/** The verification connections of the process: `smsVerifies.get('reports')`. */
export const smsVerifies: SmsVerifyPool = dataSourcePools.create<SmsVerifyBase, SmsVerifyHook>({
  hooks: smsVerifyHooks,
  resetKey: 'leyyo.smsverify.smsVerifies',
  errors: {
    notFound: (name) =>
      new DeveloperError('leyyo.smsverify.not-found', 'No verification connection of this name', {
        name,
        hint: 'Only the connections the application attached (or set up and built at start) are in the pool.',
        fix: `Attach it in the setup of the application: SmsVerifyTwilio.named('${name}').configure({ ... }).attach(), or ask for a name it has.`,
      }),
    wrongClass: (name, expected, found) =>
      new DeveloperError(
        'leyyo.smsverify.wrong-class',
        'The verification connection of this name is of another class',
        {
          name,
          expected,
          actual: found.constructor.name,
          hint: 'The pool holds one connection per name; the class asked for must be its driver class or a parent of it.',
          fix: `Ask for smsVerifies.get(${found.constructor.name}, '${name}'), or attach a ${expected} under another name.`,
        },
      ),
    duplicateName: (connection) =>
      new DeveloperError(
        'leyyo.smsverify.duplicate-name',
        'A verification connection of this name is already attached',
        {
          name: connection.name,
          hint: 'Names are unique in the pool; a second connection of one name would hide the first.',
          fix: "Give each connection its own name: SmsVerifyTwilio.named('reports').configure({ ... }), or attach the setup once.",
        },
      ),
  },
});
