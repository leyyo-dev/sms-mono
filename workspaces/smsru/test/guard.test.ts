import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smsru', () => import('@leyyo/sms-smsru'));
