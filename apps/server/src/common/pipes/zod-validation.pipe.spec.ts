import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  CreateFamilyRequestSchema,
  RegisterRequestSchema,
} from '@eatzy/shared';
import { ZodValidationPipe } from './zod-validation.pipe';
import { AppException } from '../app-exception';

const VALID_PASSWORD = 'a-strong-password';
const meta = { type: 'body' as const };

describe('ZodValidationPipe', () => {
  it('returns parsed data on success', () => {
    const pipe = new ZodValidationPipe(RegisterRequestSchema);
    const out = pipe.transform(
      { email: 'A@B.com', password: VALID_PASSWORD },
      meta,
    );
    expect(out.email).toBe('A@B.com');
  });

  it('throws E1001 with field issues on failure', () => {
    const pipe = new ZodValidationPipe(RegisterRequestSchema);
    try {
      pipe.transform({ email: 'not-an-email', password: 'short' }, meta);
    } catch (err) {
      expect(err).toBeInstanceOf(AppException);
      const ex = err as AppException;
      expect(ex.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      const issues = (ex.details as { issues: { path: string }[] }).issues;
      expect(issues.map((i) => i.path)).toContain('email');
      expect(issues.map((i) => i.path)).toContain('password');
      return;
    }
    throw new Error('expected validation failure');
  });

  it('applies schema defaults', () => {
    const pipe = new ZodValidationPipe(CreateFamilyRequestSchema);
    expect(pipe.transform({ name: '  我家  ' }, meta).name).toBe('我家');
  });

  it('rejects a missing body', () => {
    const pipe = new ZodValidationPipe(CreateFamilyRequestSchema);
    expect(() => pipe.transform(undefined, meta)).toThrow(AppException);
  });
});
