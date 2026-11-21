import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-plivo', () => import('@leyyo/sms-plivo'));
