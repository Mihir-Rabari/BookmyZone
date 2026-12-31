export type AccountMenuState = "closed" | "menu" | "confirm" | "signing-out";
export type AccountMenuEvent = "open" | "ask" | "close" | "confirm" | "settled";

/** A sign-out may start only from the explicit confirmation state. */
export function nextAccountMenu(state: AccountMenuState, event: AccountMenuEvent): AccountMenuState {
  switch (state) {
    case "closed": return event === "open" ? "menu" : state;
    case "menu": return event === "ask" ? "confirm" : event === "close" ? "closed" : state;
    case "confirm": return event === "confirm" ? "signing-out" : event === "close" ? "closed" : state;
    case "signing-out": return event === "settled" ? "closed" : state;
  }
}
