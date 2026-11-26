import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/src/shared/config.ts';
import { healthUrlFromArgs } from '../../server/src/shared/config/services.ts';

const previousRelease = {
  ACC_SERVICES: 'whisper',
  ACC_SERVICE_WHISPER_CMD: 'C:\tools\whisper-server.exe',
  ACC_SERVICE_WHISPER_ARGS: '-m "C:\tools\ggml-base.bin" --host 127.0.0.1 --port 8178 --convert',
  ACC_SERVICE_WHISPER_CWD: 'C:\tools',
};

describe('an .env written for an earlier release', () => {
  it('loads, and derives the health address from the service arguments', () => {
    const c = loadConfig(previousRelease);
    expect(c.skippedServices).toEqual([]);
    expect(c.services.map((s) => [s.name, s.healthUrl])).toEqual([['whisper', 'http://127.0.0.1:8178/']]);
  });

  it('keeps an explicit health address over the derived one', () => {
    expect(loadConfig({ ...previousRelease, ACC_SERVICE_WHISPER_HEALTH_URL: 'http://127.0.0.1:9000' }).services[0].healthUrl).toBe('http://127.0.0.1:9000');
  });

  it('skips a service with no derivable address, naming the reason, and starts the rest', () => {
    const c = loadConfig({ ...previousRelease, ACC_SERVICE_WHISPER_ARGS: '-m "C:\tools\ggml-base.bin"' });
    expect(c.services).toEqual([]);
    expect(c.skippedServices).toEqual([{ name: 'whisper', reason: expect.stringContaining('ACC_SERVICE_WHISPER_HEALTH_URL is not set') }]);
    expect(c.port).toBe(4517);
  });

  it('skips a service whose health address is set but not http', () => {
    const c = loadConfig({ ...previousRelease, ACC_SERVICE_WHISPER_HEALTH_URL: 'localhost:8178' });
    expect(c.skippedServices[0].reason).toMatch(/must be the http address/);
  });

  it('derives only from a port, and reads --host=value and 0.0.0.0', () => {
    expect(healthUrlFromArgs(['--host=0.0.0.0', '--port=80'])).toBe('http://127.0.0.1:80/');
    expect(healthUrlFromArgs(['--host', '10.0.0.5'])).toBeNull();
    expect(healthUrlFromArgs(['--port', 'abc'])).toBeNull();
  });
});

describe('an optional setting that cannot be read', () => {
  it('still stops the start for an unreadable optional setting, so a guard is never loosened quietly', () => {
    expect(() => loadConfig({ ACC_BROWSER_VIEWPORT: 'wide' })).toThrow(/ACC_BROWSER_VIEWPORT/);
  });

  it('still stops the start for a core setting', () => {
    expect(() => loadConfig({ ACC_PORT: 'many' })).toThrow(/ACC_PORT/);
  });
});
