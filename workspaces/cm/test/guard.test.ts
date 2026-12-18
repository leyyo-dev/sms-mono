import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-cm', () => import('@leyyo/sms-cm'));
