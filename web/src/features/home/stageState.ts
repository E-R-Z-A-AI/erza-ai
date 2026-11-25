export type StageState = 'idle' | 'listening' | 'thinking' | 'speaking';

export const STATE_WORD: Record<StageState, string> = { idle: 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };

// Her line beside her: what she is saying while she speaks, a passing remark while she is idle, nothing while she listens or thinks.
export function stageLine(state: StageState, said: string | null, aside: string | null): string | null {
  if (state === 'speaking') return said ?? aside;
  return state === 'idle' ? aside : null;
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('{n}', n.toLocaleString()));

export function greeting(running: number, needs: number | null): string {
  if (needs === null) return 'Hi. Reading your inbox…';
  const need = needs === 0 ? 'nothing needs you' : count(needs, '1 thing needs you', '{n} things need you');
  if (running === 0) return needs === 0 ? 'Hi. Nothing needs you.' : `Hi. Nothing is running, and ${need}.`;
  const run = count(running, '1 chat is running', '{n} chats are running');
  return needs === 0 ? `Hi. ${run}.` : `Hi. ${run}, and ${need}.`;
}
