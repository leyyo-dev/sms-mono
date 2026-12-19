import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-octopush', () => import('@leyyo/sms-octopush'));
