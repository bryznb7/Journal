import { readFileSync } from 'node:fs';

const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
if (process.env.NOWMENT_EVALS_BLOCK && JSON.stringify(input).includes(process.env.NOWMENT_EVALS_BLOCK)) {
  console.error('That path is outside this workspace.');
  process.exit(2);
}
