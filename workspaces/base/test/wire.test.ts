import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { DeveloperError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  SmsEncodingItems,
  SmsInvalidError,
  smses,
  smsSegmentTool,
  SmsShiftTableItems,
  smsShiftTables,
} from '@leyyo/sms';
import { portugueseShiftTable } from '@leyyo/sms/shift/portuguese';
import { spanishShiftTable } from '@leyyo/sms/shift/spanish';
import { turkishShiftTable } from '@leyyo/sms/shift/turkish';
import { SmsMemory } from '@leyyo/sms/testing';

// `wire-builder.ts` is internal: its tests run on the sources only (see CONTRIBUTING.md).
const IS_DIST = process.env['LEYYO_TEST_MODE'] === 'dist';

afterEach(() => {
  smses.$testReset();
  smsShiftTables.$testReset();
});

/** An open memory connection whose default sender is `Velo`. */
async function opened(from?: string): Promise<SmsMemory> {
  const sms = SmsMemory.create()
    .configure(from === undefined ? {} : { from })
    .attach();
  await sms.connect();
  return sms;
}

describe('the message drivers get', () => {
  test('[sms-t110] numbers in E.164 once each, the sender with its kind, the text counted', async () => {
    const sms = await opened('Velo');
    const sendAt = new Date(Date.now() + 60_000);
    await sms.send({
      to: ['+1 (202) 555-0142', '+12025550142', '+44 7700.900.123'],
      text: 'Your bike waits at the branch.',
      reference: 'R-1001',
      sendAt,
      validityMs: 3_600_000,
      tags: ['rental'],
    });
    assert.equal(sms.sent.length, 1);
    testMatch.same(sms.last, {
      from: { value: 'Velo', kind: 'alphanumeric' },
      to: ['+12025550142', '+447700900123'],
      text: 'Your bike waits at the branch.',
      counted: { encoding: 'gsm-7', units: 30, segments: 1 },
      reference: 'R-1001',
      sendAt,
      validityMs: 3_600_000,
      tags: ['rental'],
      messageId: 'memory-1',
      accepted: ['+12025550142', '+447700900123'],
    });
  });

  test('[sms-t111] the sender of the message wins; a phone number and a short code', async () => {
    const sms = await opened('Velo');
    await sms.send({ from: '+1 202 555 0100', to: '+12025550142', text: 'Hi' });
    testMatch.same(sms.last?.from, { value: '+12025550100', kind: 'phone' });
    await sms.send({ from: '12345', to: '+12025550142', text: 'Hi' });
    testMatch.same(sms.last?.from, { value: '12345', kind: 'short-code' });
    smses.$testReset();
    const none = await opened();
    await none.send({ to: '+12025550142', text: 'Hi' });
    assert.equal(none.last?.from, undefined);
  });

  test('[sms-t112] a template instead of a text, never both', async () => {
    const sms = await opened();
    await sms.send({ to: '+12025550142', template: { id: ' SMS_1 ', data: { code: '4821' } } });
    testMatch.same(sms.last?.template, { id: 'SMS_1', data: { code: '4821' } });
    assert.equal(sms.last?.counted, undefined);
    const e = await testTool.rejectionOf(
      sms.send({ to: '+12025550142', text: 'Hi', template: { id: 'SMS_1' } }),
    );
    assert.ok(e instanceof SmsInvalidError);
    assert.equal(e.params['field'], 'template');
  });

  test('[sms-t113] a wrong from of the options stops the connect', async () => {
    const sms = SmsMemory.create().configure({ from: 'Velo Rentals Istanbul' }).attach();
    assert.equal(await testTool.rejectionCodeOf(sms.connect()), 'leyyo.sms.wrong-from');
  });
});

