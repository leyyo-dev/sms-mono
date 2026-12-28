import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-sendsms', () => import('@leyyo/sms-sendsms'));
