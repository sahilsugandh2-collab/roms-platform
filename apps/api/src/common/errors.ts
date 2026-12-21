import { BadRequestException, ConflictException, ForbiddenException, HttpException, NotFoundException, UnauthorizedException } from '@nestjs/common';

export function badRequest(message: string, code = 'BAD_REQUEST', details?: unknown): never {
  throw new BadRequestException({ code, message, details });
}
export function unauthorized(message = 'Authentication required', code = 'UNAUTHORIZED', details?: unknown): never {
  throw new UnauthorizedException({ code, message, details });
}
export function forbidden(message = 'You do not have permission to perform this action', code = 'FORBIDDEN', details?: unknown): never {
  throw new ForbiddenException({ code, message, details });
}
export function notFound(message = 'Resource not found', code = 'NOT_FOUND'): never {
  throw new NotFoundException({ code, message });
}
export function conflict(message: string, code = 'CONFLICT', details?: unknown): never {
  throw new ConflictException({ code, message, details });
}
export function unprocessable(message: string, code = 'UNPROCESSABLE', details?: unknown): never {
  throw new HttpException({ code, message, details }, 422);
}
export function tooManyRequests(message = 'Too many requests. Please try again later.', code = 'RATE_LIMITED'): never {
  throw new HttpException({ code, message }, 429);
}
