import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/sms-smseagle', () => import('@leyyo/sms-smseagle'));
