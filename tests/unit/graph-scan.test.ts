import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isManifest, projectFiles, readDependencies } from '../../server/src/features/graph/extract/manifests.ts';
import { tempDir } from '../support/fixture.ts';

const limits = { graphFileBytes: 262_144, graphScanDepth: 4, graphScanFolders: 500, graphScanFiles: 60 };
const put = (root: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const pkg = (name: string) => JSON.stringify({ dependencies: { [name]: '1' } });
const csproj = (sdk: string, ...refs: string[]) => `<Project Sdk="${sdk}">${refs.map((r) => `<PackageReference Include="${r}" Version="1" />`).join('')}</Project>`;
const scan = (root: string, over: Partial<typeof limits> = {}) => projectFiles(root, isManifest, { ...limits, ...over }).map((f) => f.rel);

describe('projectFiles', () => {
  const root = tempDir('graph-scan');
  put(root, 'src/Host/Host.csproj', csproj('Microsoft.NET.Sdk.Web', 'Dapper'));
  put(root, 'src/Modules/Billing/Api/Api.csproj', csproj('Microsoft.NET.Sdk'));
  put(root, 'clients/admin/package.json', pkg('react'));
  put(root, 'a/b/c/d/e/deep/package.json', pkg('too-deep'));
  put(root, 'node_modules/x/package.json', pkg('skipped'));
  put(root, 'src/bin/Debug/Old.csproj', csproj('Microsoft.NET.Sdk'));
  put(root, '.hidden/package.json', pkg('hidden'));

  it('finds manifests down to the depth, skipping dependency, build and hidden folders', () => {
    expect(scan(root)).toEqual(['clients/admin/package.json', 'src/Host/Host.csproj', 'src/Modules/Billing/Api/Api.csproj']);
    expect(scan(root, { graphScanDepth: 1 })).toEqual([]);
    expect(scan(root, { graphScanDepth: 2 })).toEqual(['clients/admin/package.json', 'src/Host/Host.csproj']);
  });

  it('reads the shallowest manifests first when the file cap bites', () => {
    expect(scan(root, { graphScanFiles: 1 })).toEqual(['clients/admin/package.json']);
    expect(scan(root, { graphScanFolders: 1 })).toEqual([]);
  });

  it('counts a .NET project by its SDK as well as its packages', () => {
    const files = projectFiles(root, isManifest, limits);
    expect(readDependencies(files).map((d) => `${d.ecosystem}:${d.name}`).sort()).toEqual(['npm:react', 'nuget:Dapper', 'nuget:Microsoft.NET.Sdk', 'nuget:Microsoft.NET.Sdk.Web']);
  });
});
