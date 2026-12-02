import type { Role } from "@/lib/api/schemas";

/**
 * Permissions are a UX convenience only (hide or disable what the server would
 * reject). The backend authorizes every request. Role mapping is PROVISIONAL.
 */
export const PERMISSIONS = [
  "operations.manage",
  "resources.manage",
  "finance.view",
  "finance.manage",
  "config.manage",
  "audit.view",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const BY_ROLE: Record<Role, readonly Permission[]> = {
  owner: PERMISSIONS,
  manager: ["operations.manage", "resources.manage", "finance.view", "finance.manage", "audit.view"],
  operator: ["operations.manage"],
};

export function can(role: Role | undefined, permission: Permission | undefined): boolean {
  if (!permission) return true;
  if (!role) return false;
  return BY_ROLE[role].includes(permission);
}
