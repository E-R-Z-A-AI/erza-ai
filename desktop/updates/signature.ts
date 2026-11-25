import { spawn } from 'node:child_process';
import type { AppSignature } from '../../contracts/desktop.ts';

// Status is PowerShell's SignatureStatus; thumbprint, subject and issuer are the signer certificate's, null when unsigned.
export interface Signature { status: string; thumbprint: string | null; subject: string | null; issuer: string | null }

// The path travels in the environment, so no file name is ever parsed as PowerShell.
const SCRIPT = "$s = Get-AuthenticodeSignature -LiteralPath $env:ERZA_SIGNED_FILE; $c = $s.SignerCertificate; [pscustomobject]@{ status = [string]$s.Status; thumbprint = $c.Thumbprint; subject = $c.Subject; issuer = $c.Issuer } | ConvertTo-Json -Compress";

export function readSignature(file: string, timeoutMs: number): Promise<Signature> {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { env: { ...process.env, ERZA_SIGNED_FILE: file }, windowsHide: true, timeout: timeoutMs });
    let out = '';
    child.stdout.on('data', (c: Buffer) => { out += c.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const s = JSON.parse(out) as Partial<Signature>;
        resolve({ status: String(s.status ?? 'UnknownError'), thumbprint: s.thumbprint ?? null, subject: s.subject ?? null, issuer: s.issuer ?? null });
      } catch { reject(new Error(`The signature of ${file} could not be read (exit ${code}).`)); }
    });
  });
}

export const UNSIGNED = 'This build of ERZA is not signed, so it does not update itself. Download the new version and install it; your data stays.';

const selfSigned = (s: Signature) => !!s.subject && s.subject === s.issuer;

export function signatureKind(s: Signature | null): AppSignature {
  if (!s?.thumbprint || s.status === 'NotSigned') return 'none';
  return s.status === 'Valid' ? 'trusted' : 'test';
}

// null when the installer may run. A certificate Windows trusts must be Valid on both sides and name the same publisher;
// a self-signed test certificate counts only as itself, so a test build updates only from the same test certificate.
export function publisherProblem(running: Signature | null, candidate: Signature): string | null {
  if (!running || signatureKind(running) === 'none') return UNSIGNED;
  if (!candidate.thumbprint || candidate.status === 'NotSigned') return 'The new installer is not signed; it was deleted and nothing was installed.';
  if (running.status === 'Valid') {
    if (candidate.status !== 'Valid') return `The new installer's signature is not valid (${candidate.status}); it was deleted and nothing was installed.`;
    return candidate.subject === running.subject ? null : `The new installer is signed by ${candidate.subject}, not by ${running.subject}; it was deleted and nothing was installed.`;
  }
  if (!selfSigned(running)) return `The signature of the running ERZA is not valid (${running.status}), so it does not update itself.`;
  if (candidate.thumbprint !== running.thumbprint) return `The new installer is signed by ${candidate.subject}, not by this build's test certificate; it was deleted and nothing was installed.`;
  // The same self-signed certificate: anything but an intact signature (a changed file reads HashMismatch) is refused.
  return candidate.status === 'UnknownError' || candidate.status === 'Valid' ? null : `The new installer's signature is broken (${candidate.status}); it was deleted and nothing was installed.`;
}
