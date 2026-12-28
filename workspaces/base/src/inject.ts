import { builtin, connections, registry } from '@leyyo/core';
import type { SmsBase } from './base.ts';
import { smses, type SmsBaseClass } from './pool.ts';
import { FQN } from './leyyo/namespace.ts';

/** What `@InjectSms` was given. */
interface InjectSmsOptions {
  readonly cls?: SmsBaseClass<SmsBase>;
  readonly name?: string;
}

const injectSmsDef = builtin(FQN.of('InjectSms'), () =>
  registry.define<InjectSmsOptions, 'accessor'>({
    fqn: FQN.of('InjectSms'),
    targets: ['accessor'],
    category: 'di',
    tags: ['sms'],
    replace: ({ cls, name }) => ({
      get(this: object): SmsBase {
        const connection = cls === undefined ? smses.get(name) : smses.get(cls, name);
        // The class that injects it uses it (`usedBy` of /infra/ready).
        connections.find('sms', connection.name)?.use(this.constructor.name);
        return connection;
      },
    }),
  }),
);

/** The accessor decorator of `@InjectSms`. */
type SmsAccessorDecorator<T> = <This>(
  target: ClassAccessorDecoratorTarget<This, T>,
  context: ClassAccessorDecoratorContext<This, T>,
) => ClassAccessorDecoratorResult<This, T>;

/**
 * Injects an SMS connection of the pool, read on every access, so the order of setup and
 * bootstrap does not matter: `@InjectSms('alerts') accessor alerts!: SmsBase`, typed with
 * `@InjectSms(SmsTwilio, 'alerts') accessor twilio!: SmsTwilio`. Without a name it is
 * `main`; a missing connection, or one of another class, throws on access.
 */
export const InjectSms = injectSmsDef.factory(
  <D extends SmsBase = SmsBase>(
    clsOrName?: SmsBaseClass<D> | string,
    name?: string,
  ): SmsAccessorDecorator<D> => {
    const options: InjectSmsOptions =
      typeof clsOrName === 'string'
        ? { name: clsOrName }
        : clsOrName === undefined
          ? {}
          : { cls: clsOrName, ...(name === undefined ? {} : { name }) };
    return injectSmsDef.decorate(options) as unknown as SmsAccessorDecorator<D>;
  },
);
