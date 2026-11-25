import type { NodeModule } from '../module.ts';
import { node as manual } from './manual/index.ts';
import { node as schedule } from './schedule/index.ts';
import { node as webhook } from './webhook/index.ts';
import { node as service } from './service/index.ts';
import { node as workflowFinished } from './workflow_finished/index.ts';
import { node as inbox } from './inbox/index.ts';
import { node as file } from './file/index.ts';
import { node as chat } from './chat/index.ts';
import { node as respond } from './respond/index.ts';
import { node as form } from './form/index.ts';
import { node as formPage } from './form_page/index.ts';

export const MODULES: readonly NodeModule[] = [manual, schedule, webhook, service, workflowFinished, inbox, file, chat, respond, form, formPage];
