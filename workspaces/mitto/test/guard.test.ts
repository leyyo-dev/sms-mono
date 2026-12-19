import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-mitto', () => import('@leyyo/sms-mitto'));
