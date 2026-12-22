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

export const baselineRoute = (route: string): string => (route === "/thoughts/999999999" ? "/thoughts/missing" : route);

export function routePattern(path: string): string {
  return path
    .split(/[?#]/)[0]
    .split("/")
    .map((part) => {
      if (part.includes("${")) return ":param";
      if (/^\d{4}-\d{2}-\d{2}$/.test(part)) return ":date";
      if (/^\d+$/.test(part)) return ":id";
      return part;
    })
    .join("/");
}
