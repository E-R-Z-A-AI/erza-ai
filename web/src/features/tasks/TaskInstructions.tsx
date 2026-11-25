import { useState } from 'react';
import { KIT_EDITABLE_STATES } from '../../../../contracts/board.ts';
import { Bidi, Button } from '../../shared/ui.tsx';
import { flowLines } from '../../shared/words.ts';
import { FIELD, Labeled } from './fields.tsx';
import type { PlainTask } from './plain.ts';
import { useTaskWrite } from './useTaskWrite.ts';
import { WriteResult } from './WriteResult.tsx';

export function TaskInstructions({ projectId, task, onSaved }: { projectId: string; task: PlainTask; onSaved: () => void }) {
  const [text, setText] = useState(task.instructions);
  const w = useTaskWrite(projectId, task.ref, onSaved);
  if (!KIT_EDITABLE_STATES.includes(task.state)) {
    return task.instructions ? <div><h3 className="mb-1 text-meta font-semibold text-muted">Instructions for the agent</h3><Bidi as="div" className="text-body whitespace-pre-wrap">{flowLines(task.instructions)}</Bidi></div> : null;
  }
  return (
    <form aria-label="Agent instructions" className="space-y-2" onSubmit={(e) => { e.preventDefault(); void w.save('/instructions', 'PUT', { instructions: text }); }}>
      <Labeled label="Instructions for the agent"><textarea aria-label="Instructions for the agent" className={FIELD} rows={3} value={text} placeholder="Anything this agent should do or avoid, in your own words." onChange={(e) => setText(e.target.value)} /></Labeled>
      <p className="text-meta text-faint">Saved in the task's PROMPT.md; a chat started from this task carries it.</p>
      <WriteResult w={w} what="Instructions" />
      <Button type="submit" busy={w.busy}>Save instructions</Button>
    </form>
  );
}
