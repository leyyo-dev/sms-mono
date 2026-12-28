import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-cpsms', () => import('@leyyo/sms-cpsms'));
