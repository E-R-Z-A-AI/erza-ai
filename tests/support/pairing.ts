import type { ChildProcess } from 'node:child_process';

const startup = new Map<string, () => string>();
const signedIn = new Map<string, Promise<{ name: string; value: string }>>();

export function trackStartup(origin: string, read: () => string): void { startup.set(origin, read); }

export function trackOutput(child: ChildProcess, origin: string): void {
  let out = '';
  child.stdout?.on('data', (d) => { out += d; });
  trackStartup(origin, () => out);
}

// A server prints one pairing link at start and nothing else mints a code for a token file; this is how the page's own sign-in is reached.
export function pairedCookie(origin: string): Promise<{ name: string; value: string }> {
  let cookie = signedIn.get(origin);
  if (!cookie) {
    cookie = (async () => {
      const links = [...(startup.get(origin)?.() ?? '').matchAll(/\/pair\?code=([\w-]+)/g)];
      const code = links.at(-1)?.[1];
      if (!code) throw new Error(`${origin} printed no pairing link`);
      const response = await fetch(`${origin}/pair?code=${code}`, { redirect: 'manual' });
      const [name, value] = /^([^=]+)=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.slice(1) ?? [];
      if (!name || !value) throw new Error(`${origin} did not pair (${response.status})`);
      return { name, value };
    })();
    signedIn.set(origin, cookie);
    cookie.catch(() => signedIn.delete(origin));
  }
  return cookie;
}
