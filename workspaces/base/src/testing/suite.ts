import { afterAll, beforeAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsTimeoutError,
  SmsUnavailableError,
  type SmsBase,
  type SmsErrorClass,
  type SmsMessage,
  type SmsTemplate,
} from '@leyyo/sms';

/** A failure the suite asks a driver to fake, by the error class it must come out as. */
export type SmsSuiteFailure =
  | 'unavailable'
  | 'authentication'
  | 'quota'
  | 'timeout'
  | 'rejected'
  | 'invalid-number'
  | 'provider';

/**
 * A field of the suite's full message that a driver refuses because its provider cannot take it
 * (a template-only API refuses `text`, an API without scheduling `send-at`).
 */
export type SmsSuiteRefusal = 'from' | 'text' | 'template' | 'send-at' | 'validity';

/** A connected SMS connection for the suite, with what the suite may do with it. */
export interface SmsSuiteTarget {
  /** The connection, open. The suite closes it at the end. */
  readonly sms: SmsBase;
  /**
   * Three numbers the suite sends to, in E.164: the test numbers of a provider, or fictional
   * numbers (`+44 7700 900...` of Ofcom) by default.
   */
  readonly recipients?: readonly [string, string, string];
  /** The sender of the suite's messages; the connection's own `from` when missing. */
  readonly from?: string;
  /** The template the suite sends when the driver refuses `text`. */
  readonly template?: SmsTemplate;
  /**
   * Makes the next delivery fail with the error the driver's library gives for `failure`; it
   * answers `false` for a failure the driver cannot fake, which the suite then skips. Leave it out
   * when the driver can fake none, and the error tests are skipped.
   */
  readonly failNext?: (failure: SmsSuiteFailure) => boolean | undefined;
  /**
   * How many calls the driver made to its provider so far; leave it out when the server cannot
   * tell, and the suite only checks the error of an invalid message.
   */
  readonly deliveries?: () => number;
  /**
   * The fields of the suite's full message the driver refuses with `SmsInvalidError` before the
   * call, as its provider cannot take them: the full message leaves them out, and the suite checks
   * that each one is refused with its `field`. None when missing.
   */
  readonly refuses?: readonly SmsSuiteRefusal[];
  /** Removes what the suite left behind, after the connection was closed. */
  readonly dispose?: () => Promise<void>;
}

/** Opens a connection for the suite. */
export type SmsSuiteFactory = () => Promise<SmsSuiteTarget>;

/**
 * Signs some providers take in a sender id and others refuse; the suite sends one its driver does
 * not list in `senderChars` and expects it refused before the call.
 */
const SENDER_SIGNS: readonly string[] = ['.', '-', '&', '_', '+', '/', '!', 'Ş'];

/** The error class each failure must come out as. */
const FAILURES: readonly (readonly [SmsSuiteFailure, SmsErrorClass])[] = [
  ['authentication', SmsAuthenticationError],
  ['quota', SmsQuotaError],
  ['timeout', SmsTimeoutError],
  ['rejected', SmsRejectedError],
  ['invalid-number', SmsInvalidNumberError],
  ['provider', SmsProviderError],
  ['unavailable', SmsUnavailableError],
];

/** The recipients when the target gives none: Ofcom's numbers for drama, never assigned. */
const RECIPIENTS: readonly [string, string, string] = [
  '+44 7700 900123',
  '+447700900456',
  '+44 (7700) 900-789',
];

/** A day from now. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The behaviour every SMS driver must have: `smsSuite(3, async () => ({ sms, ... }))`. It sends a
 * message with every field and gets a result per recipient; refuses an invalid message before the
 * driver; maps the library's errors (with `failNext`); and fails a send after `close`.
 */
