import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-bird', () => import('@leyyo/sms-bird'));
