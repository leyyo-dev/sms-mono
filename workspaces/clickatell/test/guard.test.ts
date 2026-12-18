import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-clickatell', () => import('@leyyo/sms-clickatell'));
