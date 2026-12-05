import 'reflect-metadata';
import { createApp } from '../src/app.factory';
import { loadConfig } from '../src/config/validation';
import { AdminBootstrapService } from '../src/modules/auth/bootstrap.service';

/**
 * Controlled first-admin bootstrap. No default credentials exist; every value comes from the operator:
 *   BOOTSTRAP_ORG_NAME, BOOTSTRAP_VENUE_NAME, BOOTSTRAP_TIMEZONE, BOOTSTRAP_ADMIN_EMAIL,
 *   BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_PASSWORD (>= 12 chars; never logged)
 * In production the created admin must enroll TOTP on first sign-in before any data is reachable.
 */
async function main(): Promise<void> {
  const need = (k: string): string => {
    const v = process.env[k];
    if (!v) throw new Error(`${k} is required`);
    return v;
  };
  const app = await createApp(loadConfig(), { logger: false });
  try {
    const svc = app.get(AdminBootstrapService);
    const { org, venue } = await svc.createOrganizationWithVenue({
      orgName: need('BOOTSTRAP_ORG_NAME'),
      venueName: need('BOOTSTRAP_VENUE_NAME'),
      timezone: need('BOOTSTRAP_TIMEZONE'),
    });
    const { userId } = await svc.createAdmin({
      email: need('BOOTSTRAP_ADMIN_EMAIL'),
      name: need('BOOTSTRAP_ADMIN_NAME'),
      password: need('BOOTSTRAP_ADMIN_PASSWORD'),
      orgId: org.id,
      venueId: null,
      role: 'org_admin',
    });
    console.log(JSON.stringify({ orgId: org.id, venueId: venue.id, userId }));
  } finally {
    await app.close();
  }
}

main().catch((e: unknown) => {
  console.error('bootstrap failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
