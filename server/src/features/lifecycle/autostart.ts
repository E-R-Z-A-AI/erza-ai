export type AutostartAction = 'on' | 'off' | 'status';

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

// A logon trigger for the current user only and a limited principal, so no administrator is needed. The task opens
// a minimised console that runs npm start; with no time limit, Task Scheduler never stops it.
export function autostartScript(action: AutostartAction, o: { taskName: string; root: string; node: string; npmCli: string | null }): string {
  const name = quote(o.taskName);
  if (action === 'status') return `$t = Get-ScheduledTask -TaskName ${name} -ErrorAction SilentlyContinue; if ($t) { "on ($($t.State))" } else { 'off' }`;
  if (action === 'off') return `if (Get-ScheduledTask -TaskName ${name} -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName ${name} -Confirm:$false; 'removed' } else { 'absent' }`;
  const npm = o.npmCli ? `"${o.node}" "${o.npmCli}"` : 'npm.cmd';
  return [
    '$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name',
    `$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ${quote(`/c start "ERZA" /min ${npm} start`)} -WorkingDirectory ${quote(o.root)}`,
    '$trigger = New-ScheduledTaskTrigger -AtLogOn -User $me',
    '$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited',
    '$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew',
    `Register-ScheduledTask -TaskName ${name} -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts ERZA when you sign in (npm run erza -- autostart off removes it).' -Force | Out-Null`,
    "'registered'",
  ].join('; ');
}