describe('segments', () => {
  test('[sms-t114] GSM-7 takes 160 in one part, 153 in each of more', () => {
    assert.equal(smsSegmentTool.of('').segments, 1);
    testMatch.same(smsSegmentTool.of('a'.repeat(160)), {
      encoding: 'gsm-7',
      units: 160,
      segments: 1,
    });
    testMatch.like(smsSegmentTool.of('a'.repeat(161)), { segments: 2 });
    testMatch.like(smsSegmentTool.of('a'.repeat(306)), { segments: 2 });
    testMatch.like(smsSegmentTool.of('a'.repeat(307)), { segments: 3 });
  });

  test('[sms-t115] an extension character takes two septets and is never split', () => {
    assert.equal(smsSegmentTool.of('{}').units, 4);
    testMatch.like(smsSegmentTool.of('€'.repeat(80)), {
      encoding: 'gsm-7',
      units: 160,
      segments: 1,
    });
    testMatch.like(smsSegmentTool.of(`${'a'.repeat(152)}€${'a'.repeat(10)}`), {
      units: 164,
      segments: 2,
    });
    // 152 + the escape would split at 153: the euro goes whole into the second part.
    testMatch.like(smsSegmentTool.of(`${'a'.repeat(152)}€${'a'.repeat(152)}`), { segments: 3 });
  });

  test('[sms-t116] UCS-2 takes 70 in one part, 67 in each of more; a surrogate pair is never split', () => {
    assert.equal(smsSegmentTool.of('🚲').units, 2);
    testMatch.same(smsSegmentTool.of('ş'.repeat(70)), {
      encoding: 'ucs-2',
      units: 70,
      segments: 1,
    });
    testMatch.like(smsSegmentTool.of('ş'.repeat(71)), { segments: 2 });
    testMatch.like(smsSegmentTool.of('ş'.repeat(134)), { segments: 2 });
    testMatch.like(smsSegmentTool.of(`${'ş'.repeat(66)}🚲${'ş'.repeat(10)}`), {
      units: 78,
      segments: 2,
    });
    testMatch.same([...SmsEncodingItems], ['gsm-7', 'ucs-2']);
  });

  test('[sms-t628] with the Turkish shift table, Turkish letters take two septets and parts are 155 / 149', () => {
    smsShiftTables.attach(turkishShiftTable);
    // Without the table a Turkish letter makes the text UCS-2.
    testMatch.like(smsSegmentTool.of('Şubede'), { encoding: 'ucs-2', units: 6 });
    testMatch.same(smsSegmentTool.of('Şubede', { shift: 'turkish' }), {
      encoding: 'gsm-7',
      units: 7,
      segments: 1,
      shift: 'turkish',
    });
    // The header of the table: 155 septets in one part, 149 in each of more.
    testMatch.like(smsSegmentTool.of(`ş${'a'.repeat(153)}`, { shift: 'turkish' }), {
      units: 155,
      segments: 1,
    });
    testMatch.like(smsSegmentTool.of(`ş${'a'.repeat(154)}`, { shift: 'turkish' }), { segments: 2 });
    testMatch.like(smsSegmentTool.of(`ş${'a'.repeat(296)}`, { shift: 'turkish' }), {
      units: 298,
      segments: 2,
    });
    // 148 + the escape would split at 149: the letter goes whole into the second part.
    testMatch.like(
      smsSegmentTool.of(`${'a'.repeat(148)}ğ${'a'.repeat(10)}`, { shift: 'turkish' }),
      {
        segments: 2,
      },
    );
    // ç and the extension table stay as they are; a text the default alphabet takes needs no table.
    testMatch.same(smsSegmentTool.of('Çç{€}', { shift: 'turkish' }), {
      encoding: 'gsm-7',
      units: 9,
      segments: 1,
      shift: 'turkish',
    });
    testMatch.same(smsSegmentTool.of('Bisiklet', { shift: 'turkish' }), {
      encoding: 'gsm-7',
      units: 8,
      segments: 1,
    });
    // A character in neither table is UCS-2 still.
    testMatch.like(smsSegmentTool.of('şubede 🚲', { shift: 'turkish' }), { encoding: 'ucs-2' });
    assert.deepEqual([...SmsShiftTableItems], ['turkish', 'spanish', 'portuguese']);
  });

  test('[sms-t1021] a shift table that is not attached is a developer error; attaching twice is fine', () => {
    const error = testTool.errorOf(() => smsSegmentTool.of('Şubede', { shift: 'turkish' }));
    assert.equal((error as DeveloperError).code, 'leyyo.sms.shift.not-attached');
    // A text the default alphabet takes never asks for the table.
    testMatch.like(smsSegmentTool.of('Bisiklet', { shift: 'turkish' }), { encoding: 'gsm-7' });
    smsShiftTables.attach(turkishShiftTable);
    smsShiftTables.attach(turkishShiftTable);
    assert.deepEqual(
      smsShiftTables.list().map((t) => t.name),
      ['turkish'],
    );
    assert.equal(smsShiftTables.find('spanish'), undefined);
    const other = testTool.errorOf(() => {
      smsShiftTables.attach({ name: 'turkish', single: new Set('ş') });
    });
    assert.equal((other as DeveloperError).code, 'leyyo.sms.shift.duplicate');
  });

  test('[sms-t1022] the Spanish table counts its accented letters in two septets', () => {
    smsShiftTables.attach(spanishShiftTable);
    testMatch.same(smsSegmentTool.of('Código: ú', { shift: 'spanish' }), {
      encoding: 'gsm-7',
      units: 11,
      segments: 1,
      shift: 'spanish',
    });
    // ñ and ¿ are in the default alphabet: no table, no header.
    testMatch.same(smsSegmentTool.of('¿Mañana?', { shift: 'spanish' }), {
      encoding: 'gsm-7',
      units: 8,
      segments: 1,
    });
    testMatch.like(smsSegmentTool.of(`á${'a'.repeat(154)}`, { shift: 'spanish' }), {
      units: 156,
      segments: 2,
    });
    // A letter of another language's table is UCS-2 still.
    assert.equal(smsSegmentTool.of('ação', { shift: 'spanish' }).encoding, 'ucs-2');
  });

  test('[sms-t1023] the Portuguese table counts ã, õ, ç and the circumflex letters', () => {
    smsShiftTables.attach(portugueseShiftTable);
    testMatch.same(smsSegmentTool.of('Ação nº 1: você', { shift: 'portuguese' }), {
      encoding: 'ucs-2',
      units: 15,
      segments: 1,
    });
    testMatch.same(smsSegmentTool.of('Ação: você', { shift: 'portuguese' }), {
      encoding: 'gsm-7',
      units: 13,
      segments: 1,
      shift: 'portuguese',
    });
    // The Greek capitals the table repeats stay one septet of the default alphabet.
    assert.equal(smsSegmentTool.of('Ωã', { shift: 'portuguese' }).units, 3);
  });

  test.skipIf(IS_DIST)(
    '[sms-t629] the wire counts the parts with the shift table of the driver',
    async () => {
      const { wireBuilder } = await import('../src/wire-builder.ts');
      smsShiftTables.attach(turkishShiftTable);
      const connection = { name: 'tr', driver: 'memory', from: undefined, senderChars: [] };
      const message = { to: '+905321234567', text: 'Şubede' };
      testMatch.like(wireBuilder.build(message, { ...connection, shiftTable: 'turkish' }).counted, {
        encoding: 'gsm-7',
        shift: 'turkish',
      });
      assert.equal(
        wireBuilder.build(message, { ...connection, shiftTable: undefined }).counted?.encoding,
        'ucs-2',
      );
    },
  );
});

describe('sender characters', () => {
  test('[sms-t117] letters, digits and spaces only, without extra characters', async () => {
    const sms = await opened();
    for (const from of ['VELO A.S', 'VELO-A', 'ŞUBE']) {
      const e = await testTool.rejectionOf(sms.send({ from, to: '+12025550142', text: 'Hi' }));
      assert.ok(e instanceof SmsInvalidError, from);
      assert.equal(e.params['field'], 'from');
    }
  });

  test.skipIf(IS_DIST)(
    '[sms-t118] the extra characters of a driver; a letter among them counts as one',
    async () => {
      const { wireBuilder } = await import('../src/wire-builder.ts');
      const pattern = wireBuilder.senderPattern(['.', '-', ']', 'Ş']);
      for (const from of ['VELO A.S', 'A-B]C', 'Ş', 'ŞUBE AŞ1234']) {
        assert.ok(pattern.test(from), from);
      }
      for (const from of ['...', '12-34', 'ŞUBE AŞ12345', 'VELO&A']) {
        assert.ok(!pattern.test(from), from);
      }
    },
  );
});
