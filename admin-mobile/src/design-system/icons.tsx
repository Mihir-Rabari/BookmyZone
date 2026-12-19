import Ionicons from "@expo/vector-icons/Ionicons";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { ComponentProps } from "react";

export type IconName =
  | "liveFloor"
  | "bookings"
  | "attention"
  | "bar"
  | "play"
  | "add"
  | "check"
  | "checkIn"
  | "close"
  | "clock"
  | "confirm"
  | "collect"
  | "payments"
  | "games"
  | "shift"
  | "noShow"
  | "warning"
  | "error"
  | "success"
  | "info"
  | "search"
  | "refresh"
  | "logout"
  | "chevronLeft"
  | "chevronRight"
  | "chevronDown"
  | "shield"
  | "key"
  | "signIn"
  | "stations"
  | "pause"
  | "calendar"
  | "calendarAdd"
  | "cart"
  | "complete"
  | "refunds"
  | "settings"
  | "copy"
  | "open"
  | "save"
  | "edit"
  | "eye"
  | "eyeOff"
  | "user"
  | "server"
  | "pc"
  | "console"
  | "vr"
  | "wheel";

type IonIconName = ComponentProps<typeof Ionicons>["name"];
type MciIconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

const ICON_MAP: Record<IconName, { lib: "ion"; name: IonIconName } | { lib: "mci"; name: MciIconName }> = {
  liveFloor: { lib: "ion", name: "game-controller-outline" },
  bookings: { lib: "ion", name: "calendar-outline" },
  attention: { lib: "ion", name: "alert-circle-outline" },
  bar: { lib: "ion", name: "cafe-outline" },
  play: { lib: "ion", name: "play" },
  add: { lib: "ion", name: "add" },
  check: { lib: "ion", name: "checkmark" },
  checkIn: { lib: "ion", name: "log-in-outline" },
  close: { lib: "ion", name: "close" },
  clock: { lib: "ion", name: "time-outline" },
  confirm: { lib: "ion", name: "checkmark-circle-outline" },
  collect: { lib: "ion", name: "cash-outline" },
  payments: { lib: "ion", name: "wallet-outline" },
  games: { lib: "mci", name: "gamepad-variant-outline" },
  shift: { lib: "ion", name: "swap-horizontal-outline" },
  noShow: { lib: "ion", name: "person-remove-outline" },
  warning: { lib: "ion", name: "warning-outline" },
  error: { lib: "ion", name: "close-circle-outline" },
  success: { lib: "ion", name: "checkmark-circle-outline" },
  info: { lib: "ion", name: "information-circle-outline" },
  search: { lib: "ion", name: "search-outline" },
  refresh: { lib: "ion", name: "refresh-outline" },
  logout: { lib: "ion", name: "log-out-outline" },
  chevronLeft: { lib: "ion", name: "chevron-back" },
  chevronRight: { lib: "ion", name: "chevron-forward" },
  chevronDown: { lib: "ion", name: "chevron-down" },
  shield: { lib: "ion", name: "shield-checkmark-outline" },
  key: { lib: "ion", name: "key-outline" },
  signIn: { lib: "ion", name: "enter-outline" },
  stations: { lib: "ion", name: "desktop-outline" },
  pause: { lib: "ion", name: "pause-circle-outline" },
  calendar: { lib: "ion", name: "calendar-outline" },
  calendarAdd: { lib: "ion", name: "calendar-clear-outline" },
  cart: { lib: "ion", name: "cart-outline" },
  complete: { lib: "ion", name: "flag-outline" },
  refunds: { lib: "ion", name: "return-down-back-outline" },
  settings: { lib: "ion", name: "settings-outline" },
  copy: { lib: "ion", name: "copy-outline" },
  open: { lib: "ion", name: "open-outline" },
  save: { lib: "ion", name: "save-outline" },
  edit: { lib: "ion", name: "create-outline" },
  eye: { lib: "ion", name: "eye-outline" },
  eyeOff: { lib: "ion", name: "eye-off-outline" },
  user: { lib: "ion", name: "person-outline" },
  server: { lib: "ion", name: "server-outline" },
  pc: { lib: "ion", name: "desktop-outline" },
  console: { lib: "ion", name: "game-controller-outline" },
  vr: { lib: "mci", name: "virtual-reality" },
  wheel: { lib: "mci", name: "steering" },
};

export function stationTypeIcon(typeName: string): IconName {
  const s = typeName.toLowerCase();
  if (s.includes("vr") || s.includes("headset")) return "vr";
  if (s.includes("wheel") || s.includes("sim") || s.includes("racing")) return "wheel";
  if (s.includes("pc") || s.includes("computer") || s.includes("rig")) return "pc";
  return "console";
}

export function Icon({
  name,
  size = 18,
  color,
}: {
  name: IconName;
  size?: number | "inline";
  color?: string;
}) {
  const entry = ICON_MAP[name];
  const px = size === "inline" ? 14 : size;
  if (entry.lib === "mci") {
    return <MaterialCommunityIcons name={entry.name} size={px} color={color} />;
  }
  return <Ionicons name={entry.name} size={px} color={color} />;
}
