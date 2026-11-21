import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-tencent', () => import('@leyyo/sms-tencent'));
