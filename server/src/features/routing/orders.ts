import type { SettingOption } from '../../../../contracts/api.ts';

const LOCAL = { id: 'local', name: 'local models' };

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

// Every order of the runtimes and the local models, so the order is chosen from a list instead of typed.
export const autoOrders = (runtimes: { id: string; name: string }[]): SettingOption[] =>
  permutations([...runtimes, LOCAL]).map((order) => ({ value: order.map((r) => r.id).join(','), label: order.map((r) => r.name).join(', then ') }));
