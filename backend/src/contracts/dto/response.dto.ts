import { ApiProperty } from '@nestjs/swagger';

/**
 * Response models for implemented endpoints. They document the exact serialized shapes
 * (see BookingsService.serialize, OperationsService, MembershipsService, AuditService) so the OpenAPI
 * document no longer falls back to `additionalProperties: true`. Instants are ISO 8601 UTC strings.
 */

const iso = { type: String, format: 'date-time' } as const;
const isoNull = { type: String, format: 'date-time', nullable: true } as const;
const uuidP = { type: String, format: 'uuid' } as const;
const uuidNull = { type: String, format: 'uuid', nullable: true } as const;

export class MoneyDto {
  @ApiProperty({ type: String, pattern: '^\\d+$', description: 'Integer minor units (paise) as a decimal string' }) amountMinor!: string;
  @ApiProperty({ type: String, example: 'INR' }) currency!: string;
}

export class IntervalDto {
  @ApiProperty(iso) startAt!: string;
  @ApiProperty(iso) endAt!: string;
}

export class BookingPaymentSummaryDto {
  @ApiProperty({ type: () => MoneyDto }) captured!: MoneyDto;
  @ApiProperty({ type: () => MoneyDto }) refunded!: MoneyDto;
  @ApiProperty({ type: Boolean, description: 'Based on money, not on the booking state: true once the full billed amount was captured (and the booking is not pending, expired or cancelled). Prefer `status`.' }) confirmed!: boolean;
  @ApiProperty({ type: String, enum: ['paid', 'part_paid', 'unpaid', 'nothing_due', 'awaiting_confirmation'], description: 'What the money says, independent of the booking state: billed less credit notes against captured less refunds; awaiting_confirmation while a customer cash/UPI booking waits for staff' }) status!: string;
  @ApiProperty({ type: String, nullable: true, description: 'UTR an admin entered when confirming a UPI payment' }) utr!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Optional note entered when confirming the payment' }) note!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'UTR the customer typed when booking in the app; not yet checked by staff' }) claimedUtr!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['cash', 'upi'], description: 'How the customer chose to pay while the booking waits for staff' }) method!: string | null;
}

export class BookingShiftDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(iso) oldStartAt!: string;
  @ApiProperty(iso) newStartAt!: string;
  @ApiProperty({ type: String }) reason!: string;
  @ApiProperty(iso) createdAt!: string;
}

export class BookingAdjustmentDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ type: String }) kind!: string;
  @ApiProperty(iso) oldStartAt!: string;
  @ApiProperty(iso) newStartAt!: string;
  @ApiProperty({ type: String }) reason!: string;
  @ApiProperty(iso) createdAt!: string;
}

export class BookingSessionSummaryDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ enum: ['live', 'completed'] }) state!: string;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty(isoNull) actualArrivalAt!: string | null;
  @ApiProperty(isoNull) actualStartAt!: string | null;
  @ApiProperty(isoNull) actualEndAt!: string | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Minutes the session started before its booked start; the booking moved to start then. Null for on-time and late starts' }) earlyStartMinutes!: number | null;
}

export class BookingHoldSummaryDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ type: String, enum: ['active', 'released', 'expired', 'converted'] }) state!: string;
  @ApiProperty(iso) expiresAt!: string;
  @ApiProperty({ type: Number }) version!: number;
}

export const BOOKING_STATES = ['pending_payment', 'confirmed', 'live', 'completed', 'cancelled', 'no_show', 'expired', 'released_attention'];

