// The one "needs you" number: what the server counts beyond the page it sent, plus what is still listed here.
// The rail badge, the phone tab, the Inbox and Home's greeting all read it.
export const needsYouCount = (total: number, sent: number, listed: number): number => Math.max(0, total - sent + listed);
