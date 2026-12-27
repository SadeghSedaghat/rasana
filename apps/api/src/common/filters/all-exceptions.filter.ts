import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ApiErrorBody } from '@rasana/shared';
import { AppException } from '../utils/app-exception';

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION_ERROR',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * Centralized exception filter. Every error response has the same shape:
 * { success: false, error: { code, message, details?, requestId } }.
 * Internal details (stack traces, Prisma errors, SQL) are never leaked to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { requestId?: string }>();
    const requestId = req.requestId ?? randomUUID();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: unknown;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_CODES[status] ?? 'HTTP_ERROR';
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const b = body as { message?: string | string[]; error?: string; code?: string };
        if (Array.isArray(b.message)) {
          message = 'Validation failed';
          details = b.message;
          code = 'VALIDATION_ERROR';
          status = status === 400 ? 422 : status;
        } else if (typeof b.message === 'string') {
          message = b.message;
        }
        if (b.code && typeof b.code === 'string') code = b.code;
      }
      if (status === 413) message = 'Request payload is too large';
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = 409;
        code = 'CONFLICT';
        message = 'A record with the same unique value already exists';
      } else if (exception.code === 'P2025') {
        status = 404;
        code = 'NOT_FOUND';
        message = 'Resource not found';
      } else if (exception.code === 'P2003') {
        status = 409;
        code = 'CONFLICT';
        message = 'The operation conflicts with related records';
      } else {
        this.logger.error({ requestId, prismaCode: exception.code, path: req.path }, 'Unhandled Prisma error');
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = 400;
      code = 'BAD_REQUEST';
      message = 'Invalid request data';
    } else if (exception && typeof exception === 'object' && (exception as { type?: string }).type === 'entity.too.large') {
      status = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'Request payload is too large';
    } else if (exception instanceof SyntaxError && 'body' in exception) {
      status = 400;
      code = 'BAD_REQUEST';
      message = 'Malformed JSON body';
    }

    if (status >= 500) {
      const err = exception as Error;
      this.logger.error({ requestId, path: req.path, method: req.method, err: err?.message, stack: err?.stack?.split('\n').slice(0, 6).join('\n') }, 'Unhandled server error');
    }

    const body: ApiErrorBody = { success: false, error: { code, message, ...(details !== undefined ? { details } : {}), requestId } };
    if (!res.headersSent) res.status(status).json(body);
  }
}
