import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-acs', () => import('@leyyo/sms-acs'));
