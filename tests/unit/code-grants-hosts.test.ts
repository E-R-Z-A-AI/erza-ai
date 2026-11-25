import { describe, expect, it } from 'vitest';
import { resolvePolicy } from '../../server/src/features/access/policy.ts';
import { grantRefusal } from '../../server/src/features/executor/code-grants.ts';

const grants = (egressHosts: string[]) => ({ egressHosts, readPaths: [], secrets: [] });
const denying = (...deny: string[]) => ({ ...resolvePolicy([]), egressHosts: { allow: null, deny } });

describe('egress grants against the host policy', () => {
  it('refuses a grant that smuggles a second host past the deny list', () => {
    for (const entry of ['ok.test,evil.test', 'ok.test\nevil.test', 'ok.test evil.test', 'ok.test/evil.test'])
      expect(grantRefusal(grants([entry]), denying('evil.test')), entry).toMatch(/not a host name/);
  });

  it('applies a deny to a trailing-dot spelling and to subdomains', () => {
    expect(grantRefusal(grants(['evil.test.']), denying('evil.test'))).toMatch(/denies/);
    expect(grantRefusal(grants(['api.evil.test:443']), denying('evil.test'))).toMatch(/denies/);
  });

  it('still lets a plain host and host:port through', () => {
    expect(grantRefusal(grants(['api.ok.test', 'api.ok.test:8443', 'localhost', '[::1]:80']), denying('evil.test'))).toBeNull();
  });
});

describe('the http step against the host policy', () => {
  it('applies a deny to the trailing-dot spelling of a host', async () => {
    const { egressRefusal } = await import('../../server/src/features/workflows/engine/http-step.ts');
    expect(egressRefusal('https://evil.test./x', denying('evil.test'))).toMatch(/denies/);
    expect(egressRefusal('https://api.evil.test./x', denying('evil.test'))).toMatch(/denies/);
    expect(egressRefusal('https://ok.test./x', { ...resolvePolicy([]), egressHosts: { allow: ['ok.test'], deny: [] } })).toBeNull();
  });

  it('names who never reaches a metadata address: a workflow by default, the agent browser for the browser', async () => {
    const { egressRefusal } = await import('../../server/src/features/workflows/engine/http-step.ts');
    expect(egressRefusal('http://169.254.169.254/', denying())).toMatch(/a workflow never calls it\.$/);
    expect(egressRefusal('http://0.0.0.0/', denying(), 'the agent browser never opens it')).toMatch(/this computer; the agent browser never opens it\.$/);
  });
});
