import { describe, expect, it } from 'vitest';
import { isSensitive } from '../../server/src/features/artifacts/index.ts';
import { officeUnits } from '../../server/src/features/knowledge/search/office.ts';
import { claudeSessionRule } from '../../server/src/features/sessions/providers/claude.ts';
import { redactSecrets } from '../../server/src/shared/redact.ts';
import { zip } from '../support/knowledge.ts';

describe('what the review found, fixed', () => {
  it('grants a PowerShell command exactly as written, like a Bash one, never the whole shell', () => {
    expect(claudeSessionRule('PowerShell', { command: 'Get-ChildItem src' }, 100)).toEqual({ rule: { toolName: 'PowerShell', ruleContent: 'Get-ChildItem src' }, grant: { keys: ['PowerShell(Get-ChildItem src)'], covers: expect.stringContaining('this exact command') } });
    expect(claudeSessionRule('PowerShell', { command: 'Remove-Item *.log' }, 100)).toBeNull();
  });

  it('hides a token named with a leading underscore and a password inside a connection string', () => {
    const { text, redacted } = redactSecrets('//registry.npmjs.org/:_authToken=npm_abcdefghijklmnopqrstuvwxyz0123456789\npostgres://app:s3cr3t-pass@db.local/app');
    expect(redacted).toBe(2);
    expect(text).not.toContain('npm_abcdefghij');
    expect(text).not.toContain('s3cr3t-pass');
    expect(text).toContain('postgres://app:');
  });

  it('hides the credential formats session search could otherwise index and serve', () => {
    const secrets = {
      stripe: 'sk_live_51HxQaBcDeFgHiJkLmNoPqRsT', restricted: 'rk_live_51HxQaBcDeFgHiJkLmNoPqRsT', django: 'SECRET_KEY=django-insecure-9f8a7b6c5d', pg: 'PGPASSWORD=Tr0ub4dor3',
      db: 'DB_PASS=hunter2hunter', bearer: 'Authorization: Bearer abcDEF123456ghiJKL789', npm: 'npm_abcdefghijklmnopqrstuvwxyz0123456789', gitlab: 'glpat-AbCdEfGhIjKlMnOpQrSt',
      hf: 'hf_AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEfGh', mysql: 'mysql -u root -pS3cretPw app', slack: 'https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX',
    };
    const values = { stripe: 'HxQaBcDeFg', restricted: 'HxQaBcDeFg', django: 'insecure-9f8a', pg: 'Tr0ub4dor3', db: 'hunter2hunter', bearer: 'abcDEF123456', npm: 'abcdefghijklmnop', gitlab: 'AbCdEfGhIj', hf: 'AbCdEfGhIjKl', mysql: 'S3cretPw', slack: 'XXXXXXXXXXXX' };
    for (const [name, line] of Object.entries(secrets)) {
      const { text, redacted } = redactSecrets(`run ${line} now`);
      expect(redacted, name).toBeGreaterThan(0);
      expect(text, name).not.toContain(values[name as keyof typeof values]);
    }
    expect(redactSecrets('Authorization: Bearer abcDEF123456ghiJKL789').text).toContain('Authorization: Bearer ');
    expect(redactSecrets('mysql -u root -pS3cretPw app').text).toContain('mysql -u root -p');
    for (const fine of ['npm_config_cache=/tmp/npm', 'mysql -u root -p app', 'mysql -P 3306 -h db', 'PASSPORT=AB1234567', 'bypass=enabled-always', 'max_tokens=4096000', 'token_count=123456789',
      'pk_live_51HxQaBcDeFgHiJkLmNoPqRsT', 'hf_hub_download(repo_id)', 'curl -H "Authorization: Bearer $TOKEN" host', 'https://hooks.slack.com/', 'glpat-short']) expect(redactSecrets(fine), fine).toEqual({ text: fine, redacted: 0 });
  });

  it('treats package-manager and git credential files as sensitive', () => {
    for (const name of ['.npmrc', '.netrc', '_netrc', '.pypirc', '.git-credentials', 'sub/.npmrc']) expect(isSensitive(name)).toBe(true);
    expect(isSensitive('notes/npmrc-guide.md')).toBe(false);
    for (const name of ['sub\\.env', 'keys\\id_rsa', 'a\\b\\server.pem']) expect(isSensitive(name)).toBe(true);
  });

  it('stays fast on hostile input: redaction and spreadsheet parsing take one pass', () => {
    const hostile = 'a.'.repeat(200_000);
    let t = performance.now();
    redactSecrets(hostile);
    expect(performance.now() - t).toBeLessThan(500);

    const unclosed = '<sst>' + '<si><t>x</t>'.repeat(40_000);
    const sheet = '<worksheet><sheetData>' + '<row r="1"><c t="s"><v>0</v>'.repeat(40_000);
    t = performance.now();
    officeUnits('xlsx', zip([{ name: 'xl/sharedStrings.xml', data: unclosed }, { name: 'xl/worksheets/sheet1.xml', data: sheet }]), 64_000_000);
    expect(performance.now() - t).toBeLessThan(1_000);
  });
});
