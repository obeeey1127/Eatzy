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
  ERROR_MESSAGES,
  ErrorCode,
} from '@eatzy/shared';
import type { Response } from 'express';
import { AppException } from './app-exception';

export { AppException } from './app-exception';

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
