import path from 'node:path';
import { recommendSkills, routerTuning, SkillIndex, SkillLibrary } from '../../server/src/features/skills/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from './app.ts';
import { removeTree, tempDir } from './fixture.ts';
import { writeSkill } from './library.ts';

const WORDS = 'report slides sheet design deploy test debug audit marketing seo brand email video image data query schema api cache queue build review plan roadmap persona launch release pricing invoice contract policy research summary translate render export import migrate monitor alert secure token session browser mobile android ios react vue angular docker kube terraform lambda billing checkout cart search index ranking'.split(' ');

export function measure(count: number, tasks = 100): Record<string, number> {
  const data = tempDir('scale');
  const root = path.join(data, 'skills');
  try {
    for (let i = 0; i < count; i++) {
      const pick = (n: number) => Array.from({ length: n }, (_, k) => WORDS[(i * 7 + k * 13 + (i >> 3)) % WORDS.length]).join(' ');
      writeSkill(root, `skill-${i}`, { name: `skill-${i}-${WORDS[i % WORDS.length]}`, description: `"Use when you need to ${pick(18)} for ${pick(6)}."` }, 'x\n');
    }
    const library = new SkillLibrary(loadConfig({ ...isolatedEnv(data), ACC_SKILL_ROOTS: root }), () => []);
    let t = performance.now();
    const skills = library.all();
    const tuning = routerTuning(library.config);
    const scanMs = performance.now() - t;
    t = performance.now();
    new SkillIndex(skills);
    const indexMs = performance.now() - t;
    recommendSkills(skills, { prompt: 'warm up', tuning });
    const times: number[] = [];
    for (let i = 0; i < tasks; i++) {
      t = performance.now();
      recommendSkills(skills, { prompt: `${WORDS[i % WORDS.length]} the ${WORDS[(i * 3) % WORDS.length]} and ${WORDS[(i * 5) % WORDS.length]} please`, stage: 'build', tuning });
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const mem = process.memoryUsage();
    const r = (n: number) => Math.round(n * 100) / 100;
    return { skills: skills.length, scanMs: r(scanMs), indexMs: r(indexMs), p50Ms: r(times[Math.floor(tasks * 0.5)]), p95Ms: r(times[Math.floor(tasks * 0.95)]), heapMB: r(mem.heapUsed / 1048576), rssMB: r(mem.rss / 1048576) };
  } finally { removeTree(data); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) console.log(JSON.stringify(measure(Number(process.argv[2] ?? 10_000))));
