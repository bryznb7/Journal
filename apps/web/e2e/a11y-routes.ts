export const PUBLIC_ROUTES: string[] = [
  "/",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/privacy",
  "/terms",
  "/help",
  "/delete-account",
  "/no-such-page"
];

export const SIGNED_IN_ROUTES: string[] = [
  "/dashboard",
  "/journal",
  "/journal/2026-09-02",
  "/thoughts",
  "/thoughts/new",
  "/thoughts/:id",
  "/thoughts/999999999",
  "/wishlist",
  "/memories",
  "/week",
  "/year/2026",
  "/year/abc",
  "/life",
  "/print?from=2026-09-01&to=2026-09-30",
  "/account",
  "/settings",
  "/settings#profile",
  "/settings#appearance",
  "/settings#reminder",
  "/settings#life",
  "/settings#backup",
  "/settings#import",
  "/settings#markdown",
  "/settings#print",
  "/settings#security",
  "/settings#devices"
];

export const SCHEMES = ["light", "dark"] as const;

export const SURFACES = [
  { name: "account menu", route: "/dashboard" },
  { name: "search results", route: "/dashboard" },
  { name: "search without a match", route: "/dashboard" },
  { name: "journal formatting", route: "/journal/2026-09-02" },
  { name: "date chooser", route: "/journal/2026-09-02", only: "desktop" },
  { name: "month", route: "/journal/2026-09-02", only: "mobile" },
  { name: "this day", route: "/journal/2026-09-02", only: "mobile" },
  { name: "journal read view", route: "/journal/2026-09-02" },
  { name: "journal place form", route: "/journal/2026-09-02" },
  { name: "version history", route: "/journal/2026-09-05" },
  { name: "earlier versions", route: "/journal/2026-09-05", only: "desktop" },
  { name: "delete history confirmation", route: "/journal/2026-09-05" },
  { name: "thought filters", route: "/thoughts" },
  { name: "thought types", route: "/thoughts" },
  { name: "delete type confirmation", route: "/thoughts" },
  { name: "thought type menu", route: "/thoughts/:id" },
  { name: "thought menu", route: "/thoughts/:id" },
  { name: "thought formatting", route: "/thoughts/:id" },
  { name: "thought media menu", route: "/thoughts/:id" },
  { name: "thought place form", route: "/thoughts/:id" },
  { name: "new goal", route: "/wishlist" },
  { name: "goal actions", route: "/wishlist" },
  { name: "edit goal", route: "/wishlist" },
  { name: "delete goal confirmation", route: "/wishlist" },
  { name: "weeks by year", route: "/life" },
  { name: "restore confirmation", route: "/settings#backup" },
  { name: "change email", route: "/settings#profile" },
  { name: "delete account", route: "/settings#profile" },
  { name: "change password", route: "/settings#security" },
  { name: "new recovery key", route: "/settings#security" },
  { name: "turn on two-factor", route: "/settings#security" },
  { name: "add a passkey", route: "/settings#security" }
] as const satisfies readonly { name: string; route: string; only?: "desktop" | "mobile" }[];

export type Scheme = (typeof SCHEMES)[number];
export type SurfaceName = (typeof SURFACES)[number]["name"];

export const surfacesFor = (project: string) => SURFACES.filter((surface) => !("only" in surface) || surface.only === project);

export const baselineRoute = (route: string): string => (route === "/thoughts/999999999" ? "/thoughts/missing" : route);

export const baselineKey = (project: string, scheme: Scheme, route: string, surface?: SurfaceName): string =>
  `${project} ${scheme === "dark" ? "dark " : ""}${baselineRoute(route)}${surface ? ` + ${surface}` : ""}`;

export function routePattern(path: string): string {
  return path
    .replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, ":param")
    .split(/[?#]/)[0]
    .split("/")
    .map((part) => {
      if (part.includes(":param")) return ":param";
      if (/^\d{4}-\d{2}-\d{2}$/.test(part)) return ":date";
      if (/^\d+$/.test(part)) return ":id";
      return part;
    })
    .join("/");
}
