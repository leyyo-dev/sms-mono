import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smsfactor', () => import('@leyyo/sms-smsfactor'));
