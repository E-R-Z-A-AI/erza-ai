import type { SettingView } from '../../../../contracts/api.ts';
import { useEffect, useState } from 'react';

export interface Section { id: string; label: string; sub: string; match: RegExp | null }

// match: the settings whose names belong here; the rest of them sit under Advanced inside the section.
export const SECTIONS: Section[] = [
  { id: 'general', label: 'General', sub: 'What new chats start with, how much runs at once, and how ERZA looks.', match: /^ACC_(SESSION|MAX|PROJECTS?|HOME|DASHBOARD|PLAN|TASK|INBOX|SCHEDULE|ATTENDED|UNATTENDED|LOOP|DEFAULT|TEAM|PAGE|LIST|OUTPUT|STREAM|WEEKLY)_/ },
  { id: 'agents', label: 'Agents and models', sub: 'How work is routed to agents and models, and how they find what a project knows.', match: /^ACC_(AGENT|AUTO|ROUTING|MODEL|PROVIDER|CLAUDE|CODEX|SKILL|KNOWLEDGE|MEMORY|MCP|LADDER|ASSISTANT|CONTEXT|EXECUTOR|HANDOFF|PACK|PACKS|DOCUMENTS|ARTIFACT|KIT|EVIDENCE|TRIAL|COST)_/ },
  { id: 'voice', label: 'Voice', sub: 'Dictation and reading answers aloud.', match: null },
  { id: 'security', label: 'Security and access', sub: 'What agents may do without asking, and who may reach ERZA.', match: /^ACC_(APPROVAL|REMOTE|DATA|DANGER|RISK|PROTECTED|UNTRUSTED|AUDIT|ALLOWED|ISOLATION|SCAN|PROVENANCE|RESTORE)_/ },
  { id: 'computer', label: 'This computer', sub: 'Where ERZA keeps its data, the services it starts, and updates.', match: /^ACC_(SERVICES?|BACKUP|AUTOSTART|NO|NODE|DEV|USER|DOCTOR|SHUTDOWN|CLI|GIT|HOST|PORT|TOOLCHAIN|UPDATE)(_|$)/ },
  { id: 'advanced', label: 'Advanced', sub: 'Every setting ERZA reads, by the name it has in .env.', match: null },
];

const ids = SECTIONS.map((s) => s.id);
const FIRST = SECTIONS[0].id;

// #/settings/<project>/<section>
function read(): string {
  const [, , section] = window.location.hash.replace(/^#\/?/, '').split('/');
  return ids.includes(section) ? section : FIRST;
}

export const sectionHref = (id: string): string => {
  const [view, project] = window.location.hash.replace(/^#\/?/, '').split('/');
  return `#/${view || 'settings'}/${project ?? ''}/${id}`;
};

export function useSection(): string {
  const [id, setId] = useState(read);
  useEffect(() => {
    const onHash = () => setId(read());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return id;
}

const GROUP_HOME: Record<string, string> = { 'new-chats': 'general', sessions: 'general', unattended: 'agents', knowledge: 'agents', approvals: 'security', telegram: 'security', voice: 'voice' };

export const homeOf = (s: SettingView): Section =>
  SECTIONS.find((x) => x.id === GROUP_HOME[s.plain?.group ?? '']) ?? SECTIONS.find((x) => x.match?.test(s.key)) ?? SECTIONS.at(-1)!;
