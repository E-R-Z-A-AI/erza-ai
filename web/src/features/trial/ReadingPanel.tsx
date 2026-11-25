import { CircleDashed, Equal, ListChecks, EqualNot } from 'lucide-react';
import { TRIAL_READINGS, type TrialReadings, type TrialSection } from '../../../../contracts/api.ts';
import { Notice, StateCell, StateText } from '../../shared/ui.tsx';
import { MARK, READING_LOOK } from './look.ts';
import { ReadingLine } from './ReadingLine.tsx';
import { SectionCard } from './SectionCard.tsx';
import { SessionLine } from './SessionLine.tsx';

const MARK_OF = { useful: 'useful', mixed: 'partly', wasted: 'wasted' } as const;

// ERZA's reading in counts, checked against the person's marks; unchecked until they have marked enough.
export function ReadingPanel({ section, readings, onGo }: { section: TrialSection; readings: TrialReadings; onGo: (view: string, projectId?: string | null) => void }) {
  const { agreement: a, checked } = readings;
  const badge = !a.enough
    ? <StateCell size="sm" look={{ label: 'Unchecked', tone: 'neutral', icon: CircleDashed, hint: `Needs ${a.minMarks} of your marks to be checked` }} />
    : a.poor
      ? <StateCell size="sm" look={{ label: 'Agrees poorly with your marks', tone: 'warn', icon: EqualNot }} />
      : <StateCell size="sm" look={{ label: 'Checked against your marks', tone: 'neutral', icon: ListChecks }} />;
  return (
    <SectionCard s={section} badge={badge}>
      <div className="space-y-4 border-t border-rule px-4 py-3">
        <p className="max-w-[80ch] text-meta text-muted">
          Built only from what this computer recorded about each finished chat, with no model asked; your own mark always wins over it.
          {' '}{a.enough ? 'Below, it is checked against the chats you marked.' : `It has not been checked: that takes ${a.minMarks} of your marks on chats it read.`}
        </p>

        <div>
          <h3 className="text-label font-semibold text-faint">Against your marks</h3>
          {!a.enough
            ? <p className="mt-1 text-body text-ink">Too few of your marks to check this against: {a.marked} of the {a.minMarks} needed.</p>
            : (
              <>
                <p className="mt-1 text-body text-ink">ERZA’s reading agreed with your mark on <span className="font-semibold tabular-nums">{a.agreed} of {a.marked}</span> chats.</p>
                <ul className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-meta text-muted">
                  {TRIAL_READINGS.map((r) => (
                    <li key={r} className="inline-flex items-center gap-1.5">
                      <StateText look={READING_LOOK[r]} />
                      <span className="tabular-nums">{a.byReading[r].marked ? `agreed on ${a.byReading[r].agreed} of ${a.byReading[r].marked}` : 'none marked'}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          {a.poor && (
            <div className="mt-3">
              <Notice tone="warn" title="It agrees poorly with your marks">
                Your mark said otherwise on {a.marked - a.agreed} of {a.marked} chats. Read ERZA’s reading as a guess, not a measure, and keep marking by hand.
              </Notice>
            </div>
          )}
        </div>

        <div>
          <h3 className="text-label font-semibold text-faint">Your marks beside ERZA’s reading</h3>
          {checked.length === 0
            ? <p className="mt-1 text-meta text-muted">No chat you marked in this period has a reading yet.</p>
            : (
              <ul className="mt-1 divide-y divide-rule">
                {checked.map((r) => {
                  const same = r.reading && r.mark && MARK_OF[r.reading.reading] === r.mark.mark;
                  return (
                    <li key={r.sessionId} className="space-y-1 py-2.5">
                      <SessionLine r={r} onGo={onGo} />
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
                        <StateText look={same ? { label: 'Agreed', tone: 'neutral', icon: Equal } : { label: 'Disagreed', tone: 'neutral', icon: EqualNot }} />
                        <span className="text-muted">Your mark: <StateText look={MARK[r.mark!.mark]} /></span>
                      </p>
                      <ReadingLine reading={r.reading} />
                    </li>
                  );
                })}
              </ul>
            )}
        </div>
      </div>
    </SectionCard>
  );
}
