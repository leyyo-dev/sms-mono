import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-dexatel', () => import('@leyyo/sms-dexatel'));
