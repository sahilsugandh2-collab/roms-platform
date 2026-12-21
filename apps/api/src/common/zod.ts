import { ZodError, ZodType } from 'zod';
import { badRequest } from './errors';

/** Validate untrusted input with a Zod schema; throws a structured 400 on failure. */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
    const first = details[0];
    badRequest(first ? `${first.path === '(root)' ? '' : first.path + ': '}${first.message}` : 'Validation failed', 'VALIDATION_ERROR', details);
  }
  return result.data;
}

export { ZodError };
