import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-aspsms', () => import('@leyyo/sms-aspsms'));
