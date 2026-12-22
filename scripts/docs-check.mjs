const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const PATH_CHARS = /^[\w.@[\]()-]+(\/[\w.@[\]()-]*)+$/;
const NOT_PATHS = [
  /^@/,
  /^next\//,
  /^(application|audio|image|multipart|text|video)\//,
  /^linux\//,
  /^[\w-]+(\.[\w-]+)*\.(co|com|io)\//,
  /^(origin|bryznb7)\//,
  /vX\.Y\.Z|YYYY/,
];

export function proseLines(text) {
  let fence = '';
  return text.split(/\r?\n/).map((line) => {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      return '';
    }
    if (!mark) return line;
    fence = mark[1];
    return '';
  });
}

export function markdownLinks(text) {
  const prose = proseLines(text).map((line) => line.replace(/(`+).*?\1/g, '')).join('\n');
  return [...prose.matchAll(/\]\(\s*<?([^)\s>]+)/g)].map((m) => m[1]).filter((target) => !SCHEME.test(target));
}

export function namedPaths(text) {
  return proseLines(text)
    .flatMap((line) => [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/:\d+$/, '')))
    .filter((token) => !token.startsWith('/') && PATH_CHARS.test(token) && !NOT_PATHS.some((pattern) => pattern.test(token)));
}

export function headingAnchors(text) {
  const seen = new Map();
  return proseLines(text).flatMap((line) => {
    const heading = line.match(/^ {0,3}#{1,6}\s+(.*?)(\s+#+)?\s*$/);
    if (!heading) return [];
    const slug = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N} -]/gu, '')
      .replace(/ /g, '-');
    const repeat = seen.get(slug) ?? 0;
    seen.set(slug, repeat + 1);
    return [repeat ? `${slug}-${repeat}` : slug];
  });
}
