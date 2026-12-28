// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { SmsConnectionScopeItems } from './sms-connection-scope.ts';
import { SmsEncodingItems } from './sms-encoding.ts';
import { SmsReportStatusItems } from './sms-report-status.ts';
import { SmsSenderKindItems } from './sms-sender-kind.ts';
import { SmsShiftTableItems } from './sms-shift-table.ts';
import { FQN } from './leyyo/namespace.ts';

defineLiteral(SmsConnectionScopeItems, FQN.of('SmsConnectionScope'));
defineLiteral(SmsEncodingItems, FQN.of('SmsEncoding'));
defineLiteral(SmsSenderKindItems, FQN.of('SmsSenderKind'));
defineLiteral(SmsReportStatusItems, FQN.of('SmsReportStatus'));
defineLiteral(SmsShiftTableItems, FQN.of('SmsShiftTable'));
