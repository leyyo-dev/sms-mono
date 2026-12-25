import type { HookSet } from '@leyyo/core';
import {
  SmsBase,
  SmsSetup,
  SmsUnavailableError,
  type SmsErrorClass,
  type SmsHook,
  type SmsOptions,
  type SmsDelivery,
  type SmsRecipientResult,
  type SmsSettings,
  type WireSms,
} from '@leyyo/sms';

/** A fake client: the messages it got, the signals it was given, and what the next call does. */
export interface FakeClient {
  readonly wires: WireSms[];
  readonly signals: AbortSignal[];
  /** The next send throws it. */
  next?: Error | undefined;
  /** What every call does before its message leaves (`preparing`). */
  prepare?: ((to?: string) => Promise<void>) | undefined;
  /** The next send waits for it. */
  gate?: Promise<void> | undefined;
  pings: number;
  isClosed: boolean;
  /** Sends one recipient per call (`deliverEach`), failing those of `failFor` with their error. */
  isEach?: boolean;
  /** The error of each number, for `isEach`. */
  failFor?: Map<string, Error>;
}

/** An error of the fake library: an HTTP status, or a socket code of Node. */
export type FakeLibraryError = Error & { readonly status?: number; readonly code?: string };

/** A new error of the fake library (tests may create native errors, never extend them). */
export function fakeLibraryError(given: { status?: number; code?: string }): FakeLibraryError {
  return Object.assign(new Error('fake'), given);
}

/** The setup of `FakeSms`. */
export class FakeSetup extends SmsSetup<FakeSms, SmsOptions> {}

/** An SMS driver over the fake client, mapped like an HTTP driver, for the tests of the base. */
export class FakeSms extends SmsBase<FakeClient> {
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** When set, `open` waits for it before it gives its client. */
  openGate: Promise<void> | undefined;
  /** Every client `open` gave, in order. */
  readonly openedClients: FakeClient[] = [];

  static create(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, _library, hooks) => new FakeSms(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: SmsSettings<SmsOptions, SmsOptions>,
    hooks: HookSet<SmsHook> | undefined,
  ) {
    super('fake', name, settings, undefined, hooks);
  }

  protected async open(): Promise<FakeClient> {
    if (this.failOpen !== undefined) {
      throw this.failOpen;
    }
    await this.openGate;
    const client: FakeClient = { wires: [], signals: [], pings: 0, isClosed: false };
    this.openedClients.push(client);
    return client;
  }

  protected disconnect(native: FakeClient): Promise<void> {
    native.isClosed = true;
    return Promise.resolve();
  }

  protected override pingServer(native: FakeClient): Promise<void> {
    native.pings++;
    return Promise.resolve();
  }

  protected async deliver(
    native: FakeClient,
    wire: WireSms,
    signal: AbortSignal,
  ): Promise<SmsDelivery> {
    native.signals.push(signal);
    const { next, gate } = native;
    native.next = undefined;
    native.gate = undefined;
    if (native.isEach !== true && native.prepare !== undefined) {
      await this.preparing(native.prepare);
    }
    await (native.isEach === true ? undefined : gate);
    if (next !== undefined) {
      throw next;
    }
    if (native.isEach === true) {
      native.wires.push(wire);
      return this.deliverEach(wire, signal, (to) => {
        const { prepare } = native;
        const answer = (): Promise<SmsRecipientResult> => {
          const error = native.failFor?.get(to);
          return error === undefined
            ? Promise.resolve({ to, isAccepted: true, messageId: `each-${to}`, segments: 3 })
            : Promise.reject(error);
        };
        return prepare === undefined && gate === undefined
          ? answer()
          : this.preparing(() => prepare?.(to))
              .then(() => gate)
              .then(answer);
      });
    }
    native.wires.push(wire);
    const id = `fake-${String(native.wires.length)}`;
    return { results: wire.to.map((to) => ({ to, isAccepted: true, messageId: id })) };
  }

  protected errorClassOf(e: unknown): SmsErrorClass | undefined {
    const { status, code } = e as FakeLibraryError;
    if (this.isNetworkCode(code)) {
      return SmsUnavailableError;
    }
    return typeof status === 'number' ? this.classOfStatus(status) : undefined;
  }
}
