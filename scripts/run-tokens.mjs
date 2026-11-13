// Measures one Workflow run's real spend from its agent transcripts, in price-weighted tokens (input-token equivalents).
// Usage: node scripts/run-tokens.mjs <transcript dir>   (the "Transcript dir" a Workflow result names)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// API list-price ratios to an uncached input token.
export const WEIGHTS = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 };

export function measure(dir) {
  const files = readdirSync(dir).filter((f) => /^agent-.*\.jsonl$/.test(f));
  if (!files.length) throw new Error(`no agent-*.jsonl in ${dir}`);
  const raw = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
  for (const file of files) {
    const seen = new Set(); // a streamed reply repeats its message id on several lines
    for (const line of readFileSync(join(dir, file), 'utf8').split('\n')) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const message = entry && entry.message;
      if (!message || !message.usage) continue;
      if (message.id) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
      }
      raw.input += message.usage.input_tokens || 0;
      raw.cacheWrite += message.usage.cache_creation_input_tokens || 0;
      raw.cacheRead += message.usage.cache_read_input_tokens || 0;
      raw.output += message.usage.output_tokens || 0;
    }
  }
  const weighted = Math.round(Object.keys(WEIGHTS).reduce((sum, k) => sum + raw[k] * WEIGHTS[k], 0));
  return { agents: files.length, raw, weighted };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(measure(process.argv[2] || '.')));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
