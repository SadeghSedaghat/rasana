export * from './permissions';
export * from './order-state';
export * from './integrations';
export * from './constants';
export * from './crypto';
export * from './utils';
export * from './basalam/basalam.adapter';

export interface PaginationMeta {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: PaginationMeta & Record<string, unknown>;
}

export interface ApiErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}
export * from './queues';
export * from './sync/engine';
