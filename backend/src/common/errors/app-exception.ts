import { HttpException } from '@nestjs/common';
import { ERROR_CATALOG, type ErrorCode, type FieldError } from './catalog';

/** Domain/HTTP error carrying a stable catalog code. `details` must be safe to disclose. */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly extra: { fieldErrors?: FieldError[]; details?: Record<string, unknown> } = {},
  ) {
    super({ code, message }, ERROR_CATALOG[code]);
  }
}
