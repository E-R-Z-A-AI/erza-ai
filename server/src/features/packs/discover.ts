import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PackDiscovery } from '../../../../contracts/api.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { parseSkillHead } from '../skills/index.ts';
import { checkByteCap, checkFileCap, checkoutOnly, fetchCommit, linksIn, listFiles, resolveRef, treesOf } from './fetch.ts';
import { isCommit, isRef, plainRepo, repoProblem, subpath } from './manifests.ts';
import { quarantineReason } from './quarantine.ts';

export const NOT_STATED = 'not stated';
const LICENSE_FILE = /^(?:licen[cs]e|copying)(?:[.-][\w.-]+)?$/i;
const LICENSES: [string, RegExp[]][] = [
  ['AGPL-3.0', [/GNU AFFERO GENERAL PUBLIC LICENSE/i]],
  ['LGPL-3.0', [/GNU LESSER GENERAL PUBLIC LICENSE/i, /Version 3/i]],
  ['LGPL-2.1', [/GNU LESSER GENERAL PUBLIC LICENSE/i]],
  ['GPL-3.0', [/GNU GENERAL PUBLIC LICENSE/i, /Version 3/i]],
  ['GPL-2.0', [/GNU GENERAL PUBLIC LICENSE/i, /Version 2/i]],
  ['Apache-2.0', [/Apache License/i, /Version 2\.0/i]],
  ['MPL-2.0', [/Mozilla Public License/i, /2\.0/]],
  ['BSD-3-Clause', [/Redistribution and use in source and binary forms/i, /Neither the name/i]],
  ['BSD-2-Clause', [/Redistribution and use in source and binary forms/i]],
  ['ISC', [/Permission to use, copy, modify, and\/or distribute this software/i]],
  ['MIT', [/Permission is hereby granted, free of charge/i]],
  ['Unlicense', [/This is free and unencumbered software released into the public domain/i]],
  ['CC0-1.0', [/CC0 1\.0/i]],
  ['CC-BY-4.0', [/Attribution 4\.0 International/i]],
];

// The SPDX name of a licence text, from the common licences' own wording; a file of only an SPDX id is taken as is.
export function detectLicense(text: string, file: string): string {
  const spdx = /SPDX-License-Identifier:\s*([\w.+-]+)/.exec(text)?.[1] ?? (/^[\w.+-]{2,40}$/.test(text.trim()) ? text.trim() : null);
  return spdx ?? LICENSES.find(([, marks]) => marks.every((m) => m.test(text)))?.[0] ?? `Other (see ${file})`;
}

const UNREADABLE = /could not read Username|Authentication failed|terminal prompts disabled|Repository not found|not found|401|403|access denied|could not read Password|Could not read from remote repository/i;

export function gitProblem(e: unknown, repo: string): HttpError {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof HttpError) return e;
  if (UNREADABLE.test(message)) return new HttpError(`${repo} could not be read. It may be private, need a login, or not exist. ERZA only adds public repositories and does not handle credentials.`, 502);
  return new HttpError(message, 502);
}

// The repository at one commit, from a staging folder that is gone again when this returns; nothing in it is run.
export async function discoverRepo(config: Config, url: string, ref: string): Promise<PackDiscovery> {
  const problem = repoProblem(url);
  if (problem) throw new HttpError(problem);
  if (!isRef(ref)) throw new HttpError('That is not a branch, tag or commit name.');
  const repo = plainRepo(url);
  const staging = path.join(path.resolve(config.packStagingDir), randomUUID());
  try {
    const commit = isCommit(ref) ? ref : await resolveRef(config, repo, ref);
    if (!commit) throw new HttpError(ref ? `${repo} has no branch or tag named ${ref}.` : `${repo} has no default branch.`, 404);
    await fetchCommit(config, repo, commit, staging);
    const files = await listFiles(config, staging);
    checkFileCap(config, repo, files.length);
    const folders = files.filter((f) => f.endsWith('/SKILL.md')).map((f) => f.slice(0, -'/SKILL.md'.length)).filter(subpath).sort();
    const linked = await linksIn(config, staging, folders);
    const trees = await treesOf(config, staging, folders);
    const licenseFile = files.find((f) => !f.includes('/') && LICENSE_FILE.test(f)) ?? null;
    await checkoutOnly(config, staging, [...folders.map((d) => `/${d}/SKILL.md`), ...(licenseFile ? [`/${licenseFile}`] : [])]);
    checkByteCap(config, repo, staging);
    const license = licenseFile ? detectLicense(fs.readFileSync(path.join(staging, licenseFile), 'utf8').slice(0, config.skillHeadChars), licenseFile) : NOT_STATED;
    const skills = folders.map((folder, i) => {
      const text = fs.readFileSync(path.join(staging, folder, 'SKILL.md'), 'utf8');
      const head = parseSkillHead(text.slice(0, config.skillHeadChars));
      const link = linked.find((l) => l === folder || l.startsWith(`${folder}/`));
      const quarantined = link ? `It holds a symbolic link (${link}).` : quarantineReason(config, text);
      return { path: folder, name: head.fields.name || path.basename(folder), description: head.fields.description ?? '', license: head.fields.license || license, tree: trees[i], quarantined };
    });
    return { repo, ref: isCommit(ref) ? '' : ref, commit, license, licenseFile, skills };
  } catch (e) {
    throw gitProblem(e, repo);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
  }
}
