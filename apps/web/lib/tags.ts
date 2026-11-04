// Mirrored by the Go tag pattern; both are checked against readmodels/testdata/hashtags.json.
const TAG = /(?<=^|[^\p{L}\p{N}_\/&#])#(\p{L}[\p{L}\p{N}_-]{0,49})(?![\p{L}\p{N}_-])/gu;

export function parseTags(text: string): string[] {
  const tags = Array.from(text.matchAll(TAG), (match) => match[1].toLowerCase());
  return [...new Set(tags)];
}

export function tagQuery(query: string): { tag: string; rest: string } | null {
  const match = /^#(\p{L}[\p{L}\p{N}_-]{0,49})(?=\s|$)/u.exec(query);
  return match ? { tag: match[1].toLowerCase(), rest: query.slice(match[0].length).trim() } : null;
}
