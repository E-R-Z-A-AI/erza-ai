import { Button, Details, Dialog } from '../../shared/ui.tsx';

export type NoVaultAnswer = 'plain' | 'refuse' | null;

// Asked in place when a secret header cannot be encrypted on this computer; the answer is saved as ACC_MCP_SECRETS_NO_VAULT.
export function NoVaultChoice({ open, busy, onAnswer }: { open: boolean; busy: boolean; onAnswer: (answer: NoVaultAnswer) => void }) {
  return (
    <Dialog open={open} title="This computer cannot encrypt the secret" onClose={() => onAnswer(null)}
      actions={(
        <>
          <Button onClick={() => onAnswer(null)} disabled={busy}>Cancel</Button>
          <Button onClick={() => onAnswer('refuse')} disabled={busy}>Never store secrets</Button>
          <Button tone="primary" busy={busy} onClick={() => onAnswer('plain')}>Keep it in a file only I can read</Button>
        </>
      )}>
      <p className="text-ink">Nothing was saved. This computer has no built-in encryption vault and no vault passphrase set, so the header value cannot be encrypted.</p>
      <p>Keep it in a file only your account can read: the connection is then marked Not encrypted. Or never store secrets on this computer. Either choice is saved in Settings, where you can change it.</p>
      <Details className="border-0 pt-0">
        <p className="text-meta text-muted">To encrypt secrets instead, set a passphrase in your <code>.env</code> file and restart ERZA.<code className="block">Setting: ACC_VAULT_PASSPHRASE</code></p>
      </Details>
    </Dialog>
  );
}
