import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PackSkillReview } from '../../../../contracts/api.ts';
import { bytes, plural } from '../../shared/format.ts';
import { ScanChecks } from '../../shared/ScanChecks.tsx';
import { Bidi, cx } from '../../shared/ui.tsx';

function Check({ ok, label, children }: { ok: boolean; label: string; children?: ReactNode }) {
  const Icon = ok ? CheckCircle2 : AlertTriangle;
  return (
    <li className={cx('flex gap-2 rounded-box px-2 py-1.5 text-note', !ok && 'bg-warn-soft')}>
      <Icon aria-hidden className={cx('mt-0.5 size-4 shrink-0', ok ? 'text-ok' : 'text-warn')} />
      <div className="min-w-0"><span className={cx('font-medium', !ok && 'text-warn')}>{ok ? '' : 'Check: '}{label}</span>{children}</div>
    </li>
  );
}

// The fingerprints the person was shown, which registering checks against what is on disk.
export const seenOf = (skills: PackSkillReview[]) => Object.fromEntries(skills.map((s) => [`${s.repo}#${s.path}`, s.disclosure.fingerprint]));

const list = (items: string[]) => <ul className="mt-0.5 font-mono text-meta">{items.map((i) => <li key={i} className="break-all">{i}</li>)}</ul>;

export function PackReview({ skills }: { skills: PackSkillReview[] }) {
  return (
    <section className="space-y-3 surface rounded-panel p-3" aria-label="Review before adding">
      <h3 className="flex items-center gap-1.5 text-body font-semibold"><ShieldAlert className="size-4" aria-hidden /> Check what you are adding</h3>
      <p className="text-note text-muted">{plural(skills.length, 'skill')}, read from the downloaded files; nothing was run. Items marked &ldquo;Check&rdquo; deserve a look.</p>
      {skills.map((s) => {
        const d = s.disclosure;
        return (
          <article key={`${s.repo}#${s.path}`} className="space-y-1.5">
            <div>
              <Bidi className="font-medium">{s.name}</Bidi>
              <Bidi as="p" className="line-clamp-2 text-note text-muted">{s.description || 'No description.'}</Bidi>
            </div>
            <ScanChecks checks={d.checks} strong={(c) => c.path === 'SKILL.md'} />
            <ul className="space-y-1">
              <Check ok={d.scripts.length === 0} label={d.scripts.length ? `Includes ${plural(d.scripts.length, 'script')} that could run` : 'No scripts'}>
                {d.scripts.length > 0 && <ul className="mt-0.5 font-mono text-meta">{d.scripts.map((x) => <li key={x.path} className="flex justify-between gap-3"><span className="min-w-0 break-all">{x.path}</span><span className="shrink-0 text-faint">{x.interpreter}</span></li>)}</ul>}
              </Check>
              <Check ok={d.secretPaths.length === 0} label={d.secretPaths.length ? 'Mentions secret locations (keys, passwords, tokens)' : 'No mention of secret locations'}>
                {d.secretPaths.length > 0 && list(d.secretPaths)}
              </Check>
              <Check ok={d.urls.length === 0} label={d.urls.length ? `Links to ${plural(d.urls.length, 'web address')}` : 'No web links'}>
                {d.urls.length > 0 && <details><summary className="cursor-pointer text-meta text-muted">Show links</summary>{list(d.urls)}</details>}
              </Check>
              <Check ok={!s.allowedTools} label={s.allowedTools ? 'Pre-approves tools for the agent' : 'Pre-approves no tools'}>
                {s.allowedTools && <code className="block text-meta break-all">{s.allowedTools}</code>}
              </Check>
              <Check ok={!!s.license} label={s.license ? `License ${s.license}` : `License not stated in the skill (pack says ${s.declaredLicense})`} />
              <Check ok label={`Size ${bytes(d.bytes)}`} />
            </ul>
          </article>
        );
      })}
    </section>
  );
}
