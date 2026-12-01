import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { ErrorLogsService } from './error-logs.service';
import { translateException } from './error-translator.util';
import { extractSafeHeaders, sanitizePayload } from './sanitizer.util';

/**
 * Global NestJS exception filter that:
 * 1. Translates every backend error into a clear, human-readable message for Admins/Clients
 * 2. Persists full technical diagnostics (stack trace, DB error codes, sanitized request & user context) for Developers
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly errorLogsService: ErrorLogsService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { user?: any; admin?: any }>();
    const res = ctx.getResponse<Response>();

    const errorId = `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;
    const translated = translateException(exception, errorId);

    const reqUser = req.admin || req.user || null;
    const stackTrace =
      exception instanceof Error ? exception.stack ?? null : null;

    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      req.ip ||
      null;

    // Non-blocking persistence so error responses are always fast
    void this.errorLogsService.recordError({
      errorId,
      statusCode: translated.statusCode,
      severity: translated.severity,
      method: req.method,
      path: req.originalUrl || req.url,
      errorCode: translated.errorCode,
      adminMessage: translated.adminMessage,
      technicalMessage: translated.technicalMessage,
      stackTrace,
      requestContext: {
        query: sanitizePayload(req.query) as Record<string, any>,
        params: sanitizePayload(req.params) as Record<string, any>,
        body: sanitizePayload(req.body),
        headers: extractSafeHeaders(req.headers as Record<string, unknown>),
      },
      userContext: {
        userId: reqUser?.id || reqUser?.sub || null,
        email: reqUser?.email || null,
        role: reqUser?.role || null,
        ip,
        userAgent: (req.headers['user-agent'] as string) || null,
        origin: (req.headers['origin'] as string) || null,
      },
    });

    if (translated.statusCode >= 500) {
      this.logger.error(
        `[${errorId}] ${req.method} ${req.originalUrl} -> ${translated.technicalMessage}`,
        stackTrace || undefined,
      );
    }

    if (translated.preservePayload) {
      res.status(translated.statusCode).json({
        ...translated.preservePayload,
        errorId,
      });
      return;
    }

    res.status(translated.statusCode).json({
      statusCode: translated.statusCode,
      error: translated.errorName,
      message: translated.adminMessage,
      errorId,
      timestamp: new Date().toISOString(),
      path: req.originalUrl || req.url,
    });
  }
}
