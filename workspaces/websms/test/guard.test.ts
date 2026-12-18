import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-websms', () => import('@leyyo/sms-websms'));
