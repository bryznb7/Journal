const fixedRoutes: Record<string, string> = {
  "#/dashboard": "/dashboard",
  "#/journal": "/journal",
  "#/memories": "/memories",
  "#/thoughts": "/thoughts",
  "#/thoughts/new": "/thoughts/new",
  "#/wishlist": "/wishlist",
  "#/settings": "/settings",
  "#/account": "/settings"
};

export function mapLegacyHash(hash: string): string | null {
  if (Object.hasOwn(fixedRoutes, hash)) return fixedRoutes[hash];

  const journal = /^#\/journal\/(\d{4}-\d{2}-\d{2})$/.exec(hash);
  if (journal) return `/journal/${journal[1]}`;

  const thought = /^#\/thoughts\/(\d+)$/.exec(hash);
  if (thought) return `/thoughts/${thought[1]}`;

  if (hash.startsWith("#/wishlist?")) {
    const params = new URLSearchParams(hash.slice("#/wishlist?".length));
    if (params.get("new") === "1") return "/wishlist?new=1";
    const item = params.get("item");
    return item && /^\d+$/.test(item) ? `/wishlist?item=${item}` : "/wishlist";
  }

  return null;
}
