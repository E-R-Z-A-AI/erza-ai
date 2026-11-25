import type { CodeConnector } from './connector.ts';
import { emailImapSmtp } from './connectors/email-imap-smtp/index.ts';
import { facebookGraph } from './connectors/facebook-graph/index.ts';
import { redis } from './connectors/redis/index.ts';

// Adding a code connector is one line here plus its folder under connectors/.
export const CODE_CONNECTORS: readonly CodeConnector[] = [redis, facebookGraph, emailImapSmtp];
