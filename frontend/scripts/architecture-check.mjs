import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import rule from './architecture-rule.mjs';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const baselineURL = new URL('./architecture-baseline.json', import.meta.url);
const [mode, previousBaseline, ...rest] = process.argv.slice(2);
if (rest.length || (mode && mode !== '--write-baseline' && mode !== '--compare-baseline')
  || (mode === '--compare-baseline') !== Boolean(previousBaseline)) {
  throw new Error('Usage: architecture-check.mjs [--write-baseline | --compare-baseline FILE]');
}
const base = previousBaseline || process.env.ARCHITECTURE_PREVIOUS_BASELINE;
const files = 'src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}';
const eslint = new ESLint({
  cwd,
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [{
    files: [files],
    ignores: ['src/test/**', '**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { kanban: { rules: { architecture: rule } } },
    rules: { 'kanban/architecture': 'error' },
  }],
});

const results = await eslint.lintFiles([files]);
const current = {};
const diagnostics = [];
let failed = false;
for (const result of results.sort((a, b) => a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0)) {
  const file = path.relative(cwd, result.filePath).split(path.sep).join('/');
  const lines = result.source?.split(/\r?\n/);
  for (const message of result.messages) {
    const location = [file, message.line, message.column].join(':');
    if (message.ruleId !== 'kanban/architecture') {
      if (message.severity === 2) {
        console.error(location, message.message);
        failed = true;
      }
      continue;
    }
    const fragment = lines.slice(message.line - 1, message.endLine);
    fragment[fragment.length - 1] = fragment.at(-1).slice(0, message.endColumn - 1);
    fragment[0] = fragment[0].slice(message.column - 1);
    const hash = createHash('sha256').update(fragment.join('\n')).digest('hex').slice(0, 16);
    const key = message.messageId + ':' + hash;
    const counts = current[file] ??= {};
    counts[key] = (counts[key] ?? 0) + 1;
    diagnostics.push({ file, key, count: counts[key], location, message });
  }
}
for (const file of Object.keys(current)) {
  current[file] = Object.fromEntries(Object.entries(current[file]).sort());
}

function compareCounts(before, after, onIncrease) {
  for (const [file, counts] of Object.entries(after)) {
    for (const [key, count] of Object.entries(counts)) {
      if (count <= (before[file]?.[key] ?? 0)) continue;
      onIncrease(file, key);
      failed = true;
    }
  }
}

if (mode === '--write-baseline') {
  if (!failed) writeFileSync(baselineURL, JSON.stringify(current, null, 2) + '\n');
} else {
  const baseline = JSON.parse(readFileSync(baselineURL, 'utf8'));
  for (const { file, key, count, location, message } of diagnostics) {
    if (count <= (baseline[file]?.[key] ?? 0)) continue;
    console.error(location, '[' + message.messageId + ']', message.message);
    failed = true;
  }
  compareCounts(current, baseline, (file, key) => {
    console.error(file, '[' + key + ']', 'Remove unused entries with npm run lint:architecture -- --write-baseline and review the diff.');
  });
  if (base) {
    const previous = JSON.parse(readFileSync(base, 'utf8'));
    compareCounts(previous, baseline, (file, key) => {
      console.error(file, '[' + key + ']', 'The architecture baseline grew relative to the target branch.');
    });
  }
}

process.exitCode = failed ? 1 : 0;
