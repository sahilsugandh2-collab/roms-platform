import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { serialize } from '../serialize';

/**
 * Wraps every successful JSON response in `{ data }` unless the handler returns
 * an explicit `{ data, meta }` envelope (paginated lists) or writes the response itself.
 */
@Injectable()
export class TransformInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse();
    return next.handle().pipe(
      map((value) => {
        if (res?.headersSent) return value;
        if (value === undefined) return value;
        if (Buffer.isBuffer(value)) return value;
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const keys = Object.keys(value as Record<string, unknown>);
          const isEnvelope = keys.length === 2 && keys.includes('data') && keys.includes('meta');
          if (isEnvelope) return { data: serialize((value as any).data), meta: (value as any).meta };
        }
        return { data: serialize(value) };
      }),
    );
  }
}