export class BookingDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ type: String, example: 'BMZ-7K3M9Q2X' }) reference!: string;
  @ApiProperty({ enum: BOOKING_STATES }) state!: string;
  @ApiProperty({ type: Number, description: 'Optimistic concurrency token' }) version!: number;
  @ApiProperty({ type: Boolean }) walkIn!: boolean;
  @ApiProperty(uuidP) customerId!: string;
  @ApiProperty(uuidP) stationId!: string;
  @ApiProperty(uuidNull) gameId!: string | null;
  @ApiProperty({ type: String, enum: ['other'], nullable: true, description: "'other' when the customer chose Other / switch during session (no specific game, priced at the plain station rate); null when a game was chosen or none was (staff booking, older booking)" }) gameChoice!: 'other' | null;
  @ApiProperty(uuidNull) accessoryId!: string | null;
  @ApiProperty({ type: Number }) players!: number;
  @ApiProperty({ type: () => IntervalDto, description: 'Interval at creation' }) original!: IntervalDto;
  @ApiProperty({ type: () => IntervalDto, description: 'Current interval after shifts and arrival adjustments' }) current!: IntervalDto;
  @ApiProperty({ type: Number }) reservedMinutes!: number;
  @ApiProperty(uuidP) quoteId!: string;
  @ApiProperty({ type: () => MoneyDto, nullable: true }) total!: MoneyDto | null;
  @ApiProperty({ type: () => MoneyDto, nullable: true, description: 'The quote total plus every booking charge (extensions, early-end credit): what the booking costs now. `total` is the immutable quote.' }) billed!: MoneyDto | null;
  @ApiProperty({ type: Number, description: 'Successful manual shifts used (bounded by the shift policy)' }) shiftCount!: number;
  @ApiProperty({ type: Number, description: 'Reserved reward minutes' }) rewardMinutes!: number;
  @ApiProperty({ type: Boolean, description: 'True when staff must enter the six digit customer code to check this booking in (bookings made in the customer app)' }) requiresCheckinCode!: boolean;
  @ApiProperty({ type: Number, description: 'Minutes covered by included membership minutes or sessions (reserved or consumed; U-5 default pending owner confirmation)' }) includedMinutes!: number;
  @ApiProperty({ type: () => BookingPaymentSummaryDto }) payment!: BookingPaymentSummaryDto;
  @ApiProperty({ type: () => MoneyDto, nullable: true, description: 'Unpaid balance while the session is live (shown as an Unpaid badge, not as an attention case); null when nothing is owed or the booking is not live' }) due!: MoneyDto | null;
  @ApiProperty({ type: () => [BookingShiftDto] }) shifts!: BookingShiftDto[];
  @ApiProperty({ type: () => [BookingAdjustmentDto] }) adjustments!: BookingAdjustmentDto[];
  @ApiProperty({ type: () => BookingSessionSummaryDto, nullable: true }) session!: BookingSessionSummaryDto | null;
  @ApiProperty({ type: () => BookingHoldSummaryDto, nullable: true }) hold!: BookingHoldSummaryDto | null;
  @ApiProperty({ type: [String], description: 'Actions the UI may offer now: confirm_payment, release_hold, check_in, check_in_recovery, adjust_arrival, shift, cancel, no_show, and for a live booking complete_session, end_early (time is left in the booked window), extend_session, change_game, add_bar_order and (while money is owed) collect_payment' }) permittedActions!: string[];
  @ApiProperty(iso) createdAt!: string;
  @ApiProperty(iso) updatedAt!: string;
}

export class BookingPageDto {
  @ApiProperty({ type: () => [BookingDto] }) items!: BookingDto[];
  @ApiProperty({ type: String, nullable: true, description: 'Opaque cursor; null on last page' }) nextCursor!: string | null;
}

// ---------------------------------------------------------------- attention and live floor

export class AttentionCaseDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ enum: ['missed_checkin', 'late_arrival', 'overrun', 'payment_mismatch', 'outstanding_dues', 'job_dead', 'other', 'payment_confirmation', 'payment_for_released_booking', 'membership_upi_unconfirmed', 'membership_expiring'] }) kind!: string;
  @ApiProperty({ enum: ['open', 'resolved'] }) state!: string;
  @ApiProperty(uuidNull) bookingId!: string | null;
  @ApiProperty(uuidNull) sessionId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Action that resolved the case' }) resolution!: string | null;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty(iso) createdAt!: string;
  @ApiProperty(isoNull) resolvedAt!: string | null;
}

export class AttentionCasePageDto {
  @ApiProperty({ type: () => [AttentionCaseDto] }) items!: AttentionCaseDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class LiveFloorAllocationDto {
  @ApiProperty(uuidP) allocationId!: string;
  @ApiProperty(uuidNull) bookingId!: string | null;
  @ApiProperty(uuidNull) maintenanceId!: string | null;
  @ApiProperty({ type: String, description: 'Booking state, or `maintenance` for a maintenance window' }) state!: string;
  @ApiProperty(iso) startAt!: string;
  @ApiProperty(iso) endAt!: string;
}

export class LiveSessionDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(uuidP) bookingId!: string;
  @ApiProperty(isoNull) actualStartAt!: string | null;
}

