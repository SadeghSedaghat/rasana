import { HttpException, HttpStatus } from '@nestjs/common';

/** Domain-level exception carrying a stable machine-readable code. */
export class AppException extends HttpException {
  constructor(
    public readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.BAD_REQUEST,
    public readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }

  static badRequest(code: string, message: string, details?: unknown): AppException {
    return new AppException(code, message, HttpStatus.BAD_REQUEST, details);
  }
  static unauthorized(code: string, message: string): AppException {
    return new AppException(code, message, HttpStatus.UNAUTHORIZED);
  }
  static forbidden(code = 'FORBIDDEN', message = 'You do not have permission to perform this action'): AppException {
    return new AppException(code, message, HttpStatus.FORBIDDEN);
  }
  static notFound(code = 'NOT_FOUND', message = 'Resource not found'): AppException {
    return new AppException(code, message, HttpStatus.NOT_FOUND);
  }
  static conflict(code: string, message: string, details?: unknown): AppException {
    return new AppException(code, message, HttpStatus.CONFLICT, details);
  }
  static unprocessable(code: string, message: string, details?: unknown): AppException {
    return new AppException(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
  }
  static tooMany(code = 'TOO_MANY_REQUESTS', message = 'Too many requests'): AppException {
    return new AppException(code, message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
