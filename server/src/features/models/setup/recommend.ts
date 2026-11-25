import type { ModelCategory, ProviderProtocol, SetupAnswers, SetupChoice, SetupCurrent, SetupDownload, SetupItem, SetupMachine } from '../../../../../contracts/api.ts';
import { familyOf, fits, multilingual, type ModelFamily } from '../families.ts';
import { MODEL_CATEGORIES } from '../../../../../contracts/api.ts';

export interface SetupModel { id: string; bytes: number | null; chat: boolean }
// One place models can come from: a provider ERZA holds, or a server on this computer it has not added yet (id null).
export interface SetupHost {
  id: string | null; label: string; protocol: ProviderProtocol; baseUrl: string; local: boolean; host: string | null;
  running: boolean; models: SetupModel[];
}
export interface SetupInput {
  machine: SetupMachine; answers: SetupAnswers; hosts: SetupHost[];
  current: Record<ModelCategory, SetupCurrent | null>; families: ModelFamily[]; ramShare: number;
  serves: (category: ModelCategory, protocol: ProviderProtocol) => boolean;
}

const GB = 1e9;
const CLOUD_BONUS = 1000;
const UNKNOWN_CHAT = 5;

interface Candidate { host: SetupHost; model: string; family: ModelFamily | null; gb: number | null; score: number }

// What a local model may take: a share of memory, or the graphics card's own memory when it has more.
export const budgetGb = (m: SetupMachine, share: number): number => Math.max(m.ramGb * share, m.gpu?.vramGb ?? 0);

function candidatesFor(category: ModelCategory, input: SetupInput): Candidate[] {
  const { answers, machine, families, ramShare } = input;
  const budget = budgetGb(machine, ramShare);
  const out: Candidate[] = [];
  for (const host of input.hosts) {
    if (!host.running || !input.serves(category, host.protocol)) continue;
    if (answers.where === 'local' && !host.local) continue;
    if (host.protocol === 'whisper-cpp' || host.protocol === 'systemone') {
      const models = host.models.length ? host.models.map((m) => m.id) : [''];
      for (const model of models) out.push({ host, model, family: familyOf(families, model), gb: null, score: host.protocol === 'systemone' ? (familyOf(families, model)?.rank.decisions ?? 50) : 80 });
      continue;
    }
    for (const m of host.models) {
      const family = familyOf(families, m.id);
      const gb = m.bytes === null ? null : m.bytes / GB;
      if (category === 'chat' && !m.chat) continue;
      if (family && !fits(family, category)) continue;
      if (category === 'embeddings' && (!family || !family.dimensions || !('embeddings' in family.rank))) continue;
      if (category === 'ocr' && !family?.rank.ocr) continue;
      if (category === 'transcription' && !family?.rank.transcription) continue;
      if (category === 'decisions') continue;
      if (host.local && gb !== null && gb > budget) continue;
      if (answers.arabic && family && !multilingual(family)) continue;
      const base = family?.rank[category] ?? (category === 'chat' ? UNKNOWN_CHAT : 0);
      const penalty = answers.arabic && !family ? 40 : 0;
      out.push({ host, model: m.id, family, gb, score: base - penalty + (!host.local && answers.where === 'cloud' && (category === 'chat' || category === 'ocr') ? CLOUD_BONUS : 0) });
    }
  }
  return out;
}

// Equal scores: the smaller model, then the newer name (versions sort upward).
const better = (a: Candidate, b: Candidate) => (a.score !== b.score ? a.score > b.score : (a.gb ?? 99) !== (b.gb ?? 99) ? (a.gb ?? 99) < (b.gb ?? 99) : a.model > b.model);

function choiceOf(c: Candidate, category: ModelCategory): SetupChoice {
  const { host } = c;
  return { provider: { id: host.id, label: host.label, protocol: host.protocol, baseUrl: host.baseUrl }, model: c.model, dimensions: category === 'embeddings' ? c.family?.dimensions ?? null : null, local: host.local, host: host.host };
}

function describe(c: Candidate, category: ModelCategory): string {
  const where = c.host.local ? 'on this computer' : `online at ${c.host.host}`;
  if (category === 'transcription') return c.model ? `${c.model} turns recordings into text ${where}.` : `Turns recordings into text ${where}; the server is running.`;
  if (category === 'decisions') return `${c.host.label} is set up for typed decisions.`;
  const size = c.gb !== null ? `, ${c.gb.toFixed(1)} GB` : '';
  return `${c.family?.note ? `${cap(c.family.note)}` : 'Fits this job'}${size}; ${c.host.local ? 'already installed' : 'your key works'}, ${where}.`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function download(category: ModelCategory, input: SetupInput): SetupDownload | null {
  const ollama = input.hosts.find((h) => h.protocol === 'ollama' && h.local && h.running && h.id);
  if (!ollama?.id || (category !== 'embeddings' && category !== 'chat' && category !== 'ocr')) return null;
  const budget = budgetGb(input.machine, input.ramShare);
  const options = input.families
    .filter((f) => category in f.rank && f.pull.length && (!input.answers.arabic || multilingual(f)))
    .sort((a, b) => (b.rank[category] ?? 0) - (a.rank[category] ?? 0));
  for (const f of options) {
    const fitting = f.pull.filter((p) => p.minRamGb <= input.machine.ramGb && p.sizeGb <= budget).at(-1);
    if (fitting) return { providerId: ollama.id, name: fitting.name, sizeGb: fitting.sizeGb };
  }
  return null;
}

function missing(category: ModelCategory, input: SetupInput): string {
  if (category === 'decisions') return 'Optional. Nothing in ERZA asks for typed decisions yet; set it up if you have a TypeSafe key or run Laya here.';
  if (category === 'transcription') return input.answers.where === 'cloud' ? 'No whisper.cpp server is running here and no online provider lists a transcription model.' : 'No whisper.cpp server is running here. Start one to turn recordings into text on this computer.';
  const ollama = input.hosts.some((h) => h.protocol === 'ollama' && h.local && h.running);
  return ollama ? 'Nothing installed here fits this job.' : 'Ollama is not running here, so no model on this computer can be used. Start or install it.';
}

export function recommend(input: SetupInput): SetupItem[] {
  return MODEL_CATEGORIES.map((category): SetupItem => {
    const current = input.current[category];
    const all = candidatesFor(category, input);
    const stays = current?.ready ? all.find((c) => c.host.id === current.providerId && c.model === current.model) : undefined;
    // A working setup stays unless the answers rule it out: changing search rebuilds it, and nothing else gains from churn.
    const best = stays ?? all.reduce<Candidate | null>((top, c) => (!top || better(c, top) ? c : top), null);
    if (best) {
      return { category, current, keep: best === stays, choice: choiceOf(best, category), download: null, note: describe(best, category) };
    }
    const fetch = download(category, input);
    if (fetch) return { category, current, keep: false, choice: null, download: fetch, note: `Not installed: ${fetch.name} (${fetch.sizeGb} GB) would fit this computer.` };
    return { category, current, keep: false, choice: null, download: null, note: missing(category, input) };
  });
}
