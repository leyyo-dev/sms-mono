import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-gatewayapi', () => import('@leyyo/sms-gatewayapi'));
