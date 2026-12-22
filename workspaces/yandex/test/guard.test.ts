import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-yandex', () => import('@leyyo/sms-yandex'));
