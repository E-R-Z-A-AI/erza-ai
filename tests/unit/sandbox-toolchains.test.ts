import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInstallPaths, toolchainReadPaths } from '../../server/src/features/sandbox/toolchains.ts';

const win = (...parts: string[]) => path.win32.join(...parts);

describe.skipIf(process.platform !== 'win32')('the toolchain folders a sandboxed session is granted', () => {
  const home = 'C:\\Users\\me';
  const files = new Set([
    win('C:\\Program Files\\nodejs', 'node.exe'), win('C:\\Program Files\\nodejs', 'npm.cmd'),
    win('C:\\Program Files\\Git\\cmd', 'git.exe'), win('C:\\Python315\\Scripts', 'pip.exe'),
    win(home, 'AppData\\Local\\Microsoft\\WindowsApps', 'python.exe'),
    win(home, 'node.exe'), win('C:\\', 'git.exe'), win('C:\\Users', 'py.exe'),
    win('D:\\notes', 'readme.txt'), 'C:\\uv\\cpython-3.12', win('C:\\uv\\cpython-3.12', 'python.exe'),
  ].map((p) => p.toLowerCase()));
  const exists = (p: string) => files.has(path.win32.normalize(p).toLowerCase());
  const PATH = ['C:\\Program Files\\nodejs', 'C:\\Program Files\\Git\\cmd', 'C:\\Python315\\Scripts', `${home}\\AppData\\Local\\Microsoft\\WindowsApps`, home, 'C:\\', 'C:\\Users', 'D:\\notes', 'relative\\bin', 'C:\\Program Files\\nodejs'].join(';');

  it('takes the folder of each tool, the install around a launcher folder, and the registered installs that exist', () => {
    const read = toolchainReadPaths({ env: { Path: PATH, PATHEXT: '.EXE;.CMD' }, tools: ['node', 'npm', 'git', 'pip', 'python', 'py'], home, registered: ['C:\\uv\\cpython-3.12', 'C:\\gone'], exists });
    expect(read).toEqual(['C:\\Program Files\\nodejs', 'C:\\Program Files\\Git', 'C:\\Python315', 'C:\\uv\\cpython-3.12']);
  });

  it('never grants a drive root, the home folder or a folder above it, the Store app aliases or a folder with none of the tools', () => {
    const read = toolchainReadPaths({ env: { PATH, PATHEXT: '.EXE;.CMD' }, tools: ['node', 'git', 'py', 'python'], home, exists });
    for (const wide of ['C:\\', home, 'C:\\Users', 'D:\\notes']) expect(read).not.toContain(wide);
    expect(read.some((p) => /WindowsApps/i.test(p))).toBe(false);
    expect(toolchainReadPaths({ env: { PATH }, tools: [], home, exists })).toEqual([]);
  });
});

describe.skipIf(process.platform !== 'win32')('a planted PATH folder or registry value grants nothing', () => {
  const home = 'C:\\Users\\me';
  const roaming = `${home}\\AppData\\Roaming`, local = `${home}\\AppData\\Local`;
  const env = { APPDATA: roaming, LOCALAPPDATA: local, OneDrive: `${home}\\OneDrive`, PATHEXT: '.EXE;.CMD;.BAT' };
  const planted = [
    win(roaming, 'bin', 'node.exe'), win(local, 'Google\\bin', 'git.exe'), win(local, 'Google\\Chrome\\User Data'),
    win('C:\\tools', 'node.bat'), win(home, 'Documents', 'python.exe'), win(home, 'OneDrive\\cmd', 'git.exe'),
    win(home, 'Downloads'), 'C:\\fake', win(roaming, 'Mozilla\\Firefox\\Profiles'), win(roaming, 'Mozilla\\bin', 'pwsh.exe'),
    win(local, 'Programs\\Python\\Python312', 'python.exe'), win(local, 'Programs\\Python\\Python312\\Scripts', 'pip.exe'),
    win('C:\\Program Files\\dotnet', 'dotnet.exe'),
  ].map((p) => p.toLowerCase());
  const files = new Set(planted);
  const exists = (p: string) => files.has(path.win32.normalize(p).toLowerCase());
  const PATH = [`${roaming}\\bin`, `${local}\\Google\\bin`, 'C:\\tools', `${home}\\OneDrive\\cmd`, `${roaming}\\Mozilla\\bin`, `${local}\\Programs\\Python\\Python312\\Scripts`, 'C:\\Program Files\\dotnet'].join(';');

  it('takes only a folder holding the tool itself, never a personal folder, its parent or a folder around a browser profile', () => {
    const read = toolchainReadPaths({ env: { ...env, PATH }, tools: ['node', 'npm', 'git', 'pip', 'python', 'dotnet', 'pwsh'], home, registered: [`${home}\\Documents`, 'C:\\fake', `${local}\\Programs\\Python\\Python312`], exists });
    expect(read).toEqual([`${local}\\Programs\\Python\\Python312`, 'C:\\Program Files\\dotnet']);
  });
});

describe('the Python installs the py launcher has registered', () => {
  it('reads the default value of each InstallPath key and nothing else', () => {
    const output = [
      'HKEY_LOCAL_MACHINE\\Software\\Python\\PythonCore\\3.15\\Help\\Main Python Documentation',
      '    (Default)    REG_SZ    C:\\Python315\\Doc\\html\\index.html',
      '',
      'HKEY_LOCAL_MACHINE\\Software\\Python\\PythonCore\\3.15\\InstallPath',
      '    (Default)    REG_SZ    C:\\Python315\\',
      '',
      'HKEY_CURRENT_USER\\Software\\Python\\Astral\\CPython3.12.13\\InstallPath',
      '    (Default)    REG_EXPAND_SZ    C:\\Users\\me\\AppData\\Roaming\\uv\\python\\cpython-3.12.13',
      '',
      'HKEY_LOCAL_MACHINE\\Software\\Python\\PythonCore\\3.15\\PythonPath',
      '    (Default)    REG_SZ    C:\\Python315\\Lib\\;C:\\Python315\\DLLs\\',
      'End of search: 4 match(es) found.',
    ].join('\r\n');
    expect(parseInstallPaths(output)).toEqual(['C:\\Python315', 'C:\\Users\\me\\AppData\\Roaming\\uv\\python\\cpython-3.12.13']);
  });
});
