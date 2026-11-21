import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-vonage', () => import('@leyyo/sms-vonage'));
