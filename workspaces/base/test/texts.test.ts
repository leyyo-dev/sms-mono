import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import {
  SmsAuthenticationError,
  SmsInvalidError,
  SmsInvalidNumberError,
  SmsProviderError,
  SmsQuotaError,
  SmsRejectedError,
  SmsReportSignatureError,
  SmsReportStatusItems,
  SmsTimeoutError,
  SmsUnavailableError,
  SmsEncodingItems,
  SmsSenderKindItems,
  SmsShiftTableItems,
} from '@leyyo/sms';
import { SmsUncertainSendError } from '@leyyo/sms/delayed';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported error class has an en text (the leyyo `txt` rule).
const texts = en as Record<string, Record<string, string> | undefined>;

describe('en texts', () => {
  test('[sms-t107] every error class has a text', () => {
    const errors = texts['leyyo.sms.error'] ?? {};
    const classes = [
      SmsAuthenticationError,
      SmsInvalidError,
      SmsInvalidNumberError,
      SmsProviderError,
      SmsQuotaError,
      SmsRejectedError,
      SmsReportSignatureError,
      SmsTimeoutError,
      SmsUnavailableError,
      SmsUncertainSendError,
    ];
    for (const cls of classes) {
      assert.equal(typeof errors[cls.name], 'string', cls.name);
    }
    // The verification area's classes share the root; sms-t1060 checks them.
    testMatch.same(
      Object.keys(errors)
        .filter((n) => !n.startsWith('SmsVerify'))
        .sort(),
      classes.map((c) => c.name).sort(),
    );
  });

  test('[sms-t108] each class answers its status', () => {
    const statuses: [number | undefined, { params: Record<string, unknown> }][] = [
      [503, new SmsUnavailableError()],
      [undefined, new SmsAuthenticationError()],
      [429, new SmsQuotaError()],
      [504, new SmsTimeoutError()],
      [422, new SmsRejectedError()],
      [422, new SmsInvalidNumberError()],
      [400, new SmsInvalidError()],
      [502, new SmsProviderError()],
    ];
    for (const [status, e] of statuses) {
      assert.equal(e.params['$status'], status);
    }
  });

  test('[sms-t109] every value of the literals has a text', () => {
    for (const [fqn, items] of [
      ['leyyo.sms.SmsEncoding', SmsEncodingItems],
      ['leyyo.sms.SmsSenderKind', SmsSenderKindItems],
      ['leyyo.sms.SmsReportStatus', SmsReportStatusItems],
      ['leyyo.sms.SmsShiftTable', SmsShiftTableItems],
    ] as const) {
      assert.ok(texts[fqn] !== undefined, fqn);
      testMatch.same(Object.keys(texts[fqn]).sort(), [...items].sort());
    }
  });
});
