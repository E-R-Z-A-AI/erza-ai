export interface Dep { ecosystem: string; name: string }

export const GENERAL_FAMILY = 'Docs / general';
export const UNKNOWN_FAMILY = 'No framework found';
export const MISSING_FAMILY = 'Folder not found';

// Frameworks worth a badge, most telling first; the family is the first rule any dependency of the project satisfies.
const BADGES: [RegExp, string][] = [
  [/^next$/, 'Next.js'], [/^@angular\/core$/, 'Angular'], [/^nuxt$/, 'Nuxt'], [/^vue$/, 'Vue'], [/^react$/, 'React'],
  [/^microsoft\.net\.sdk\.blazor/i, 'Blazor'], [/^(microsoft\.aspnetcore|microsoft\.net\.sdk\.web)/i, 'ASP.NET'], [/^microsoft\.entityframeworkcore/i, 'EF Core'], [/^dapper$/i, 'Dapper'], [/^mediatr$/i, 'MediatR'],
  [/^django$/, 'Django'], [/^fastapi$/, 'FastAPI'], [/^flask$/, 'Flask'],
  [/^@nestjs\/core$/, 'NestJS'], [/^hono$/, 'Hono'], [/^express$/, 'Express'], [/^fastify$/, 'Fastify'],
  [/^tailwindcss$/, 'Tailwind'], [/^vite$/, 'Vite'], [/^@playwright\/test$/, 'Playwright'], [/^typescript$/, 'TypeScript'],
];

const FAMILIES: [string, (d: Dep) => boolean][] = [
  ['Angular', (d) => d.name === '@angular/core'],
  ['React / Next.js', (d) => d.ecosystem === 'npm' && (d.name === 'next' || d.name === 'react')],
  ['Vue / Nuxt', (d) => d.ecosystem === 'npm' && (d.name === 'vue' || d.name === 'nuxt')],
  ['.NET', (d) => d.ecosystem === 'nuget'],
  ['Python', (d) => d.ecosystem === 'pypi'],
  ['Node / TypeScript', (d) => d.ecosystem === 'npm'],
];

export const familyOf = (deps: Dep[], general: boolean): string => FAMILIES.find(([, test]) => deps.some((d) => test(d)))?.[0] ?? (general ? GENERAL_FAMILY : UNKNOWN_FAMILY);

export function badgesOf(deps: Dep[], family: string, limit: number): string[] {
  const names = new Set(deps.map((d) => d.name.toLowerCase()));
  const found = BADGES.filter(([re]) => [...names].some((n) => re.test(n))).map(([, label]) => label);
  const base = family === '.NET' || family === 'Python' ? [family] : [];
  return [...new Set([...found, ...base])].slice(0, limit);
}

export const depOf = (id: string): Dep => {
  const [, ecosystem = '', ...rest] = id.split(':');
  return { ecosystem, name: rest.join(':') };
};
