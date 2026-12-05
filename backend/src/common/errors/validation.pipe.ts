import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { AppException } from './app-exception';
import type { FieldError } from './catalog';

function flatten(errors: ValidationError[], parent = ''): FieldError[] {
  return errors.flatMap((e) => {
    const path = parent ? `${parent}.${e.property}` : e.property;
    const own = Object.entries(e.constraints ?? {}).map(([code, message]) => ({ path, message, code }));
    return [...own, ...flatten(e.children ?? [], path)];
  });
}

/** Whitelist-only validation (prevents mass assignment) with machine-readable field errors. */
export const createValidationPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new AppException('INVALID_INPUT', 'Request validation failed', { fieldErrors: flatten(errors) }),
  });
