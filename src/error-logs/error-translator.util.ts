import { HttpException, HttpStatus } from '@nestjs/common';

export interface TranslatedError {
  statusCode: number;
  errorName: string;
  errorCode: string;
  adminMessage: string;
  technicalMessage: string;
  severity: 'CRITICAL' | 'ERROR' | 'WARN';
  preservePayload?: Record<string, any>;
}

const PG_ERROR_MESSAGES: Record<
  string,
  { status: number; buildMessage: (err: any) => string }
> = {
  '23505': {
    status: HttpStatus.CONFLICT,
    buildMessage: (err) => {
      const detail = String(err?.detail || '');
      const match = detail.match(/\(([^)]+)\)=/);
      const field = match?.[1] ? match[1].replace(/_/g, ' ') : 'value';
      return `A record with this ${field} already exists. Please use a different ${field}.`;
    },
  },
  '23502': {
    status: HttpStatus.BAD_REQUEST,
    buildMessage: (err) => {
      const column = err?.column ? String(err.column).replace(/_/g, ' ') : 'field';
      return `A required field (${column}) is missing. Please fill it in and try again.`;
    },
  },
  '23503': {
    status: HttpStatus.BAD_REQUEST,
    buildMessage: () =>
      'This action cannot be completed because a referenced item does not exist or is still linked to other records.',
  },
  '22P02': {
    status: HttpStatus.BAD_REQUEST,
    buildMessage: () =>
      'One of the provided values has an invalid format (such as an invalid ID or number). Please check your input.',
  },
  '22001': {
    status: HttpStatus.BAD_REQUEST,
    buildMessage: () =>
      'One of the entered text values exceeds the maximum allowed length. Please shorten it and try again.',
  },
  '42P01': {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    buildMessage: () =>
      'A database table mismatch occurred on the server. The technical team has been notified.',
  },
  '42703': {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    buildMessage: () =>
      'A database column mismatch occurred on the server. The technical team has been notified.',
  },
  '08006': {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    buildMessage: () =>
      'Unable to connect to the database right now. Please try again in a moment.',
  },
};

function extractPgError(exception: any): any | null {
  if (exception?.code && PG_ERROR_MESSAGES[String(exception.code)]) {
    return exception;
  }
  if (exception?.cause?.code && PG_ERROR_MESSAGES[String(exception.cause.code)]) {
    return exception.cause;
  }
  return null;
}

function formatValidationMessages(rawMessage: unknown): string {
  if (Array.isArray(rawMessage)) {
    const cleaned = rawMessage
      .map((m) => String(m).trim())
      .filter(Boolean)
      .map((m) => (m.endsWith('.') ? m : `${m}.`));
    return cleaned.length > 0
      ? cleaned.join(' ')
      : 'Please check the highlighted form fields and try again.';
  }
  if (typeof rawMessage === 'string' && rawMessage.trim()) {
    return rawMessage.trim();
  }
  return 'Invalid request data. Please check your inputs and try again.';
}

/**
 * Translates any NestJS, PostgreSQL, Multer, S3/R2, or runtime exception into:
 * 1. A clear, human-readable `adminMessage` for the UI toast
 * 2. Full `technicalMessage` + `errorCode` for the developer error log viewer
 */
export function translateException(
  exception: unknown,
  errorId: string,
): TranslatedError {
  const err = exception as any;

  // 1. NestJS HttpException (ValidationPipe, BadRequest, Conflict, Forbidden, NotFound, etc.)
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    const response = exception.getResponse();
    const responseObj =
      typeof response === 'object' && response !== null
        ? (response as Record<string, any>)
        : null;

    const rawMsg = responseObj?.message ?? response ?? exception.message;
    const technicalMessage = Array.isArray(rawMsg)
      ? rawMsg.join(' | ')
      : String(rawMsg || exception.message);

    let adminMessage: string;
    if (statusCode >= 500) {
      adminMessage = `Something went wrong on our server. Please try again or share Reference ID ${errorId} with support.`;
    } else if (statusCode === HttpStatus.BAD_REQUEST) {
      adminMessage = formatValidationMessages(rawMsg);
    } else if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
      adminMessage =
        'The uploaded files are too large for the server. Please reduce image sizes or upload fewer files at once.';
    } else {
      adminMessage = Array.isArray(rawMsg)
        ? formatValidationMessages(rawMsg)
        : String(rawMsg || 'Request could not be completed.');
    }

    return {
      statusCode,
      errorName: responseObj?.error || exception.name || 'HttpException',
      errorCode: responseObj?.error || exception.name || `HTTP_${statusCode}`,
      adminMessage,
      technicalMessage,
      severity: statusCode >= 500 ? 'CRITICAL' : 'WARN',
      // Preserve structured domain fields like ACCOUNT_SUSPENDED user metadata
      preservePayload: responseObj?.error === 'ACCOUNT_SUSPENDED' ? responseObj : undefined,
    };
  }

  // 2. PostgreSQL / Drizzle database errors
  const pgErr = extractPgError(err);
  if (pgErr) {
    const code = String(pgErr.code);
    const rule = PG_ERROR_MESSAGES[code];
    const technicalParts = [
      `PG[${code}]: ${pgErr.message || err?.message || 'Database error'}`,
      pgErr.detail ? `Detail: ${pgErr.detail}` : null,
      pgErr.table ? `Table: ${pgErr.table}` : null,
      pgErr.column ? `Column: ${pgErr.column}` : null,
      pgErr.constraint ? `Constraint: ${pgErr.constraint}` : null,
    ].filter(Boolean);

    return {
      statusCode: rule.status,
      errorName: rule.status >= 500 ? 'Internal Server Error' : 'Database Error',
      errorCode: `PG_${code}`,
      adminMessage: rule.buildMessage(pgErr),
      technicalMessage: technicalParts.join(' | '),
      severity: rule.status >= 500 ? 'CRITICAL' : 'ERROR',
    };
  }

  // 3. Multer upload errors
  if (err?.name === 'MulterError' || String(err?.code || '').startsWith('LIMIT_')) {
    const code = String(err?.code || 'MULTER_ERROR');
    const adminMessage =
      code === 'LIMIT_FILE_SIZE'
        ? 'One of the uploaded files is too large. Please choose a smaller file.'
        : code === 'LIMIT_FILE_COUNT'
          ? 'Too many files were uploaded at once. Please upload fewer files.'
          : 'File upload failed. Please check the selected file and try again.';

    return {
      statusCode: HttpStatus.BAD_REQUEST,
      errorName: 'File Upload Error',
      errorCode: code,
      adminMessage,
      technicalMessage: `MulterError[${code}]: ${err?.message || 'Upload failed'}`,
      severity: 'WARN',
    };
  }

  // 4. Network / Connection errors
  const errCode = String(err?.code || '');
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET'].includes(errCode)) {
    return {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      errorName: 'Service Unavailable',
      errorCode: errCode,
      adminMessage:
        'A required backend service is temporarily unreachable. Please try again in a moment.',
      technicalMessage: `${errCode}: ${err?.message || 'Network failure'}`,
      severity: 'CRITICAL',
    };
  }

  // 5. Fallback for any unhandled runtime / TypeError / S3 / unknown error
  const rawMessage = err?.message || String(exception || 'Unknown server error');
  return {
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    errorName: 'Internal Server Error',
    errorCode: err?.name || err?.Code || 'UNHANDLED_EXCEPTION',
    adminMessage: `An unexpected server error occurred. Please try again or share Reference ID ${errorId} with support.`,
    technicalMessage: `${err?.name || 'Error'}: ${rawMessage}`,
    severity: 'CRITICAL',
  };
}
