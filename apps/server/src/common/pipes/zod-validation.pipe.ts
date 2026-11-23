import {
  ArgumentMetadata,
  Injectable,
  PipeTransform,
} from '@nestjs/common';
import { ERROR_CODES } from '@eatzy/shared';
import type { ZodTypeAny, z } from 'zod';
import { AppException } from '../app-exception';

/**
 * 通用 Zod 校验管道。
 *
 * 用法：
 *   `@Body(new ZodValidationPipe(RegisterRequestSchema)) body: RegisterRequest`
 *   `@Query(new ZodValidationPipe(ListQuerySchema)) query: ...`
 *
 * 校验失败统一抛 `E1001`，并把 zod 的字段级问题放进 `details.issues`，
 * 便于客户端做字段级提示。
 */
@Injectable()
export class ZodValidationPipe<T extends ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      }));
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        issues[0]?.message ?? '请求参数有误',
        { issues },
      );
    }
    return result.data;
  }
}

/** 便捷工厂，保持装饰器写法简洁。 */
export function zodPipe<T extends ZodTypeAny>(schema: T): ZodValidationPipe<T> {
  return new ZodValidationPipe(schema);
}
