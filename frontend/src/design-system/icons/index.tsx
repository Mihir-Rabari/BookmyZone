import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Add01Icon,
  Alert02Icon,
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  Archive01Icon,
  Audit01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  ComputerIcon,
  CreditCardIcon,
  DashboardSquare01Icon,
  FileExportIcon,
  FilterIcon,
  GameController01Icon,
  GiftIcon,
  InboxIcon,
  InformationCircleIcon,
  Invoice01Icon,
  Invoice03Icon,
  Layers01Icon,
  Loading03Icon,
  LockPasswordIcon,
  Logout01Icon,
  Menu01Icon,
  Money03Icon,
  Moon02Icon,
  Package01Icon,
  PauseIcon,
  PlayIcon,
  Refresh01Icon,
  Search01Icon,
  Settings01Icon,
  ShieldKeyIcon,
  Sun01Icon,
  Ticket01Icon,
  Timer02Icon,
  Tick02Icon,
  UserGroupIcon,
  UserIcon,
  Wallet01Icon,
  Wrench01Icon,
  ChartLineData01Icon,
  Coins01Icon,
  Store01Icon,
  Coffee01Icon,
  MonitorIcon,
  Login01Icon,
  MoneyReceive01Icon,
  Flag02Icon,
  FloppyDiskIcon,
  Delete02Icon,
  CalendarSetting01Icon,
  BlockedIcon,
  UserBlock01Icon,
  Edit02Icon,
  ArrowTurnBackwardIcon,
  ViewIcon,
  Copy01Icon,
  Download01Icon,
  Key01Icon,
  SentIcon,
  UserAdd01Icon,
  QrCodeIcon,
  ShoppingCart01Icon,
  CalendarAdd01Icon,
  Car01Icon,
  HeadsetIcon,
  ChartUpIcon,
  Activity01Icon,
  ArrowUpRight01Icon,
  Joystick01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";

/**
 * Central icon registry. Feature code references icons by name only. To add an
 * icon, import it above and add one entry here.
 */
export const iconRegistry = {
  overview: DashboardSquare01Icon,
  liveFloor: ComputerIcon,
  calendar: Calendar03Icon,
  attention: Alert02Icon,
  bookings: Ticket01Icon,
  sessions: Timer02Icon,
  customers: UserGroupIcon,
  memberships: CreditCardIcon,
  loyalty: GiftIcon,
  stations: MonitorIcon,
  stationTypes: Layers01Icon,
  games: GameController01Icon,
  accessories: Package01Icon,
  inventory: Store01Icon,
  bar: Coffee01Icon,
  maintenance: Wrench01Icon,
  payments: Wallet01Icon,
  refunds: Coins01Icon,
  expenses: Money03Icon,
  dailyClosing: Invoice01Icon,
  invoices: Invoice03Icon,
  dues: Coins01Icon,
  reports: ChartLineData01Icon,
  pricing: Money03Icon,
  workingHours: Clock01Icon,
  settings: Settings01Icon,
  audit: Audit01Icon,
  add: Add01Icon,
  close: Cancel01Icon,
  check: Tick02Icon,
  success: CheckmarkCircle02Icon,
  warning: Alert02Icon,
  error: AlertCircleIcon,
  info: InformationCircleIcon,
  search: Search01Icon,
  filter: FilterIcon,
  menu: Menu01Icon,
  sun: Sun01Icon,
  moon: Moon02Icon,
  system: MonitorIcon,
  user: UserIcon,
  logout: Logout01Icon,
  lock: LockPasswordIcon,
  shield: ShieldKeyIcon,
  refresh: Refresh01Icon,
  archive: Archive01Icon,
  export: FileExportIcon,
  inbox: InboxIcon,
  spinner: Loading03Icon,
  chevronDown: ArrowDown01Icon,
  chevronUp: ArrowUp01Icon,
  chevronLeft: ArrowLeft01Icon,
  chevronRight: ArrowRight01Icon,
  pause: PauseIcon,
  play: PlayIcon,
  clock: Clock01Icon,
  signIn: Login01Icon,
  checkIn: Login01Icon,
  collect: MoneyReceive01Icon,
  complete: Flag02Icon,
  save: FloppyDiskIcon,
  delete: Delete02Icon,
  shift: CalendarSetting01Icon,
  ban: BlockedIcon,
  noShow: UserBlock01Icon,
  edit: Edit02Icon,
  restore: ArrowTurnBackwardIcon,
  view: ViewIcon,
  copy: Copy01Icon,
  download: Download01Icon,
  key: Key01Icon,
  send: SentIcon,
  userAdd: UserAdd01Icon,
  qr: QrCodeIcon,
  cart: ShoppingCart01Icon,
  confirm: CheckmarkCircle02Icon,
  calendarAdd: CalendarAdd01Icon,
  remove: Delete02Icon,
  stationPc: ComputerIcon,
  stationConsole: GameController01Icon,
  stationVr: HeadsetIcon,
  stationWheel: Car01Icon,
  stationOther: MonitorIcon,
  stationArcade: Joystick01Icon,
  trendUp: ChartUpIcon,
  activity: Activity01Icon,
  open: ArrowUpRight01Icon,
} as const satisfies Record<string, IconSvgElement>;

export type IconName = keyof typeof iconRegistry;

/** Pixel sizes: inline 16 (pills, chips), action 20 (nav and buttons), metric 24 (stat tiles), empty 44 (empty states 40-48). */
export const ICON_SIZES = { inline: 16, action: 20, metric: 24, empty: 44 } as const;
export type IconSize = keyof typeof ICON_SIZES;
export const ICON_STROKE = 1.75;

export interface IconProps {
  name: IconName;
  size?: IconSize;
  /** When provided the icon is exposed to assistive tech; otherwise it is decorative. */
  label?: string;
  className?: string;
}

export function Icon({ name, size = "action", label, className }: IconProps) {
  const px = ICON_SIZES[size];
  return (
    <HugeiconsIcon
      icon={iconRegistry[name]}
      size={px}
      strokeWidth={ICON_STROKE}
      className={cn("shrink-0", name === "spinner" && "animate-spin", className)}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    />
  );
}

/**
 * Icon for a station by its type name ("Gaming PC", "PS5 Couch", "VR Bay", "Racing Rig"...). Matching is
 * by keyword on the name, so a renamed type still gets a sensible icon; unknown names fall back to a monitor.
 */
export function stationTypeIcon(typeName: string | null | undefined): IconName {
  const n = (typeName ?? "").toLowerCase();
  if (/\b(vr|virtual)\b|headset|oculus|quest/.test(n)) return "stationVr";
  if (/wheel|racing|sim\b|driving|steering/.test(n)) return "stationWheel";
  if (/ps\s?[2-9]|playstation|xbox|console|switch|couch/.test(n)) return "stationConsole";
  if (/arcade|cabinet/.test(n)) return "stationArcade";
  if (/\bpc\b|computer|desktop|gaming rig|workstation/.test(n)) return "stationPc";
  return "stationOther";
}
