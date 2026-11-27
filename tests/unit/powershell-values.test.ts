import { describe, expect, it } from 'vitest';
import { commandDanger } from '../../server/src/features/sessions/danger.ts';

const LIMIT = 4000;
const run = (command: string, powershell: boolean) => commandDanger(command, { maxChars: LIMIT, parseChars: LIMIT * 5, powershell })?.reason ?? null;
const ps = (command: string) => run(command, true);
const BUILT = ['runs a command it builds at run time', 'runs a command whose name is built when it runs'];
const built = (reason: string | null) => BUILT.includes((reason ?? '').split(':')[0]);

describe('ordinary PowerShell is not a command built at run time', () => {
  it.each([
    String.raw`Get-Content "$env:TEMP\t004-a1.log" -Tail 15; "----"; if (Test-Path "$env:TEMP\t004-a2.log") { Get-Content "$env:TEMP\t004-a2.log" -Tail 15 }`,
    '(Get-Process dotnet -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -gt (Get-Date).AddMinutes(-15) }).Count',
    String.raw`$i=0; while ($i -lt 100 -and -not (Test-Path "$env:TEMP\a.log" -PathType Leaf) -or ($i -lt 100 -and -not (Select-String -Path "$env:TEMP\a.log" -Pattern 'error' -Quiet))) { Start-Sleep 5; $i++ }; Get-Content "$env:TEMP\a.log" -Tail 6`,
    `$f='a.cs','b.cs'; foreach ($x in $f) { "== $x"; Get-Content $x -TotalCount 5 }`,
    `$f='a.cs','b.cs'; foreach ($x in $f) { "--- $x ---"; Get-Content $x }`,
    String.raw`$f = "src\a.cs"; Get-Content $f`, String.raw`Get-Content "$env:TEMP\x.log" -Tail 8`, '"EXIT=$LASTEXITCODE"', '[void]$sb.Append("a")', '"== $x" | Out-Host',
  ])('lets %s through', (command) => { expect(ps(command)).toBeNull(); });

  it.each([
    '& $cmd', '& $cmd -arg 1', '&$cmd', '& ("Get-Chi" + "ldItem")', '& (Get-Command $n) x', 'Invoke-Expression $c', '$x = "rm"; $x -rf ~', '$cmd args', String.raw`.\$name.ps1`,
    'Get-ChildItem | ForEach-Object { & $_.FullName }', '$(echo rm) -rf build', '$(echo rm) -f build', '$(echo rm) -and build', '$(echo rm) -1 build', '`echo rm` -rf build',
    'bash -c "$CMD"', 'iex $payload',
  ])('still flags %s', (command) => { expect(built(ps(command))).toBe(true); });

  it('reads a quoted string or a type literal as a value only in PowerShell', () => {
    for (const command of ['"$x" args', '"== $x"', '[v]$x args']) expect(built(run(command, false))).toBe(true);
    expect(built(ps('"$x" args'))).toBe(true);
  });

  it('still refuses an encoded command', () => {
    expect(ps('powershell -EncodedCommand SQBFAFgA')).toMatch(/encoded command/);
  });
});
