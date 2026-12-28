import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-turbosms', () => import('@leyyo/sms-turbosms'));