export class LiveFloorStationDto {
  @ApiProperty(uuidP) stationId!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: Boolean }) active!: boolean;
  @ApiProperty({ type: () => LiveFloorAllocationDto, nullable: true, description: 'Physical allocation covering the instant' }) allocation!: LiveFloorAllocationDto | null;
  @ApiProperty({ type: () => LiveFloorAllocationDto, nullable: true, description: 'Next upcoming allocation' }) next!: LiveFloorAllocationDto | null;
  @ApiProperty({ type: () => LiveSessionDto, nullable: true, description: 'Running session on this station, shown separately from the allocation' }) session!: LiveSessionDto | null;
}

export class LiveFloorDto {
  @ApiProperty(iso) at!: string;
  @ApiProperty({ type: Number, description: 'Show-up grace in minutes: how long after the booked start a customer may arrive before the allocation is released' }) showupGraceMinutes!: number;
  @ApiProperty({ type: () => [LiveFloorStationDto] }) stations!: LiveFloorStationDto[];
  @ApiProperty({ type: () => [LiveSessionDto] }) liveSessions!: LiveSessionDto[];
  @ApiProperty({ type: () => [AttentionCaseDto], description: 'Open attention cases, separate from allocation and sessions' }) attention!: AttentionCaseDto[];
}

// ---------------------------------------------------------------- sessions

export class SessionDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ enum: ['live', 'completed'] }) state!: string;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty(uuidP) bookingId!: string;
  @ApiProperty({ type: String }) bookingReference!: string;
  @ApiProperty(uuidP) customerId!: string;
  @ApiProperty(uuidP) stationId!: string;
  @ApiProperty({ type: String }) stationLabel!: string;
  @ApiProperty({ type: () => IntervalDto, description: 'Booked interval (current, after shifts and adjustments)' }) scheduled!: IntervalDto;
  @ApiProperty(isoNull) actualArrivalAt!: string | null;
  @ApiProperty(isoNull) actualStartAt!: string | null;
  @ApiProperty(isoNull) actualEndAt!: string | null;
  @ApiProperty({ type: () => MoneyDto, nullable: true, description: 'Unpaid balance of a live session; null when nothing is owed or the session is completed' }) due!: MoneyDto | null;
  @ApiProperty(iso) createdAt!: string;
  @ApiProperty(iso) updatedAt!: string;
}

export class SessionPageDto {
  @ApiProperty({ type: () => [SessionDto] }) items!: SessionDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

// ---------------------------------------------------------------- memberships

export const MEMBERSHIP_STATES = ['upcoming', 'active', 'expired', 'cancelled', 'pending_payment'];

export class CustomerMembershipDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty(uuidP) customerId!: string;
  @ApiProperty(uuidNull) planId!: string | null;
  @ApiProperty({ type: String, nullable: true }) planName!: string | null;
  @ApiProperty(uuidP) planVersionId!: string;
  @ApiProperty({ type: Number, nullable: true }) versionNo!: number | null;
  @ApiProperty({ type: String, pattern: '^\\d+$', description: 'Plan price in minor units at the purchased version' }) priceMinor!: string;
  @ApiProperty({ type: String, example: 'INR' }) priceCurrency!: string;
  @ApiProperty({ type: Boolean }) isDefaultPlan!: boolean;
  @ApiProperty({ enum: MEMBERSHIP_STATES, description: 'Derived from the stored state and the current time' }) state!: string;
  @ApiProperty({ enum: MEMBERSHIP_STATES }) storedState!: string;
  @ApiProperty(iso) startsAt!: string;
  @ApiProperty(isoNull) endsAt!: string | null;
  @ApiProperty(uuidNull) renewalConsentId!: string | null;
  @ApiProperty(iso) createdAt!: string;
  @ApiProperty(iso) updatedAt!: string;
}

