import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-easysendsms', () => import('@leyyo/sms-easysendsms'));
