import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-huawei', () => import('@leyyo/sms-huawei'));
