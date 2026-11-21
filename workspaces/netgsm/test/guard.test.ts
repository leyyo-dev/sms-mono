import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-netgsm', () => import('@leyyo/sms-netgsm'));
