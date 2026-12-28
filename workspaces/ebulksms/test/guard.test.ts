import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-ebulksms', () => import('@leyyo/sms-ebulksms'));
