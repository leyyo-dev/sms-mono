import { DeveloperError, type HookTransport, type HookAddOptions, testResets } from '@leyyo/core';
import { SMS_DEFAULT_NAME, type SmsBase } from './base.ts';
import { smsHooks, type SmsHook } from './hooks.ts';

/**
 * A class of SMS connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export interface SmsBaseClass<D extends SmsBase> {
  /** The prototype every connection of the class has. */
  readonly prototype: D;
  /** The class name, for messages. */
  readonly name: string;
}

/** The SMS connections of the process, by name. */
export interface SmsPool {
  /**
   * The connection of the name (`main` when none is given).
   * @throws {DeveloperError} `leyyo.sms.not-found` when there is none.
   */
  get(name?: string): SmsBase;
  /**
   * The connection of the name, typed by its class (`main` when no name is given).
   * @throws {DeveloperError} `leyyo.sms.not-found` when there is none, `leyyo.sms.wrong-class`
   * when it is of another class.
   */
  get<D extends SmsBase>(cls: SmsBaseClass<D>, name?: string): D;
  /** The connection of the name, or `undefined`. */
  find(name?: string): SmsBase | undefined;
  /** Every connection, in the order they were attached. */
  list(): SmsBase[];
  /**
   * Attaches a hook (`docs/hooks.md` of leyyo/common-mono): an `SmsHook`, or a transport whose
   * `send` takes `sms.opened` and `sms.closed`. Every hook gets every event; secrets of the
   * driver's config go out as digests made with `options.digestKey`, else they are left out.
   * It reaches every connection without hooks of its own (`.hook(...)` of its setup); with
   * `options.override` also those, and their own hooks are skipped then. Only the application
   * attaches.
   * @throws {DeveloperError} `leyyo.core.pool.attach-in-construction`,
   * `leyyo.core.pool.attach-from-package`.
   */
  hook(hook: SmsHook | HookTransport, options?: HookAddOptions): void;
  /** Only for tests: forgets every connection, setup and hook without closing them. */
  $testReset(): void;
  /**
   * Members only leyyo packages use.
   * @internal
   */
  readonly $leyyo: SmsPoolLeyyo;
}

/**
 * The members of `SmsPool` only leyyo packages use: its `$leyyo` view.
 * @internal
 */
interface SmsPoolLeyyo {
  /** Remembers a setup until it is attached. */
  track(setup: object): void;

  /** Forgets a setup that was built outside the pool (`SmsSetup.$leyyo.build()`). */
  untrack(setup: object): void;

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.sms.duplicate-name`.
   */
  add(setup: object, connection: SmsBase): void;

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  verify(): void;
}

/** The pool with the methods the package uses itself; not exported from the package. */
class SmsPoolImpl implements SmsPool {
  private _view: SmsPoolLeyyo | undefined;

  /**
   * Members only leyyo packages use.
   * @internal
   */
  get $leyyo(): SmsPoolLeyyo {
    this._view ??= {
      track: (setup) => {
        this._track(setup);
      },
      untrack: (setup) => {
        this._untrack(setup);
      },
      add: (setup, connection) => {
        this._add(setup, connection);
      },
      verify: () => {
        this._verify();
      },
    };
    return this._view;
  }

  private readonly _connections = new Map<string, SmsBase>();
  private readonly _pending = new Set<object>();

  /** The connection of the name. */
  get(name?: string): SmsBase;
  /** The connection of the name, typed by its class. */
  get<D extends SmsBase>(cls: SmsBaseClass<D>, name?: string): D;
  get<D extends SmsBase>(clsOrName?: string | SmsBaseClass<D>, name?: string): SmsBase | D {
    const cls = typeof clsOrName === 'string' ? undefined : clsOrName;
    const given = (typeof clsOrName === 'string' ? clsOrName : name) ?? SMS_DEFAULT_NAME;
    const found = this._connections.get(given);
    if (found === undefined) {
      throw new DeveloperError('leyyo.sms.not-found', 'No SMS connection of this name', {
        name: given,
        hint: 'Only the connections the application attached (or set up and built at start) are in the pool.',
        fix: `Attach it in the setup of the application: SmsTwilio.named('${given}').configure({ ... }).attach(), or ask for a name it has.`,
      });
    }
    if (cls !== undefined && !Object.prototype.isPrototypeOf.call(cls.prototype, found)) {
      throw new DeveloperError(
        'leyyo.sms.wrong-class',
        'The SMS connection of this name is of another class',
        {
          name: given,
          expected: cls.name,
          actual: found.constructor.name,
          hint: 'The pool holds one connection per name; the class asked for must be its driver class or a parent of it.',
          fix: `Ask for smses.get(${found.constructor.name}, '${given}'), or attach a ${cls.name} under another name.`,
        },
      );
    }
    return found;
  }

  find(name = SMS_DEFAULT_NAME): SmsBase | undefined {
    return this._connections.get(name);
  }

  list(): SmsBase[] {
    return [...this._connections.values()];
  }

  hook(hook: SmsHook | HookTransport, options?: HookAddOptions): void {
    smsHooks.add(hook, options);
  }

  $testReset(): void {
    this._connections.clear();
    this._pending.clear();
    smsHooks.$testReset();
  }

  /** Remembers a setup until it is attached. */
  private _track(setup: object): void {
    this._pending.add(setup);
  }

  /** Forgets a setup that was built outside the pool (`SmsSetup.$leyyo.build()`). */
  private _untrack(setup: object): void {
    this._pending.delete(setup);
  }

  /**
   * Adds an attached connection.
   * @throws {DeveloperError} `leyyo.sms.duplicate-name`.
   */
  private _add(setup: object, connection: SmsBase): void {
    this._pending.delete(setup);
    if (this._connections.has(connection.name)) {
      throw new DeveloperError(
        'leyyo.sms.duplicate-name',
        'An SMS connection of this name is already attached',
        {
          name: connection.name,
          hint: 'Names are unique in the pool; a second connection of one name would hide the first.',
          fix: "Give each connection its own name: SmsTwilio.named('reports').configure({ ... }), or attach the setup once.",
        },
      );
    }
    this._connections.set(connection.name, connection);
  }

  /**
   * Attaches every setup left without `.attach()`, in the order they were created; the host calls
   * it before it opens the connections.
   */
  private _verify(): void {
    for (const setup of [...this._pending]) {
      (setup as { attach(): unknown }).attach();
    }
  }
}

/** The SMS connections of the process: `smses.get('reports')`. */
export const smses: SmsPool = new SmsPoolImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.sms.smses', () => {
  smses.$testReset();
});
