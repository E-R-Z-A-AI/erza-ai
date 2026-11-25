// $eval would run text as source, $random and $shuffle would not repeat on a retry: they are left out on purpose.
export const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  'string', 'number', 'boolean', 'not', 'exists', 'type', 'sum', 'count', 'max', 'min', 'average', 'substring', 'substringBefore', 'substringAfter',
  'lowercase', 'uppercase', 'length', 'trim', 'pad', 'match', 'contains', 'replace', 'split', 'join', 'formatNumber', 'formatBase', 'formatInteger',
  'parseInteger', 'round', 'floor', 'ceil', 'abs', 'sqrt', 'power', 'map', 'zip', 'filter', 'single', 'reduce', 'sift', 'keys', 'lookup', 'append',
  'spread', 'merge', 'reverse', 'each', 'error', 'assert', 'sort', 'distinct', 'base64encode', 'base64decode', 'encodeUrlComponent', 'encodeUrl',
  'decodeUrlComponent', 'decodeUrl', 'toMillis', 'fromMillis', 'clone', 'now', 'millis',
]);

// Field names that reach into the object machinery; JSONata already returns nothing for them, and the compile refuses them too.
export const DENIED_FIELDS: ReadonlySet<string> = new Set(['constructor', '__proto__', 'prototype']);
