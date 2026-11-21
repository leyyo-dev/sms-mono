import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-infobip', () => import('@leyyo/sms-infobip'));
