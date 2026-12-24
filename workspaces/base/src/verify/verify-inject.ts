import { builtin, connections, registry } from '@leyyo/core';
import type { SmsVerifyBase } from './verify-base.ts';
import { smsVerifies, type SmsVerifyBaseClass } from './verify-pool.ts';

/** What `@InjectSmsVerify` was given. */
interface InjectSmsVerifyOptions {
  readonly cls?: SmsVerifyBaseClass<SmsVerifyBase>;
  readonly name?: string;
}

const injectSmsVerifyDef = builtin('leyyo.smsverify.InjectSmsVerify', () =>
  registry.define<InjectSmsVerifyOptions, 'accessor'>({
    fqn: 'leyyo.smsverify.InjectSmsVerify',
    targets: ['accessor'],
    category: 'di',
    tags: ['smsverify'],
    replace: ({ cls, name }) => ({
      get(this: object): SmsVerifyBase {
        const connection = cls === undefined ? smsVerifies.get(name) : smsVerifies.get(cls, name);
        // The class that injects it uses it (`usedBy` of /infra/ready).
        connections.find('smsverify', connection.name)?.use(this.constructor.name);
        return connection;
      },
    }),
  }),
);

/** The accessor decorator of `@InjectSmsVerify`. */
type SmsVerifyAccessorDecorator<T> = <This>(
  target: ClassAccessorDecoratorTarget<This, T>,
  context: ClassAccessorDecoratorContext<This, T>,
) => ClassAccessorDecoratorResult<This, T>;

/**
 * Injects a verification connection of the pool, read on every access, so the order of setup and
 * bootstrap does not matter: `@InjectSmsVerify('alerts') accessor alerts!: SmsVerifyBase`, typed with
 * `@InjectSmsVerify(SmsVerifyTwilio, 'alerts') accessor twilio!: SmsVerifyTwilio`. Without a name it is
 * `main`; a missing connection, or one of another class, throws on access.
 */
export const InjectSmsVerify = injectSmsVerifyDef.factory(
  <D extends SmsVerifyBase = SmsVerifyBase>(
    clsOrName?: SmsVerifyBaseClass<D> | string,
    name?: string,
  ): SmsVerifyAccessorDecorator<D> => {
    const options: InjectSmsVerifyOptions =
      typeof clsOrName === 'string'
        ? { name: clsOrName }
        : clsOrName === undefined
          ? {}
          : { cls: clsOrName, ...(name === undefined ? {} : { name }) };
    return injectSmsVerifyDef.decorate(options) as unknown as SmsVerifyAccessorDecorator<D>;
  },
);
