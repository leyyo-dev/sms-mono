import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smsapi', () => import('@leyyo/sms-smsapi'));
