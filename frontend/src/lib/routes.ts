import type { IconName } from "@/design-system/icons";
import type { Permission } from "@/lib/permissions";

export type NavGroup = "workspace" | "operations" | "resources" | "finance" | "config";

export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  workspace: "Workspace",
  operations: "Operations",
  resources: "Resources",
  finance: "Finance",
  config: "Configuration",
};

export interface AdminRoute {
  /** URL path of the list/landing screen. */
  path: string;
  title: string;
  description: string;
  group: NavGroup;
  icon: IconName;
  permission?: Permission;
}

/** Single source for sidebar, breadcrumbs, page titles and the route smoke test. */
export const ADMIN_ROUTES: readonly AdminRoute[] = [
  { path: "/overview", title: "Overview", description: "Revenue, occupancy, live activity and attention at a glance.", group: "workspace", icon: "overview" },
  { path: "/live-floor", title: "Live Floor", description: "Station status, server-based timers and current sessions.", group: "workspace", icon: "liveFloor" },
  { path: "/calendar", title: "Calendar", description: "Calendar, Kanban and Gantt views of bookings and resources.", group: "workspace", icon: "calendar" },
  { path: "/attention", title: "Attention Needed", description: "Missed check-ins, late arrivals, overruns, payment mismatches and dues.", group: "workspace", icon: "attention" },
  { path: "/bookings", title: "Bookings", description: "Find, create and manage bookings.", group: "operations", icon: "bookings" },
  { path: "/bar", title: "Bar", description: "Menu, stock and orders for customers during their session.", group: "operations", icon: "bar" },
  { path: "/sessions", title: "Sessions", description: "Live and completed sessions with actual versus reserved time.", group: "operations", icon: "sessions" },
  { path: "/customers", title: "Customers", description: "Customer profiles, history and balances.", group: "operations", icon: "customers" },
  { path: "/memberships", title: "Memberships", description: "Plans, rules, customer memberships and consent.", group: "operations", icon: "memberships" },
  { path: "/loyalty", title: "Loyalty", description: "Reward programs, progress and ledgers.", group: "operations", icon: "loyalty" },
  { path: "/stations", title: "Stations", description: "Bookable stations and their status.", group: "resources", icon: "stations", permission: "resources.manage" },
  { path: "/station-types", title: "Station Types", description: "Station categories, capacity and compatibility.", group: "resources", icon: "stationTypes", permission: "resources.manage" },
  { path: "/games", title: "Games", description: "Game catalog and station compatibility.", group: "resources", icon: "games", permission: "resources.manage" },
  { path: "/accessories", title: "Accessories", description: "Accessory pools, pricing and compatibility.", group: "resources", icon: "accessories", permission: "resources.manage" },
  { path: "/inventory", title: "Inventory", description: "Physical assets, stock and availability.", group: "resources", icon: "inventory", permission: "resources.manage" },
  { path: "/maintenance", title: "Maintenance", description: "Scheduled maintenance and resource downtime.", group: "resources", icon: "maintenance", permission: "resources.manage" },
  { path: "/payments", title: "Payments", description: "Payment records and reconciliation state.", group: "finance", icon: "payments", permission: "finance.view" },
  { path: "/refunds", title: "Refunds", description: "Refund requests and their progress.", group: "finance", icon: "refunds", permission: "finance.view" },
  { path: "/invoices", title: "Invoices", description: "Invoices, receipts and credit notes.", group: "finance", icon: "invoices", permission: "finance.view" },
  { path: "/dues", title: "Dues", description: "Bookings with an unpaid balance.", group: "finance", icon: "dues", permission: "finance.view" },
  { path: "/expenses", title: "Expenses", description: "Operating expenses.", group: "finance", icon: "expenses", permission: "finance.view" },
  { path: "/daily-closing", title: "Daily Closing", description: "Expected versus counted cash and unresolved cases.", group: "finance", icon: "dailyClosing", permission: "finance.view" },
  { path: "/reports", title: "Analytics and Reports", description: "Revenue, bookings, occupancy, loyalty, cash and exports.", group: "finance", icon: "reports", permission: "finance.view" },
  { path: "/pricing", title: "Pricing", description: "Versioned pricing with impact preview.", group: "config", icon: "pricing", permission: "config.manage" },
  { path: "/working-hours", title: "Working Hours", description: "Weekly schedule, holidays and special closures.", group: "config", icon: "workingHours", permission: "config.manage" },
  { path: "/settings", title: "Settings", description: "Booking policies, grace periods and system status.", group: "config", icon: "settings", permission: "config.manage" },
  { path: "/audit", title: "Audit Log", description: "Who changed what, when and why.", group: "config", icon: "audit", permission: "audit.view" },
];

/** Routes that exist but are not in the sidebar. */
export const EXTRA_ROUTES = ["/bookings/new", "/bookings/[id]", "/customers/[id]", "/memberships/[id]"] as const;

export function findRoute(pathname: string): AdminRoute | undefined {
  return ADMIN_ROUTES.find((r) => pathname === r.path || pathname.startsWith(`${r.path}/`));
}

export function groupedRoutes(): { group: NavGroup; label: string; routes: AdminRoute[] }[] {
  const order: NavGroup[] = ["workspace", "operations", "resources", "finance", "config"];
  return order.map((group) => ({ group, label: NAV_GROUP_LABELS[group], routes: ADMIN_ROUTES.filter((r) => r.group === group) }));
}
