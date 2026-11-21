import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-clicksend', () => import('@leyyo/sms-clicksend'));
