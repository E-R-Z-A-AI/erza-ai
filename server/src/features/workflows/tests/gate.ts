import type { TestResult } from '../../../../../contracts/workflow-tests.ts';
import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import { HttpError } from '../../../shared/http.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import { runCases, tally, type TestLimits } from './runner.ts';
import type { WorkflowTestStore } from './store.ts';

export class PublishGate {
  private readonly d: { tests: WorkflowTestStore; lang: ExpressionLanguage; limits: TestLimits };
  constructor(deps: PublishGate['d']) { this.d = deps; }

  async run(workflowId: string, def: WorkflowDefinition): Promise<TestResult[]> {
    return runCases(def, await this.d.tests.cases(workflowId), this.d.lang, this.d.limits);
  }

  // Resolves when the workflow has no tests or all of them pass; a failing case refuses with its name and reason.
  async pass(workflowId: string, def: WorkflowDefinition): Promise<{ ran: number }> {
    const results = await this.run(workflowId, def);
    const failed = results.filter((r) => r.outcome === 'failed');
    if (failed.length) {
      const first = failed[0];
      throw Object.assign(new HttpError(`${failed.length} of ${results.length} test${results.length === 1 ? '' : 's'} failed. First: "${first.name}": ${first.reason}`, 409, 'workflow-tests-failed'), { failures: failed });
    }
    return { ran: tally(results).passed };
  }
}
