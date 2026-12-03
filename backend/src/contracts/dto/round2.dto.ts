import { ApiProperty } from '@nestjs/swagger';
import { MoneyDto } from './response.dto';

/** Response models for round 2 endpoints: autopay status and persisted daily report runs. */

const iso = { type: String, format: 'date-time' } as const;
const isoNull = { type: String, format: 'date-time', nullable: true } as const;
const uuidP = { type: String, format: 'uuid' } as const;
const uuidNull = { type: String, format: 'uuid', nullable: true } as const;

export class AutopayChargeDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(uuidP) customerId!: string;
  @ApiProperty({ ...uuidP, description: 'The paid term being renewed' }) sourceMembershipId!: string;
  @ApiProperty({ ...uuidNull, description: 'The renewal term (pending_payment until the charge is captured)' }) newMembershipId!: string | null;
  @ApiProperty(uuidP) consentId!: string;
  @ApiProperty({ ...iso, description: 'End of the source term; with the source membership it is the idempotency key of the renewal' }) periodStart!: string;
  @ApiProperty({ type: () => MoneyDto }) amount!: MoneyDto;
  @ApiProperty({ enum: ['requested', 'charging', 'succeeded', 'failed', 'skipped'] }) state!: string;
  @ApiProperty(uuidNull) paymentOrderId!: string | null;
  @ApiProperty(uuidNull) paymentId!: string | null;
  @ApiProperty({ type: Number }) attempts!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Why the charge failed or was skipped' }) failureReason!: string | null;
  @ApiProperty({ type: Number }) version!: number;
  @ApiProperty(iso) createdAt!: string;
  @ApiProperty(iso) updatedAt!: string;
}

export class AutopayConsentStateDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(isoNull) revokedAt!: string | null;
}

export class MembershipAutopayDto {
  @ApiProperty(uuidP) membershipId!: string;
  @ApiProperty({ type: Boolean, description: 'True while a non-revoked consent is attached' }) autopayActive!: boolean;
  @ApiProperty({ type: () => AutopayConsentStateDto, nullable: true }) consent!: AutopayConsentStateDto | null;
  @ApiProperty({ type: () => [AutopayChargeDto] }) items!: AutopayChargeDto[];
}

export class ReportRunDto {
  @ApiProperty(uuidP) id!: string;
  @ApiProperty(uuidP) venueId!: string;
  @ApiProperty({ enum: ['daily_summary'] }) reportType!: string;
  @ApiProperty({ type: String, format: 'date', description: 'Venue-local business date' }) businessDate!: string;
  @ApiProperty({ type: Number, description: 'Starts at 1; a later revision exists when data changed after the day closed' }) revision!: number;
  @ApiProperty({ enum: ['queued', 'running', 'succeeded', 'failed'] }) status!: string;
  @ApiProperty({ type: String, nullable: true, description: 'SHA-256 of the canonical report content' }) checksum!: string | null;
  @ApiProperty({ type: Number, nullable: true }) rowCount!: number | null;
  @ApiProperty(iso) createdAt!: string;
}

export class ReportRunPageDto {
  @ApiProperty({ type: () => [ReportRunDto] }) items!: ReportRunDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class ReportRunDetailDto extends ReportRunDto {
  @ApiProperty({ type: Number, description: 'Highest revision stored for this venue and business date' }) latestRevision!: number;
  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'Stored report: reportType, businessDate, timezone, currency and sections sales, bookings, occupancy, loyalty, cash' }) content!: Record<string, unknown> | null;
}
