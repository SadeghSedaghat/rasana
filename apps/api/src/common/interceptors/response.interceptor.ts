import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, map } from 'rxjs';
import { RAW_RESPONSE } from '../decorators/raw-response.decorator';

/**
 * Recursively converts BigInt values (money columns) to decimal strings. JSON has no BigInt type and
 * string-encoding avoids precision loss above Number.MAX_SAFE_INTEGER.
 */
export function serializeBigInt<T>(value: T): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => serializeBigInt(v));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = serializeBigInt(v);
  return out;
}

export interface Paginated<T> {
  items: T[];
  meta: { page: number; perPage: number; total: number; totalPages: number };
}

/**
 * Wraps successful responses in the standard envelope:
 *   { success: true, data, meta? }
 * Paginated service results ({ items, meta }) are flattened into data + meta.
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const raw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE, [context.getHandler(), context.getClass()]);
    if (raw) return next.handle();
    return next.handle().pipe(
      map((result) => {
        if (result && typeof result === 'object' && 'items' in result && 'meta' in result && Object.keys(result).length === 2) {
          const { items, meta } = result as Paginated<unknown>;
          return serializeBigInt({ success: true, data: items, meta });
        }
        return serializeBigInt({ success: true, data: result === undefined ? null : result });
      }),
    );
  }
}
