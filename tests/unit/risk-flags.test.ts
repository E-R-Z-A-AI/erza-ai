import { describe, expect, it } from 'vitest';
import { riskFlags } from '../../server/src/features/routing/risk.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = loadConfig({ ACC_DATA_DIR: '.' });

describe('risk flags read from the request', () => {
  it('names each risky kind once, with the word that raised it', () => {
    expect(riskFlags('delete the old invoices and deploy to production', config.riskWords)).toEqual([
      { flag: 'deletion', word: 'delete' }, { flag: 'money', word: 'invoices' }, { flag: 'production', word: 'production' },
    ]);
    expect(riskFlags('احذف الملفات القديمة', config.riskWords)).toEqual([{ flag: 'deletion', word: 'احذف' }]);
  });
  it('leaves ordinary work unflagged', () => {
    expect(riskFlags('explain how the session manager starts a turn', config.riskWords)).toEqual([]);
  });
  it('waits two minutes by default, and 0 turns the wait off', () => {
    expect(config.autoConfirmWaitMs).toBe(120_000);
    expect(loadConfig({ ACC_DATA_DIR: '.', ACC_AUTO_CONFIRM_WAIT_MS: '0' }).autoConfirmWaitMs).toBe(0);
  });
});
