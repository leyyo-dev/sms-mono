import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-textmagic', () => import('@leyyo/sms-textmagic'));
