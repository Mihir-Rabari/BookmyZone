import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppException } from './app-exception';
import { ERROR_CATALOG, type ErrorCode, type ErrorEnvelope, type FieldError } from './catalog';

const STATUS_FALLBACK: Record<number, ErrorCode> = {
  400: 'INVALID_INPUT',
  401: 'AUTH_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'VERSION_CONFLICT',
  413: 'INVALID_INPUT',
  422: 'INVALID_INPUT',
  429: 'RATE_LIMITED',
  501: 'NOT_IMPLEMENTED',
  503: 'DEPENDENCY_UNAVAILABLE',
};

/** Maps every thrown value to the stable error envelope. Unknown errors never leak internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request & { id?: string | number }>();
    const correlationId = String(req.id ?? req.header('x-correlation-id') ?? 'unknown');

    let code: ErrorCode = 'INTERNAL_ERROR';
    let message = 'Unexpected error. Quote the correlation id when reporting.';
    let fieldErrors: FieldError[] | undefined;
    let details: Record<string, unknown> | undefined;
    let status: number = ERROR_CATALOG.INTERNAL_ERROR;

    if (exception instanceof AppException) {
      code = exception.code;
      status = ERROR_CATALOG[code];
      message = exception.message;
      fieldErrors = exception.extra.fieldErrors;
      details = exception.extra.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_FALLBACK[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT');
      const body = exception.getResponse();
      if (status < 500) {
        if (typeof body === 'string') message = body;
        else if (body && typeof body === 'object') {
          const b = body as { message?: unknown };
          if (Array.isArray(b.message)) {
            message = 'Request validation failed';
            fieldErrors = (b.message as unknown[]).map((m) => ({ path: '', message: String(m) }));
          } else if (typeof b.message === 'string') message = b.message;
        }
      }
    } else {
      this.logger.error({ err: exception, correlationId }, 'Unhandled exception');
    }

    const envelope: ErrorEnvelope = { code, message, correlationId };
    if (fieldErrors?.length) envelope.fieldErrors = fieldErrors;
    if (details) envelope.details = details;
    if (res.headersSent) return;
    res.status(status).json(envelope);
  }
}
