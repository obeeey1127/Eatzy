import { HttpException, HttpStatus } from '@nestjs/common';
import {
  ERROR_HTTP_STATUS,
  ERROR_MESSAGES,
  type ErrorCode,
} from '@eatzy/shared';

/**
 * 业务异常统一载体。
 * 携带 `code`（E0001…E5003）与可选 `details`，由 ApiExceptionFilter 序列化为
 * `{ code, message, details }` 错误信封（docs/03 §8.1）。
 */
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
