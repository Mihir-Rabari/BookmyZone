/**
 * COMPONENT variant tokens. Reference semantic roles or primitives with
 * "{role}" (semantic first, then primitive). Consumed as CSS variables
 * `--cmp-<key with dots as hyphens>`.
 */
export const components: Record<string, string> = {
  "button.radius": "{radius.md}",
  "button.height.sm": "{size.control.sm}",
  "button.height.md": "{size.control.md}",
  "button.height.lg": "{size.control.lg}",
  "button.weight": "{font.weight.medium}",
  "input.radius": "{radius.md}",
  "input.height": "{size.control.md}",
  "card.radius": "{radius.lg}",
  "card.shadow": "{shadow.sm}",
  "badge.radius": "{radius.full}",
  "dialog.radius": "{radius.xl}",
  "dialog.shadow": "{shadow.lg}",
  "popover.shadow": "{shadow.md}",
  "focus.width": "2px",
  "focus.offset": "2px",
};
