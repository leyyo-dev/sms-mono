import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-sendpk', () => import('@leyyo/sms-sendpk'));
