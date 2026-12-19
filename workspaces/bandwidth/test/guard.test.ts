import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-bandwidth', () => import('@leyyo/sms-bandwidth'));
