import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-cellsynt', () => import('@leyyo/sms-cellsynt'));
