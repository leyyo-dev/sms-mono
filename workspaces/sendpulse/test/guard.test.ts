import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-sendpulse', () => import('@leyyo/sms-sendpulse'));
