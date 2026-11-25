import { describe, expect, it } from 'vitest';
import { isReadOnlyCommand, parseReadOnlyAllowlist } from '../../server/src/features/sessions/read-only-command.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const allow = parseReadOnlyAllowlist(loadConfig({ ACC_DATA_DIR: '.' }).scopedReadOnlyCommands);

const READ_ONLY = [
  'cat a.txt', 'head -n 5 a.ts', 'tail -f log', 'ls -la src', 'dir /b', 'pwd', 'echo hello', 'wc -l a', 'grep -rn foo src', 'rg foo', 'findstr /s foo *.ts',
  'find . -name "*.ts"', 'which node', 'where node', 'stat a', 'file a', 'diff a b', 'type a.txt',
  'git status', 'git log --oneline -5', 'git diff HEAD~1', 'git show HEAD', 'git branch', 'git branch -a', 'git branch --list "x*"', 'git rev-parse HEAD', 'git ls-files', 'git blame a.ts', 'git grep foo',
  'sed -n 1,5p a', "sed -n '/foo/p' a", 'sort a', 'sort -r a', 'uniq a', 'cut -d, -f1 a', 'tr a-z A-Z',
  'cd src && ls', 'cd src; cat a', 'cat a | grep x | wc -l', 'ls 2>/dev/null', 'cat a > /dev/null', 'cat a 2>&1', 'cat a >NUL', 'ls; ls',
  'bash -c "bash -c ls"', 'bash -c "ls"', 'sh -c "cat a | head"', 'cmd /c dir', 'cmd /c type a.txt',
  'Get-Content a.txt', 'Get-ChildItem -Recurse', 'Select-String -Pattern foo a', 'Get-Item a', 'Test-Path a', 'gc a | sls foo', 'pwsh -Command "Get-Content a"', 'powershell -c "Get-ChildItem"',
  'C:\\Windows\\System32\\where.exe node','/usr/bin/cat a',
];

const NOT_READ_ONLY = [
  '', '   ', 'rm x', 'cat a > b', 'cat a >> b', 'echo hi > b', 'ls 2> err.txt', 'cat a &> out', 'cat a | tee b', 'ls; rm x', 'ls && rm x', 'ls | rm x', 'cd a && rm x', 'echo $(rm x)', 'echo `rm x`', 'cat <(rm x)', 'echo ${X:=y}',
  'cat <<EOF\nhi\nEOF', 'cat a <<< hi',
  'git branch -D x', 'git branch -d x', 'git branch -m a b', 'git branch newbranch', 'git commit -m x', 'git push', 'git checkout x', 'git reset --hard', 'git diff --output=x', 'git -C . status', 'git', 'git stash', 'git grep -O foo',
  'find . -delete', 'find . -exec rm {} ;', 'find . -execdir rm x', 'find . -ok rm x', 'find . -fprint out', 'find . -fprintf out x',
  'sed -i s/a/b/ f', 'sed -i.bak s/a/b/ f', 'sed --in-place s/a/b/ f', 'sed -ni 1p f', 'sed s/a/b/ f', 'sed -n 1p -f script f', "sed -n '1e' f",
  'sort -o out a', 'sort --output=out a', 'uniq a b', 'tree -o out', 'rg --pre cmd foo', 'file -C',
  'bash -c "rm x"', "bash -c \"bash -c 'rm x'\"",'sh -c "ls; rm x"', 'bash x.sh', 'cmd /c del x', 'sudo ls', 'env ls', 'xargs ls', 'nohup ls', 'timeout 5 ls', 'exec ls', 'eval ls', 'time ls',
  'node -e "1"', 'python a.py', 'npm test', 'npx vitest', 'pnpm install', 'make', 'curl x', 'mkdir d', 'touch f', 'cp a b', 'mv a b', 'chmod +x a', 'dd if=a of=b',
  'FOO=1 ls', 'GIT_EXTERNAL_DIFF=x git diff', 'ls\nrm x',
  'Remove-Item a', 'Set-Content a b', 'Get-Content a | Set-Content b', 'Get-Content a | Out-File b', 'Get-Content a | Tee-Object b', 'Get-Content a > b', 'iex "ls"', 'Invoke-Expression ls', 'pwsh -EncodedCommand abc', 'pwsh -File x.ps1', 'powershell -Command "Remove-Item a"', 'Get-ChildItem | ForEach-Object { Remove-Item $_ }', 'Start-Process notepad', '. ./x.ps1',
  'del a', 'rd /s a', 'copy a b', 'ren a b', 'cmd /c "echo x > f"',
];

describe('isReadOnlyCommand', () => {
  it.each(READ_ONLY)('allows %j', (c) => expect(isReadOnlyCommand(c, allow)).toBe(true));
  it.each(NOT_READ_ONLY)('refuses %j', (c) => expect(isReadOnlyCommand(c, allow)).toBe(false));

  it('uses an overriding list from the environment and rejects a malformed entry', () => {
    const only = parseReadOnlyAllowlist(['cat']);
    expect(isReadOnlyCommand('cat a', only)).toBe(true);
    expect(isReadOnlyCommand('ls', only)).toBe(false);
    expect(loadConfig({ ACC_DATA_DIR: '.', ACC_SCOPED_READONLY_COMMANDS: 'cat,ls' }).scopedReadOnlyCommands).toEqual(['cat', 'ls']);
    expect(() => parseReadOnlyAllowlist([':x'])).toThrow(/ACC_SCOPED_READONLY_COMMANDS/);
  });
});
