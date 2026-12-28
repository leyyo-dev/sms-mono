import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smsmessenger', () => import('@leyyo/sms-smsmessenger'));
