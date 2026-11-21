import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-twilio', () => import('@leyyo/sms-twilio'));
