import { guardSuite } from '@leyyo/test/vitest';

guardSuite(1, '@leyyo/sms-http', () => import('@leyyo/sms-http'));
