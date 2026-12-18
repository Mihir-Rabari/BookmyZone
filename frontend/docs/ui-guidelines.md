# Admin UI guidelines

Dark-first, green brand, light theme supported. Colours come only from tokens (`npm run lint` rejects raw hex). Behaviour, routes and API calls never change in a styling pass.

## Type scale (nothing below 12px)
| Class | Size / line | Use |
|---|---|---|
| `text-page-title` | 26/32, display face | one `<h1>` per screen (PageHeader does it) |
| `text-section-title` | 16/24, display face | card and section titles |
| `text-body` | 14/20 | default text, form fields, descriptions |
| `text-table` | 13.5/20 | table cells (DataTable applies it) |
| `text-caption` | 12/16 | helper text, secondary lines, badges |
| `text-eyebrow` | 12, caps, tracked | group labels |
| `text-stat` | 28/32, tabular | big numbers (StatTile) |

Fonts: Figtree (body), Bricolage Grotesque (titles), JetBrains Mono (`font-mono`, UTRs and ids), loaded in `app/layout.tsx` with `next/font`. Tables, `<time>` and `[data-numeric]` are tabular; add `tabular-nums` to any other timer or money.

## Spacing and surfaces
- Page gap 24px (`gap-6`), section gap 20px (`gap-5`), grid gap 16px (`gap-4`), inside a card 16px.
- Every panel is a `Card` / `SectionCard`. Hover = border and shadow, at most a 1px lift on clickable cards. Never scale, never slide.
- Focus rings are global (`:focus-visible`); fields use the green glow (`bmz-field`). Do not remove them.

## Components (src/components/ui)
`PageHeader` (title, description, actions, icon, breadcrumb, tabs; `ScreenFrame` renders it) | `FilterToolbar` + `FilterSelect` (one compact row: search, 2-3 chips, More filters popover, Reset) | `StatTile` | `SectionCard` (title, icon, count, actions, collapsible) | `EmptyState` (icon, title, text, action) | `InlineNotice` (info/success/warning/danger) | `Badge` / `StatusBadge` (tone map: success, warning, danger, info, accent, neutral; always with an icon or dot) | `DataTable` (column `meta`: `numeric`, `truncate`, `sticky`, `mobileLabel`) | `Skeleton` / `SkeletonRows`.

Reference screens to copy: Bookings (toolbar, collapsible holds, table), Sessions (toolbar, notice, table), Overview (StatTile row, station strip, previews).

## Status colour language
Live = green (glow), ending soon = amber, ended/overrun = red, free = neutral, booked = blue, offline/maintenance = grey-blue dashed. Station chips use `stationTypeIcon(typeName)`.

## Icons
Use `<Icon name="..."/>` from `design-system/icons` only. Sizes: `inline` 16 (pills), `action` 20, `metric` 24, `empty` 44. Add new icons to the registry. Every `<Button>` has an `icon` or `iconless` (enforced by a test).

## Do
- Put the list filters in one row; hide secondary ones under More filters.
- Hide empty optional sections instead of showing an empty card.
- Right-align money and counts (`meta.numeric`), truncate long text (`meta.truncate`).
- Say what to do next in empty states.

## Do not
- Add tall filter cards, 11px text, left-border accents on nav or cards, hover scale/shift on navigation.
- Print raw `null`; format optional values (see `game-label.ts`).
- Use colour alone to carry status.
