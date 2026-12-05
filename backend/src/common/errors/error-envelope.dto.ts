import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ERROR_CATALOG } from './catalog';

export class FieldErrorDto {
  @ApiProperty({ example: 'durationMinutes' }) path!: string;
  @ApiProperty({ example: 'must be a positive integer' }) message!: string;
  @ApiPropertyOptional() code?: string;
}

/** Stable error envelope for every non-2xx response. */
export class ErrorEnvelopeDto {
  @ApiProperty({ enum: Object.keys(ERROR_CATALOG), example: 'STATION_CONFLICT' }) code!: string;
  @ApiProperty({ example: 'Station is not available for the requested interval' }) message!: string;
  @ApiPropertyOptional({ type: [FieldErrorDto] }) fieldErrors?: FieldErrorDto[];
  @ApiProperty({ description: 'Quote this when reporting a problem' }) correlationId!: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'Safe, non-sensitive details only' }) details?: Record<string, unknown>;
}
