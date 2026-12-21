import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred. Please try again.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_CODES[status] || 'ERROR';
      const resp = exception.getResponse();
      if (typeof resp === 'string') {
        message = resp;
      } else if (resp && typeof resp === 'object') {
        const r = resp as Record<string, any>;
        if (typeof r.code === 'string') code = r.code;
        if (typeof r.message === 'string') message = r.message;
        else if (Array.isArray(r.message)) message = r.message.join('; ');
        else if (status >= 500) message = 'An unexpected error occurred.';
        if (r.details !== undefined) details = r.details;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = 409;
        code = 'DUPLICATE_RECORD';
        message = 'A record with the same unique details already exists';
        details = exception.meta?.target;
      } else if (exception.code === 'P2025') {
        status = 404;
        code = 'NOT_FOUND';
        message = 'The requested record was not found';
      } else if (exception.code === 'P2003') {
        status = 409;
        code = 'REFERENCE_CONFLICT';
        message = 'This record is referenced by other data and cannot be changed';
      } else {
        status = 400;
        code = 'DATABASE_ERROR';
        message = 'The database rejected the request';
        this.logger.error(`Prisma ${exception.code}: ${exception.message}`);
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Invalid data supplied';
      this.logger.error(exception.message);
    } else {
      this.logger.error(exception instanceof Error ? `${exception.message}\n${exception.stack}` : String(exception));
    }

    if (status === 500 || status === HttpStatus.INTERNAL_SERVER_ERROR) {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred. Please try again.' } });
      return;
    }
    const error: Record<string, unknown> = { code, message };
    if (details !== undefined) error.details = details;
    res.status(status).json({ error });
  }
}
