// Command names the never-allowed floor and a runtime's own rule format both read, so the two lists cannot drift apart.
export const LAUNCHERS = new Set(['mshta', 'rundll32', 'regsvr32', 'bitsadmin', 'msiexec', 'wscript', 'cscript']);
export const SCHEDULER_CMDLETS = new Set(['register-scheduledtask', 'set-scheduledtask', 'new-scheduledtask']);
export const PRIVILEGE = new Set(['sudo', 'doas', 'su', 'runas', 'gsudo', 'pkexec']);
export const DISK = new Set(['format', 'format-volume', 'clear-disk', 'initialize-disk', 'diskpart', 'fdisk', 'sfdisk', 'parted', 'wipefs']);
export const SERVICE_CMDLETS = new Set(['stop-service', 'restart-service', 'remove-service']);
export const POWER = new Set(['shutdown', 'poweroff', 'halt', 'reboot', 'stop-computer', 'restart-computer']);
export const WMIC_POWER = new Set(['shutdown', 'reboot', 'win32shutdown', 'win32shutdowntracker']);
export const NESTED_SHELLS = new Set(['wsl']);
export const PS_SHELLS = ['pwsh', 'powershell'];
const ENCODED = '-encodedcommand';
export const isEncodedFlag = (a: string) => a.length >= 2 && (ENCODED.startsWith(a.toLowerCase()) || a.toLowerCase() === '-ec');
export const ENCODED_SPELLINGS = [ENCODED, ...Array.from({ length: ENCODED.length - 2 }, (_, i) => ENCODED.slice(0, i + 2)), '-ec'].filter(isEncodedFlag);
