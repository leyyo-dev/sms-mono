import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-isms', () => import('@leyyo/sms-isms'));
