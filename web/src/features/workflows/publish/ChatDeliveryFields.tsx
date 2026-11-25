import type { KnowledgeSourcesResponse } from '../../../../../contracts/workflow-agent.ts';
import type { ExportChatSummary } from '../../../../../contracts/workflows.ts';
import { settingNamesIn, withoutSettingNames } from '../../../shared/format.ts';
import { Details, INPUT, Notice, TEXTAREA } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';

export interface ChatChoices {
  documents: string[];
  evals: string;
  linkHosts: string;
  title: string;
  locale: string;
  direction: string;
  disclosure: boolean;
  confirmPublicPack: boolean;
  confirmModelEvals: boolean;
  embeddingProfileId: string;
  telegram: boolean;
  telegramLines: string;
}

export const NO_CHAT: ChatChoices = { documents: [], evals: '', linkHosts: '', title: '', locale: 'auto', direction: 'auto', disclosure: true, confirmPublicPack: false, confirmModelEvals: false, embeddingProfileId: '', telegram: false, telegramLines: '' };

export function chatBody(c: ChatChoices): Record<string, unknown> {
  let evals: unknown;
  try { evals = c.evals.trim() ? JSON.parse(c.evals) : undefined; } catch { evals = 'invalid'; }
  let telegramLines: unknown;
  try { telegramLines = c.telegram && c.telegramLines.trim() ? JSON.parse(c.telegramLines) : undefined; } catch { telegramLines = 'invalid'; }
  return {
    documents: c.documents, ...(evals !== undefined ? { evals } : {}), linkHosts: c.linkHosts.split(/[\s,]+/).filter(Boolean),
    widget: { ...(c.title ? { title: c.title } : {}), locale: c.locale, direction: c.direction, disclosure: c.disclosure },
    confirmPublicPack: c.confirmPublicPack, confirmModelEvals: c.confirmModelEvals,
    ...(c.embeddingProfileId.trim() ? { embeddingProfileId: c.embeddingProfileId.trim() } : {}),
    ...(c.telegram ? { telegram: true, ...(telegramLines !== undefined ? { telegramLines } : {}) } : {}),
  };
}

const LABEL = 'flex flex-col gap-1 text-label font-medium text-faint';
const CHECK = 'flex items-start gap-2 text-body text-ink';

export function ChatDeliveryFields({ chat, value, onChange }: { chat: ExportChatSummary; value: ChatChoices; onChange: (v: ChatChoices) => void }) {
  const sources = useResource<KnowledgeSourcesResponse>('/api/workflow-knowledge-sources').data;
  const documents = sources?.documents ?? [];
  const set = (patch: Partial<ChatChoices>) => onChange({ ...value, ...patch });
  const toggle = (id: string) => set({ documents: value.documents.includes(id) ? value.documents.filter((d) => d !== id) : [...value.documents, id] });
  return (
    <section className="space-y-3" data-chat-delivery aria-label="Chatbot delivery">
      <h3 className="text-label font-medium text-faint">Documents the chatbot may answer from</h3>
      {documents.length === 0 ? <p className="text-note text-muted">No indexed documents yet. Index a project's documents first.</p> : (
        <ul className="max-h-40 space-y-1 overflow-y-auto">
          {documents.map((d) => (
            <li key={d.id}><label className={CHECK}><input type="checkbox" checked={value.documents.includes(d.id)} onChange={() => toggle(d.id)} /> <span className="bidi">{d.path}</span></label></li>
          ))}
        </ul>
      )}
      <label className={CHECK}><input type="checkbox" checked={value.confirmPublicPack} onChange={(e) => set({ confirmPublicPack: e.target.checked })} /> <span>Anything in these documents can be read out to anyone who can reach the chat.</span></label>
      <label className={LABEL}>Eval cases (JSON list)
        <textarea className={TEXTAREA} rows={4} value={value.evals} placeholder='[{"kind":"retrieval","name":"refund window","question":"How long do I have to get a refund?","expectDocs":["refunds.md"]}]' onChange={(e) => set({ evals: e.target.value })} />
      </label>
      <p className="text-note text-muted">{chat.evalCases} of your cases plus {chat.abuseCases} shipped abuse cases.{chat.retrieval && chat.retrieval.hitRate !== null ? ` Retrieval finds the right document for ${chat.retrieval.hits} of ${chat.retrieval.cases} questions.` : ''}</p>
      <label className={LABEL}>Search by meaning too (optional): the id of an API profile the client runs with the model these documents were embedded with
        <input className={INPUT} value={value.embeddingProfileId} placeholder="Leave empty for word search only" onChange={(e) => set({ embeddingProfileId: e.target.value })} />
      </label>
      <label className={LABEL}>Link hosts the replies may keep (the client's own domains)
        <input className={INPUT} value={value.linkHosts} placeholder="example.com, help.example.com" onChange={(e) => set({ linkHosts: e.target.value })} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={LABEL}>Widget title<input className={INPUT} value={value.title} placeholder="Chat" onChange={(e) => set({ title: e.target.value })} /></label>
        <label className={LABEL}>Language
          <select className={INPUT} value={value.locale} onChange={(e) => set({ locale: e.target.value })}><option value="auto">Follow the visitor</option><option value="en">English</option><option value="ar">Arabic</option></select>
        </label>
        <label className={LABEL}>Direction
          <select className={INPUT} value={value.direction} onChange={(e) => set({ direction: e.target.value })}><option value="auto">Follow the language</option><option value="ltr">Left to right</option><option value="rtl">Right to left</option></select>
        </label>
      </div>
      <label className={CHECK}><input type="checkbox" checked={value.disclosure} onChange={(e) => set({ disclosure: e.target.checked })} /> <span>Tell visitors they are talking to an AI system before their first message.</span></label>
      <label className={CHECK}><input type="checkbox" checked={value.telegram} onChange={(e) => set({ telegram: e.target.checked })} /> <span>Also answer on the client's own Telegram bot. The client creates the bot and puts its token in the server's environment; it is never typed here. Telegram can read every bot message.</span></label>
      {value.telegram && (
        <label className={LABEL}>Telegram lines to change (optional JSON, per language)
          <textarea className={TEXTAREA} rows={3} value={value.telegramLines} placeholder='{"en":{"greeting":"Hello from Acme."},"ar":{"greeting":"أهلاً من أكمي."}}' onChange={(e) => set({ telegramLines: e.target.value })} />
        </label>
      )}
      {!chat.disclosure && <Notice tone="warn" title="The AI disclosure line is off">Visitors will not be told they are talking to an AI system. Rules in some places require it.</Notice>}
      <label className={CHECK}><input type="checkbox" checked={value.confirmModelEvals} onChange={(e) => set({ confirmModelEvals: e.target.checked })} /> <span>Run the answer and refusal cases now. They send passages of these documents to {chat.modelHosts.length ? chat.modelHosts.join(', ') : 'the model provider'}.</span></label>
      {chat.problems.length > 0 && (
        <Notice tone="warn" title="Before this can be exported">
          <ul className="list-disc ps-5">{chat.problems.map((p) => <li key={p}>{withoutSettingNames(p)}</li>)}</ul>
          {chat.problems.some((p) => settingNamesIn(p).length) && <Details className="mt-1 border-0 pt-0"><ul className="font-mono text-note break-words">{chat.problems.flatMap(settingNamesIn).map((n) => <li key={n}>{n}</li>)}</ul></Details>}
        </Notice>
      )}
    </section>
  );
}
