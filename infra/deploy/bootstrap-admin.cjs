// Runs inside the production backend image (compiled dist), same logic as backend/scripts/bootstrap-admin.ts.
// Needs BOOTSTRAP_ORG_NAME, BOOTSTRAP_VENUE_NAME, BOOTSTRAP_TIMEZONE, BOOTSTRAP_ADMIN_EMAIL,
// BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_PASSWORD. The password is never logged.
require('reflect-metadata');
const { createApp } = require('/app/dist/app.factory');
const { loadConfig } = require('/app/dist/config/validation');
const { AdminBootstrapService } = require('/app/dist/modules/auth/bootstrap.service');

const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};

(async () => {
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
})().catch((e) => {
  console.error('bootstrap failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
