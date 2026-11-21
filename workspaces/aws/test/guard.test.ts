import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-aws', () => import('@leyyo/sms-aws'));
