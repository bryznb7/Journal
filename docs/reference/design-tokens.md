# Design tokens

Use this page to look up the Day Leaf colours, type and shared primitives, and the themes that use them.
How each screen looks is recorded in [`apps/web/DESIGN.md`](../../apps/web/DESIGN.md).

## Colours

- `apps/web/app/globals.css` holds the Day Leaf design (spec `docs/superpowers/specs/2026-12-02-day-leaf-redesign-design.md`, ADR 0061): the tokens for light and dark, the resets, the focus ring and the shared primitives; screen styles live in CSS modules beside their components.
- The page is a cool neutral `--ground` (`#f3f4f6`, dark `#121417`) with no grid; `--ground-2` paints flat panels and the sidebar, content sits on `--leaf` (white, dark `#1c1f24`) with `--hairline` borders and one soft shadow (`--shadow-near` and `--shadow-far`), `--rule` draws ruled lines, `--line` outlines buttons, and `--control` (`#7d8490`, dark `#737b88`) outlines fields at 3:1.
- `--ink` and `--on-ink` are the text and the ink fill of the one primary action per view, `--ink-2` is secondary text, `--muted` is quiet text, and `--faint` is decoration only.
- The calendar colours have jobs: `--red` marks today and written days, `--red-text` is the darker red for red text, `--blue` is Saturday initials and `--focus` the 2px focus ring with a 2px offset; `--amber` and `--green` are small section marks, green also progress, and `--amber-text` and `--green-text` are their text shades.
- Section accents are small marks only: Journal red, Thoughts blue, Memories amber, Goals green, Home ink, set through a `data-section` attribute.

## Primitives and type

- The shared primitives are `.primary` (ink), `.secondary` (outlined), `.plain` (a text button that takes a chevron icon), `.danger` (quiet red text, filled only inside a dialog's actions), `.field`, `.leaf` with `.leaf-perforated` (the perforated top edge) and `.leaf-stack` (the stacked edges beneath), `.panel`, `.chip-button`, and the `#status` toast (`.toast` for one with an Undo button).
- The only tokens are Day Leaf's: the Open Planner names, `--radius-lg` and the `--heat-*` ramp are gone, and `styles.test.ts` fails if one returns to `globals.css` or any module; `[data-section]` sets `--tab` to the section colour.
- The interface uses Figtree (`--ui`) and what people write and read uses Literata (`--reading`), both self-hosted as subset woff2 files in `public/fonts`; `styles.test.ts` checks the token values and their WCAG 2.2 AA contrast in both themes.
- `apps/web/DESIGN.md` (with `apps/web/.impeccable/design.json`) records the Day Leaf design as it ships: the tokens, type, layout at each breakpoint, components, focus, motion, dark mode and print.

## Themes

- Light and dark tones are defined together.
- Paper takes the light tones in every theme: the `@media print` block in `globals.css` repeats the `:root` tokens, and `styles.test.ts` keeps the two equal.
- Users can choose light, dark, or system appearance.
- The API and backups retain the historical `accentColor` setting for compatibility, but the browser ignores the legacy `accentColor` field: it offers no accent customization and never uses that value for styling.
