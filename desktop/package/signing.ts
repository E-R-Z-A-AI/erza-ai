import type { DesktopConfig } from '../../server/src/shared/config/desktop.ts';

type SignSettings = Pick<DesktopConfig, 'desktopSignThumbprint' | 'desktopSignCertFile' | 'desktopSignCertPassword' | 'desktopSignTimestampUrl'>;

export interface SignPlan {
  // Merged into electron-builder's win section.
  signtoolOptions: Record<string, unknown> | null;
  // Handed to electron-builder through its environment, so a password never sits on a command line.
  env: Record<string, string>;
  warnings: string[];
}

// Only ERZA's own programs carry its signature: node.exe and the packages' programs keep their publishers' signatures unmodified.
export const ownPrograms = (version: string): string[] => [String.raw`\ERZA.exe`, String.raw`\ERZA-Setup-` + `${version}.exe`, '__uninstaller.exe', '!.exe'];

export function signPlan(s: SignSettings): SignPlan {
  const warnings: string[] = [];
  const env: Record<string, string> = {};
  if (!s.desktopSignThumbprint && !s.desktopSignCertFile) {
    return { signtoolOptions: null, env, warnings: ['No code-signing certificate is set (ACC_DESKTOP_SIGN_THUMBPRINT or ACC_DESKTOP_SIGN_CERT_FILE): this build is UNSIGNED. Windows warns before it runs, its About line says it is a test build, and it cannot update itself.'] };
  }
  const options: Record<string, unknown> = { signingHashAlgorithms: ['sha256'] };
  if (s.desktopSignThumbprint) options.certificateSha1 = s.desktopSignThumbprint.replace(/\s+/g, '').toUpperCase();
  else {
    env.WIN_CSC_LINK = s.desktopSignCertFile!;
    if (s.desktopSignCertPassword) env.WIN_CSC_KEY_PASSWORD = s.desktopSignCertPassword;
  }
  if (s.desktopSignTimestampUrl) {
    options.rfc3161TimeStampServer = s.desktopSignTimestampUrl;
    options.timeStampServer = s.desktopSignTimestampUrl;
  } else {
    // electron-builder would otherwise time-stamp at a server nobody chose.
    env.ELECTRON_BUILDER_OFFLINE = 'true';
    warnings.push('No time-stamp server is set (ACC_DESKTOP_SIGN_TIMESTAMP_URL): the signatures stop counting as valid when the certificate expires.');
  }
  return { signtoolOptions: options, env, warnings };
}
