import type { ApiClient } from "@/lib/api/client";

/** Calls every ApiClient method once against a seeded backend (mock). Used by contract tests. */
export async function exerciseAllEndpoints(api: ApiClient): Promise<void> {
  const v = "v-1";
  let n = 0;
  const key = () => `k-${++n}`;
  const now = new Date();
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const at = (mins: number) => new Date(hour.getTime() + mins * 60_000).toISOString();
  const date = now.toISOString().slice(0, 10);

  await api.auth.session();
  for (const kind of ["customers", "station-types", "stations", "games", "accessories", "assets", "asset-categories", "maintenance", "membership-plans", "loyalty-programs", "expenses"] as const) {
    const list = await api.resources.list(v, kind);
    await api.resources.get(v, kind, list.items[0].id);
  }
  const created = await api.resources.create(v, "games", { name: "Contract game", compatibleStationTypeIds: ["stype-1"] }, { idempotencyKey: key() });
  const updated = await api.resources.update(v, "games", created.id, { name: "Renamed" }, { idempotencyKey: key(), expectedVersion: created.version });
  const archived = await api.resources.archive(v, "games", created.id, { idempotencyKey: key(), expectedVersion: updated.version });
  await api.resources.restore(v, "games", created.id, { idempotencyKey: key(), expectedVersion: archived.version });

  await api.availability.search(v, { players: 2, from: at(600), to: at(660), durationMinutes: 60, stationTypeId: "stype-1" });
  const quote = await api.quotes.create(v, { customerId: "c-1", stationId: "st-2", players: 2, gameId: "g-2", startAt: at(1200), durationMinutes: 60 });
  const made = await api.bookings.create(v, { quoteId: quote.quoteId, paymentMethod: "cash", expectedQuoteTotal: quote.total }, { idempotencyKey: key() });
  await api.bookings.list(v);
  await api.venuePayments.methods(v);
  await api.stations.freeSearch(v, { startAt: at(3000), durationMinutes: 60 });
  const upiQuote = await api.quotes.create(v, { customerId: "c-1", stationId: "st-1", players: 2, gameId: "g-2", startAt: at(3200), durationMinutes: 60 });
  const upi = await api.bookings.create(v, { quoteId: upiQuote.quoteId, paymentMethod: "upi", expectedQuoteTotal: upiQuote.total }, { idempotencyKey: key() });
  await api.bookings.confirmPayment(v, upi.booking.id, { utr: "UTR000111" }, { idempotencyKey: key(), expectedVersion: upi.booking.version });
  const detail = await api.bookings.get(v, made.booking.id);
  const shifts = await api.bookings.shiftSearch(v, made.booking.id, { from: at(1500), to: at(1700) });
  const shifted = await api.bookings.shift(v, made.booking.id, { startAt: shifts.alternatives[0].startAt, reason: "Customer asked" }, { idempotencyKey: key(), expectedVersion: detail.booking.version });
  const preview = await api.bookings.cancelPreview(v, made.booking.id, { reason: "Changed plans" });
  await api.bookings.cancel(v, made.booking.id, { previewId: preview.previewId, reason: "Changed plans" }, { idempotencyKey: key(), expectedVersion: shifted.booking.version });

  const live = await api.bookings.get(v, "bk-2");
  const checked = await api.bookings.checkIn(v, "bk-2", { actualArrivalAt: now.toISOString() }, { idempotencyKey: key(), expectedVersion: live.booking.version });
  void checked;
  await api.bookings.noShow(v, "bk-5", { reason: "Never arrived" }, { idempotencyKey: key(), expectedVersion: 1 }).catch(() => undefined);
  const attention = await api.attention.list(v);
  const ab = await api.bookings.get(v, "bk-4");
  await api.bookings.adjustArrival(v, "bk-4", { actualArrivalAt: now.toISOString(), reason: "Admin forgot to check in" }, { idempotencyKey: key(), expectedVersion: ab.booking.version });
  await api.attention.resolve(v, attention.items[0].id, { action: "wait", reason: "Customer called" }, { idempotencyKey: key(), expectedVersion: attention.items[0].version });

  const sessions = await api.sessions.list(v, { state: "live" });
  await api.sessions.complete(v, sessions.items[0].id, { actualEndAt: now.toISOString() }, { idempotencyKey: key(), expectedVersion: sessions.items[0].version });
  await api.liveFloor.get(v);
  await api.calendar.get(v, { from: at(-1440), to: at(2880), types: ["booking", "maintenance"] });

  await api.customers.memberships(v, "c-1");
  await api.customers.rewards(v, "c-1");
  await api.customers.ledger(v, "c-1");
  const cm = await api.customers.addMembership(v, "c-2", { planVersionId: "plan-1", startAt: now.toISOString(), paymentMethod: "cash" }, { idempotencyKey: key() });
  const m1 = await api.memberships.consent(v, cm.id, { granted: true, providerMandateId: "mandate-ex", scope: "Renewal", evidenceRef: "form-ex" }, { idempotencyKey: key(), expectedVersion: cm.version });
  const m2 = await api.memberships.renew(v, cm.id, { idempotencyKey: key(), expectedVersion: m1.version });
  await api.memberships.cancelRenewal(v, cm.id, { idempotencyKey: key(), expectedVersion: m2.version });
  await api.memberships.get(v, cm.id);
  await api.memberships.list(v);
  await api.memberships.previewPlan(v, "plan-1", { stationTypeId: "stype-2" });

  const payments = await api.payments.list(v);
  const pay = payments.items.find((p) => p.status === "captured")!;
  await api.payments.refund(v, pay.id, { amountMinor: "100", reason: "Goodwill" }, { idempotencyKey: key(), expectedVersion: pay.version });
  const order = await api.payments.createOrder(v, { bookingId: "bk-5" }, { idempotencyKey: key() });
  await api.payments.verify(v, order.payment.id, { providerOrderId: "o", providerPaymentId: "p", signature: "valid-signature" }, { idempotencyKey: key() });
  await api.refunds.list(v);

  const closing = await api.dailyClosing.preview(v, date);
  await api.dailyClosing.submit(v, date, { actualCash: closing.expectedCash }, { idempotencyKey: key() });
  await api.reports.get(v, { from: date, to: date, type: "revenue" });
  const job = await api.exports.create(v, { type: "revenue", format: "csv" }, { idempotencyKey: key() });
  await api.exports.get(v, job.id);
  await api.exports.get(v, job.id);
  await api.exports.download(v, job.id);
  const docs = await api.documents.list(v);
  await api.documents.get(v, docs.items[0].id);
  await api.documents.forBooking(v, "bk-1");
  await api.documents.receipt(v, pay.id);
  const manual = payments.items.find((p) => p.status === "captured" && p.method !== "razorpay" && p.id !== pay.id)!;
  const inv1 = await api.documents.forBooking(v, manual.bookingId!);
  await api.documents.voidPayment(v, inv1.payments.find((p) => p.voidable)!.id, { reason: "Entered against the wrong booking" }, { idempotencyKey: key() });
  await api.bookings.holds(v);
  const invSettings = await api.documents.settings(v);
  await api.documents.updateSettings(v, { taxRateBps: 500 }, { idempotencyKey: key(), expectedVersion: invSettings.version });
  await api.dues.list(v);
  await api.dues.forCustomer(v, "c-1");
  const runs = await api.reportRuns.list(v);
  await api.reportRuns.get(v, runs.items[0].id);
  await api.autopay.get(v, cm.id);
  await api.audit.list(v);
  await api.ops.jobsStatus(v);
  await api.ops.backupsStatus(v);
  for (const kind of ["policies", "pricing", "schedule"] as const) {
    const cfg = await api.config.get(v, kind);
    await api.config.versions(v, kind);
    await api.config.preview(v, kind, cfg.values);
    await api.config.publish(v, kind, { values: cfg.values, resolution: "keep-existing" }, { idempotencyKey: key(), expectedVersion: cfg.version });
  }
  await api.auth.requestPasswordReset({ email: "admin@bookmyzone.test" });
  await api.auth.confirmPasswordReset({ token: "t", password: "long-enough-password" });
  await api.auth.adminResetPassword(v, { userId: "00000000-0000-4000-8000-0000000000a2", reason: "Forgot password" });
  await api.auth.logout();
}
