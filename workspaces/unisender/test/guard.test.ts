import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-unisender', () => import('@leyyo/sms-unisender'));