export function smsSuite(file: number, create: SmsSuiteFactory): void {
  const n = String(file);
  let target: SmsSuiteTarget | undefined;

  /** The target, once `beforeAll` opened it. */
  const opened = (): SmsSuiteTarget => {
    assert.ok(target !== undefined, 'the factory of smsSuite gave no connection');
    return target;
  };

  /** The fields of the full message the driver refuses. */
  const refused = (): readonly SmsSuiteRefusal[] => opened().refuses ?? [];

  /** The content the driver takes: the text, or the target's template. */
  const content = (): Pick<SmsMessage, 'text' | 'template'> => {
    const { template } = opened();
    if (refused().includes('text')) {
      assert.ok(template !== undefined, 'a driver that refuses text gives a template');
      return { template };
    }
    return { text: 'Your bike waits at the branch.' };
  };

  /** A message of the suite to `count` recipients, with `extra` over it. */
  const message = (extra: Partial<SmsMessage> = {}, count = 3): SmsMessage => {
    const { recipients = RECIPIENTS, from } = opened();
    return {
      ...(from === undefined || refused().includes('from') ? {} : { from }),
      to: recipients.slice(0, count),
      ...content(),
      ...extra,
    };
  };

  /** A message of the suite without its text or template. */
  const plain = (): SmsMessage => {
    const { from, to } = message();
    return from === undefined ? { to } : { from, to };
  };

  /** Every optional field of the full message, the refused ones included. */
  const full = (): Required<Omit<SmsMessage, 'to'>> => ({
    reference: 'R-1001',
    sendAt: new Date(Date.now() + DAY_MS),
    validityMs: 60 * 60 * 1000,
    tags: ['rental'],
    from: opened().from ?? 'Velo',
    text: 'Your bike waits at the branch.',
    template: opened().template ?? { id: 'rental-ready', data: { branch: 'Kadıköy' } },
  });

  /** The key of a refused field in a message. */
  const keyOf = (field: SmsSuiteRefusal): keyof Omit<SmsMessage, 'to'> =>
    field === 'send-at' ? 'sendAt' : field === 'validity' ? 'validityMs' : field;

  beforeAll(async () => {
    target = await create();
  });

  afterAll(async () => {
    if (target === undefined) {
      return;
    }
    await target.sms.close();
    await target.dispose?.();
  });

  describe(`[${n}.1] send`, () => {
    test(`[${n}.1.1] sends every field and answers a result per recipient`, async () => {
      const { sms, recipients = RECIPIENTS } = opened();
      const { reference, sendAt, validityMs, tags } = full();
      const sent = await sms.send(
        message({
          reference,
          tags,
          ...(refused().includes('send-at') ? {} : { sendAt }),
          ...(refused().includes('validity') ? {} : { validityMs }),
        }),
      );
      assert.equal(typeof sent.messageId, 'string');
      assert.notEqual(sent.messageId, '');
      const numbers = recipients.map((r) => r.replace(/[\s\-.()]/g, ''));
      testMatch.same([...sent.accepted].sort(), [...numbers].sort());
      testMatch.same(sent.refused, []);
      testMatch.same(
        sent.results.map((r) => r.to),
        numbers,
      );
      for (const result of sent.results) {
        assert.equal(result.isAccepted, true);
      }
    });

    test(`[${n}.1.2] sends a long and a non-GSM text, with their parts`, async (context) => {
      if (refused().includes('text')) {
        context.skip();
      }
      const { sms } = opened();
      const long = await sms.send(
        message({ text: 'Your bike waits at the branch. '.repeat(7) }, 1),
      );
      assert.ok((long.results[0]?.segments ?? 0) >= 1, JSON.stringify(long.results));
      const unicode = await sms.send(message({ text: 'Bisikletiniz şubede sizi bekliyor.' }, 1));
      assert.ok((unicode.results[0]?.segments ?? 0) >= 1, JSON.stringify(unicode.results));
    });

    test(`[${n}.1.3] refuses the fields its provider cannot take, before the call`, async () => {
      const { sms, deliveries } = opened();
      const before = deliveries?.();
      const fields = full();
      for (const field of refused()) {
        const key = keyOf(field);
        const sending = sms.send({
          ...plain(),
          ...(field === 'text' || field === 'template' ? {} : content()),
          [key]: fields[key],
        });
        const e = await testTool.rejectionOf(sending);
        assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
        assert.equal(e.params['field'], field);
      }
      assert.equal(deliveries?.(), before);
    });
  });

  describe(`[${n}.2] invalid messages`, () => {
    test(`[${n}.2.1] refuses an invalid message before the driver`, async () => {
      const { sms, deliveries } = opened();
      const before = deliveries?.();
      const cases: readonly (readonly [string, SmsMessage])[] = [
        ['to', message({ to: [] })],
        ['to', message({ to: 'not-a-number' })],
        ['to', message({ to: '05321234567' })],
        ['to', message({ to: '+0123456789' })],
        ['text', { ...plain(), text: ' ' }],
        ['template', { ...message(), text: 'Hi', template: { id: 'x' } }],
        ['from', message({ from: 'Velo Rentals Istanbul' })],
        ['send-at', message({ sendAt: new Date(Date.now() - DAY_MS) })],
        ['validity', message({ validityMs: -1 })],
        ['reference', message({ reference: 'a\nb' })],
      ];
      for (const [field, invalid] of cases) {
        const e = await testTool.rejectionOf(sms.send(invalid));
        assert.ok(e instanceof SmsInvalidError, `${field}: ${String(e)}`);
        assert.equal(e.params['field'], field);
      }
      assert.equal(deliveries?.(), before);
    });

    test(`[${n}.2.2] takes the sender characters its driver lists and refuses the others`, async () => {
      const { sms, deliveries } = opened();
      const other = SENDER_SIGNS.find((c) => !sms.senderChars.includes(c));
      if (other !== undefined) {
        const before = deliveries?.();
        const e = await testTool.rejectionOf(sms.send(message({ from: `Velo${other}A` }, 1)));
        assert.ok(e instanceof SmsInvalidError, `${other}: ${String(e)}`);
        assert.equal(e.params['field'], 'from');
        assert.equal(deliveries?.(), before);
      }
      if (!refused().includes('from')) {
        for (const c of sms.senderChars) {
          const sent = await sms.send(message({ from: `Velo${c}A` }, 1));
          assert.equal(sent.accepted.length, 1, c);
        }
      }
    });
  });

  describe(`[${n}.3] errors`, () => {
    test(`[${n}.3.1] every failure of the library comes out as its class`, async () => {
      const { sms, failNext } = opened();
      // A driver that cannot fake its failures leaves them to its own tests.
      const failures = failNext === undefined ? [] : FAILURES;
      for (const [failure, cls] of failures) {
        if (failNext?.(failure) === false) {
          continue;
        }
        const e = await testTool.rejectionOf(sms.send(message({}, 1)));
        assert.ok(e instanceof cls, `${failure}: ${String(e)}`);
      }
      assert.equal(sms.isConnected, true);
    });
  });

  describe(`[${n}.4] closed`, () => {
    test(`[${n}.4.1] a send after close fails as unavailable`, async () => {
      const { sms } = opened();
      await sms.close();
      assert.equal(sms.isConnected, false);
      await assert.rejects(sms.send(message()), SmsUnavailableError);
    });
  });
}
