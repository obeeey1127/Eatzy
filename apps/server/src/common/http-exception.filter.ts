import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiErrorResponse,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  ErrorCode,
} from '@eatzy/shared';
import type { Response } from 'express';

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message?: string,
    details?: Record<string, unknown>,
  ) {
    const resolvedMessage = message ?? ERROR_MESSAGES[code];
    const status = ERROR_HTTP_STATUS[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
    super({ code, message: resolvedMessage, details }, status);
    this.code = code;
    this.details = details;
  }
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof AppException) {
      const payload: ApiErrorResponse = {
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
      };
      response.status(exception.getStatus()).json(payload);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code: ErrorCode =
        status === HttpStatus.UNAUTHORIZED
          ? ERROR_CODES.AUTH_UNAUTHORIZED
          : status === HttpStatus.FORBIDDEN
            ? ERROR_CODES.FAMILY_NOT_MEMBER
            : status === HttpStatus.TOO_MANY_REQUESTS
              ? ERROR_CODES.RATE_LIMITED
              : status >= 500
                ? ERROR_CODES.INTERNAL_ERROR
                : ERROR_CODES.VALIDATION_FAILED;
      const body = exception.getResponse();
      const message =
        typeof body === 'string'
          ? body
          : typeof body === 'object' && body !== null && 'message' in body
            ? String((body as { message: unknown }).message)
            : ERROR_MESSAGES[code];
      const payload: ApiErrorResponse = { code, message };
      response.status(status).json(payload);
      return;
    }

    const payload: ApiErrorResponse = {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: ERROR_MESSAGES[ERROR_CODES.INTERNAL_ERROR],
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(payload);
  }
}
