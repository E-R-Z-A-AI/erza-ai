import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKFLOW, workflowInvocation } from '../../server/src/features/harness/workflow.ts';
import { runProcess } from '../../server/src/shared/process.ts';

// A folder name built to break out of a quoted PowerShell string: ASCII and typographic quotes, ; and $( ).
describe('a hostile folder name cannot inject into the workflow invocation', () => {
  it('runs only the script, passes the arguments intact, keeps Arabic output and the exit code', async () => {
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-inject-')));
    // Balanced so that the old interpolated form parsed and ran the injected statement.
    const root = path.join(base, "a’; Write-Output INJECTED; & ‘");
    const second = path.join(base, "b' $(Write-Output INJECTED2) `x");
    fs.mkdirSync(path.join(root, path.dirname(WORKFLOW)), { recursive: true });
    fs.writeFileSync(path.join(root, WORKFLOW), "Write-Output (\"ARGS=\" + ($args -join '|'))\nWrite-Output 'نص عربي'\nexit 3\n", 'utf8');
    const invocation = workflowInvocation('pwsh', root, ['doctor', '-Json']);
    const result = await runProcess('pwsh', invocation.args, { cwd: root, env: invocation.env, timeoutMs: 60_000, outputLimitChars: 10_000 });
    expect(result.stdout).not.toContain('INJECTED');
    expect(result.stdout).toContain('ARGS=doctor|-Json');
    expect(result.stdout).toContain('نص عربي');
    expect(result.exitCode).toBe(3);
    fs.mkdirSync(path.join(second, path.dirname(WORKFLOW)), { recursive: true });
    fs.writeFileSync(path.join(second, WORKFLOW), "Write-Output ('ARGS=' + ($args -join '|'))\nexit 0\n", 'utf8');
    const other = workflowInvocation('pwsh', second, ['check-index']);
    const r2 = await runProcess('pwsh', other.args, { cwd: second, env: other.env, timeoutMs: 60_000, outputLimitChars: 10_000 });
    expect(r2.stdout).not.toContain('INJECTED');
    expect(r2.stdout).toContain('ARGS=check-index');
    expect(r2.exitCode).toBe(0);
    fs.rmSync(base, { recursive: true, force: true });
  });
});
