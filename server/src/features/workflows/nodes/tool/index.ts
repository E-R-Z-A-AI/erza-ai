import type { NodeModule } from '../module.ts';
import { node as mcp } from './mcp/index.ts';
import { node as serviceAction } from './service-action/index.ts';
import { node as httpRequest } from './http-request/index.ts';
import { node as browserPage } from './browser-page/index.ts';
import { node as browserAct } from './browser-act/index.ts';

export const MODULES: readonly NodeModule[] = [mcp, serviceAction, httpRequest, browserPage, browserAct];
