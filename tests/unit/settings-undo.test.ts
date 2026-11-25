import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../web/src/shared/api.ts';

const api = vi.fn();
vi.mock('../../web/src/shared/api.ts', async (real) => ({ ...(await real<typeof import('../../web/src/shared/api.ts')>()), api: (...a: unknown[]) => api(...a) }));
const { undoSetting } = await import('../../web/src/features/settings/changes.ts');

const confirms = () => api.mock.calls.map((c) => (c[1] as { body: { confirmDangerous: boolean } }).body.confirmDangerous);

describe('Undo on a setting', () => {
  beforeEach(() => { api.mockReset(); });

  it('sends no confirm for an ordinary or tightening change', async () => {
    api.mockResolvedValue({});
    await undoSetting('ACC_MAX_RUNNING_SESSIONS', '4');
    await undoSetting('ACC_DATA_GUARD', null);
    expect(confirms()).toEqual([false, false]);
  });

  it('asks first, confirms only after the server says a confirm is needed, and passes a refusal on', async () => {
    api.mockResolvedValueOnce({ needsConfirm: 'Confirm to change it.' }).mockResolvedValueOnce({});
    await undoSetting('ACC_DATA_GUARD', '0');
    expect(confirms()).toEqual([false, true]);
    expect(api.mock.calls.every((c) => (c[1] as { body: { askFirst: boolean } }).body.askFirst === true)).toBe(true);
    api.mockReset();
    api.mockResolvedValueOnce({ needsConfirm: 'Confirm to change it.' }).mockRejectedValueOnce(new ApiError('only on this computer', 403));
    await expect(undoSetting('ACC_DATA_GUARD', '0')).rejects.toMatchObject({ status: 403 });
  });
});
