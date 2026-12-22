import { DeveloperError } from '@leyyo/core';
import type { SmsShiftTable } from '../sms-shift-table.ts';

/**
 * A national language single shift table of GSM-7, as `smsSegmentTool` counts with it: its name
 * and the characters it sends in two septets (the escape and the character), those it keeps of
 * the default extension table included.
 * @see 3GPP TS 23.038 6.2.1.2.3, A.2
 */
export interface SmsShiftTableDef {
  /** The language of the table. */
  readonly name: SmsShiftTable;
  /** The characters of the single shift table, two septets each. */
  readonly single: ReadonlySet<string>;
}

/**
 * The national shift tables `smsSegmentTool` may count with. Each language is a sub-entry of the
 * package (`@leyyo/sms/shift/turkish`), so a process holds only the tables it uses; a table is
 * attached once at start.
 */
export interface SmsShiftTables {
  /**
   * Makes a table known: `smsShiftTables.attach(turkishShiftTable)`. Attaching the same table
   * again does nothing (a driver whose provider sends with it attaches it too).
   * @throws {DeveloperError} `leyyo.sms.shift.duplicate` for another table under an attached name.
   */
  attach(table: SmsShiftTableDef): void;
  /** The table of a language; `undefined` when it is not attached. */
  find(name: SmsShiftTable): SmsShiftTableDef | undefined;
  /**
   * The table of a language.
   * @throws {DeveloperError} `leyyo.sms.shift.not-attached`.
   */
  get(name: SmsShiftTable): SmsShiftTableDef;
  /** The attached tables, in the order they were attached. */
  list(): readonly SmsShiftTableDef[];
  /** Only for tests: forgets every attached table. */
  $testReset(): void;
}

class SmsShiftTablesImpl implements SmsShiftTables {
  private readonly _tables = new Map<SmsShiftTable, SmsShiftTableDef>();

  attach(table: SmsShiftTableDef): void {
    const known = this._tables.get(table.name);
    if (known === undefined) {
      this._tables.set(table.name, table);
      return;
    }
    if (known !== table) {
      throw new DeveloperError(
        'leyyo.sms.shift.duplicate',
        `Another ${table.name} shift table is already attached`,
        {
          name: table.name,
          hint: 'A language has one single shift table (3GPP TS 23.038); a second one under its name would change how the parts of a text are counted.',
          fix: `Attach the table of the package: import { ${table.name}ShiftTable } from '@leyyo/sms/shift/${table.name}'.`,
        },
      );
    }
  }

  find(name: SmsShiftTable): SmsShiftTableDef | undefined {
    return this._tables.get(name);
  }

  get(name: SmsShiftTable): SmsShiftTableDef {
    const table = this._tables.get(name);
    if (table === undefined) {
      throw new DeveloperError(
        'leyyo.sms.shift.not-attached',
        `The ${name} shift table is not attached`,
        {
          name,
          hint: 'The national shift tables are sub-entries of @leyyo/sms, one per language, so a process loads only those it counts with.',
          fix: `Attach it once at start:\nimport { ${name}ShiftTable } from '@leyyo/sms/shift/${name}';\nsmsShiftTables.attach(${name}ShiftTable);`,
        },
      );
    }
    return table;
  }

  list(): readonly SmsShiftTableDef[] {
    return [...this._tables.values()];
  }

  $testReset(): void {
    this._tables.clear();
  }
}

/** The national shift tables of the process: `smsShiftTables.attach(turkishShiftTable)`. */
export const smsShiftTables: SmsShiftTables = new SmsShiftTablesImpl();
