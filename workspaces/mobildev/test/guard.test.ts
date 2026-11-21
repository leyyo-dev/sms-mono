import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-mobildev', () => import('@leyyo/sms-mobildev'));
