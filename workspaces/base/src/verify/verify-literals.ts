// The literals of the verification area get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs.
import { defineLiteral } from '@leyyo/core';
import { SmsVerifyChannelItems } from './sms-verify-channel.ts';
import { SmsVerifyStatusItems } from './sms-verify-status.ts';

defineLiteral(SmsVerifyChannelItems, 'leyyo.sms.SmsVerifyChannel');
defineLiteral(SmsVerifyStatusItems, 'leyyo.sms.SmsVerifyStatus');
