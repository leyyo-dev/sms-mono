import {
  dataSourcePools,
  DeveloperError,
  type DataSourceClass,
  type DataSourcePool,
} from '@leyyo/core';
import type { SmsBase } from './base.ts';
import { smsHooks, type SmsHook } from './hooks.ts';

/**
 * A class of SMS connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export type SmsBaseClass<D extends SmsBase> = DataSourceClass<D>;

/**
 * The SMS connections of the process, by name (the pool of `@leyyo/core`): `get(name?)` and
 * `get(Class, name?)` throw `leyyo.sms.not-found` and `leyyo.sms.wrong-class`; `hook(...)` takes
 * an `SmsHook` or a transport of its events. A read attaches the setups left without `.attach()`
 * first.
 */
export type SmsPool = DataSourcePool<SmsBase, SmsHook>;

/** The SMS connections of the process: `smses.get('reports')`. */
export const smses: SmsPool = dataSourcePools.create<SmsBase, SmsHook>({
  hooks: smsHooks,
  resetKey: 'leyyo.sms.smses',
  errors: {
    notFound: (name) =>
      new DeveloperError('leyyo.sms.not-found', 'No SMS connection of this name', {
        name,
        hint: 'Only the connections the application attached (or set up and built at start) are in the pool.',
        fix: `Attach it in the setup of the application: SmsTwilio.named('${name}').configure({ ... }).attach(), or ask for a name it has.`,
      }),
    wrongClass: (name, expected, found) =>
      new DeveloperError(
        'leyyo.sms.wrong-class',
        'The SMS connection of this name is of another class',
        {
          name,
          expected,
          actual: found.constructor.name,
          hint: 'The pool holds one connection per name; the class asked for must be its driver class or a parent of it.',
          fix: `Ask for smses.get(${found.constructor.name}, '${name}'), or attach a ${expected} under another name.`,
        },
      ),
    duplicateName: (connection) =>
      new DeveloperError(
        'leyyo.sms.duplicate-name',
        'An SMS connection of this name is already attached',
        {
          name: connection.name,
          hint: 'Names are unique in the pool; a second connection of one name would hide the first.',
          fix: "Give each connection its own name: SmsTwilio.named('reports').configure({ ... }), or attach the setup once.",
        },
      ),
  },
});
