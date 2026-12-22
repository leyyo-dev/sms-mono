// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { SmsConnectionScopeItems } from './sms-connection-scope.ts';
import { SmsEncodingItems } from './sms-encoding.ts';
import { SmsReportStatusItems } from './sms-report-status.ts';
import { SmsSenderKindItems } from './sms-sender-kind.ts';
import { SmsShiftTableItems } from './sms-shift-table.ts';

defineLiteral(SmsConnectionScopeItems, 'leyyo.sms.SmsConnectionScope');
defineLiteral(SmsEncodingItems, 'leyyo.sms.SmsEncoding');
defineLiteral(SmsSenderKindItems, 'leyyo.sms.SmsSenderKind');
defineLiteral(SmsReportStatusItems, 'leyyo.sms.SmsReportStatus');
defineLiteral(SmsShiftTableItems, 'leyyo.sms.SmsShiftTable');
