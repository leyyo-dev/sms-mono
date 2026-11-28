import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/sms-testing', () => import('@leyyo/sms-testing'));
