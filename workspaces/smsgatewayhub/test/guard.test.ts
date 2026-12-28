import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smsgatewayhub', () => import('@leyyo/sms-smsgatewayhub'));