export class CustomerMembershipPageDto {
  @ApiProperty({ type: () => [CustomerMembershipDto] }) items!: CustomerMembershipDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class MembershipPlanSnapshotDto {
  @ApiProperty(uuidP) planId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(uuidP) planVersionId!: string;
  @ApiProperty({ type: Number }) versionNo!: number;
  @ApiProperty({ type: String, pattern: '^\\d+$' }) priceMinor!: string;
  @ApiProperty({ type: Number, nullable: true }) validityDays!: number | null;
  @ApiProperty({ type: Boolean }) stackable!: boolean;
  @ApiProperty({ type: Number }) priority!: number;
  @ApiProperty(iso) effectiveAt!: string;
  @ApiProperty({ type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Rules of the purchased (immutable) plan version: id, ruleKind, priority, predicate, effect, enabled' }) rules!: Record<string, unknown>[];
}

export class MembershipBenefitWindowDto {
  @ApiProperty(uuidP) ruleId!: string;
  @ApiProperty({ type: String }) ruleKind!: string;
  @ApiProperty(iso) windowStart!: string;
  @ApiProperty(iso) windowEnd!: string;
  @ApiProperty({ type: Number, description: 'Paid minutes counted in this window' }) paidMinutes!: number;
}

export class MembershipIncludedUsageDto {
  @ApiProperty(uuidP) ruleId!: string;
  @ApiProperty({ enum: ['minutes', 'sessions'] }) unit!: string;
  @ApiProperty({ type: Number, description: 'Held by bookings that have not ended yet' }) reserved!: number;
  @ApiProperty({ type: Number, description: 'Consumed at session completion or forfeited by a confirmed no-show' }) used!: number;
}

export class MembershipBenefitUsageDto {
  @ApiProperty({ type: () => [MembershipBenefitWindowDto], description: 'Progress windows recorded for this term (earn-type rules)' }) windows!: MembershipBenefitWindowDto[];
  @ApiProperty({ type: Number, description: 'Sum of paid minutes across the windows' }) paidMinutesTotal!: number;
  @ApiProperty({ type: () => [MembershipIncludedUsageDto], description: 'Included minutes and sessions of this term per rule (U-5 default semantics)' }) included!: MembershipIncludedUsageDto[];
}

export class RenewalConsentDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(uuidP) customerId!: string;
  @ApiProperty({ type: String }) providerMandateId!: string;
  @ApiProperty({ type: String }) scope!: string;
  @ApiProperty(iso) consentAt!: string;
  @ApiProperty(isoNull) revokedAt!: string | null;
  @ApiProperty({ type: String }) evidenceRef!: string;
}

export class MembershipDetailDto extends CustomerMembershipDto {
  @ApiProperty({ type: String }) customerName!: string;
  @ApiProperty({ type: () => MembershipPlanSnapshotDto }) plan!: MembershipPlanSnapshotDto;
  @ApiProperty({ type: () => MembershipBenefitUsageDto }) benefitUsage!: MembershipBenefitUsageDto;
  @ApiProperty({ type: () => RenewalConsentDto, nullable: true, description: 'Active autopay consent, or null (no consent means no automatic charge)' }) autopayConsent!: RenewalConsentDto | null;
}

export class MembershipListItemDto extends CustomerMembershipDto {
  @ApiProperty({ type: String }) customerName!: string;
}

export class MembershipListPageDto {
  @ApiProperty({ type: () => [MembershipListItemDto] }) items!: MembershipListItemDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

// ---------------------------------------------------------------- audit

export class AuditEventDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(uuidNull) orgId!: string | null;
  @ApiProperty(uuidNull) venueId!: string | null;
  @ApiProperty(uuidNull) actorUserId!: string | null;
  @ApiProperty({ type: String, nullable: true }) actorLabel!: string | null;
  @ApiProperty({ type: String, example: 'booking.shifted' }) action!: string;
  @ApiProperty({ type: String, example: 'booking' }) entityType!: string;
  @ApiProperty({ type: String, nullable: true }) entityId!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'Redacted state before the change' }) beforeRedacted!: Record<string, unknown> | null;
  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'Redacted state after the change' }) afterRedacted!: Record<string, unknown> | null;
  @ApiProperty({ type: String, nullable: true }) correlationId!: string | null;
  @ApiProperty(iso) occurredAt!: string;
}

export class AuditPageDto {
  @ApiProperty({ type: () => [AuditEventDto] }) items!: AuditEventDto[];
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'ISO timestamp to pass as `cursor`; null on last page' }) nextCursor!: string | null;
}
