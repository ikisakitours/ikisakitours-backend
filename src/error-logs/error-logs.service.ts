import { Injectable, Inject, NotFoundException, Logger } from '@nestjs/common';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { and, count, desc, eq, gte, ilike, or, SQL } from 'drizzle-orm';
import * as schema from '../database/schema';
import { DRIZZLE_DB } from '../database/database.provider';

export interface RecordSystemErrorInput {
  errorId: string;
  statusCode: number;
  severity: 'CRITICAL' | 'ERROR' | 'WARN';
  method: string;
  path: string;
  errorCode: string;
  adminMessage: string;
  technicalMessage: string;
  stackTrace?: string | null;
  requestContext?: {
    query?: Record<string, any>;
    params?: Record<string, any>;
    body?: any;
    headers?: Record<string, any>;
  };
  userContext?: {
    userId?: string | null;
    email?: string | null;
    role?: string | null;
    ip?: string | null;
    userAgent?: string | null;
    origin?: string | null;
  };
}

export interface ListErrorLogsQuery {
  page?: number;
  limit?: number;
  severity?: string;
  statusCode?: number;
  method?: string;
  resolved?: string;
  search?: string;
}

@Injectable()
export class ErrorLogsService {
  private readonly logger = new Logger(ErrorLogsService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: PostgresJsDatabase<typeof schema>,
  ) {}

  /**
   * Persists a technical error log without ever throwing back to the caller.
   */
  async recordError(input: RecordSystemErrorInput): Promise<void> {
    try {
      await this.db.insert(schema.systemErrorLogs).values({
        errorId: input.errorId,
        statusCode: input.statusCode,
        severity: input.severity,
        method: input.method,
        path: input.path,
        errorCode: input.errorCode,
        adminMessage: input.adminMessage,
        technicalMessage: input.technicalMessage,
        stackTrace: input.stackTrace ?? null,
        requestContext: input.requestContext ?? null,
        userContext: input.userContext ?? null,
      });
    } catch (err: any) {
      this.logger.error(
        `Failed to persist system error log (${input.errorId}): ${err?.message}`,
      );
    }
  }

  /**
   * Lists technical error logs with filtering, pagination, and summary counters.
   */
  async findAll(query: ListErrorLogsQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const offset = (page - 1) * limit;

    const conditions: SQL[] = [];

    if (query.severity) {
      conditions.push(eq(schema.systemErrorLogs.severity, query.severity.toUpperCase()));
    }
    if (query.statusCode) {
      conditions.push(eq(schema.systemErrorLogs.statusCode, Number(query.statusCode)));
    }
    if (query.method) {
      conditions.push(eq(schema.systemErrorLogs.method, query.method.toUpperCase()));
    }
    if (query.resolved === 'true') {
      conditions.push(eq(schema.systemErrorLogs.resolved, true));
    } else if (query.resolved === 'false') {
      conditions.push(eq(schema.systemErrorLogs.resolved, false));
    }
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      const searchCond = or(
        ilike(schema.systemErrorLogs.errorId, pattern),
        ilike(schema.systemErrorLogs.path, pattern),
        ilike(schema.systemErrorLogs.technicalMessage, pattern),
        ilike(schema.systemErrorLogs.adminMessage, pattern),
        ilike(schema.systemErrorLogs.errorCode, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [
      rows,
      [{ total }],
      [{ totalAll }],
      [{ unresolvedCount }],
      [{ criticalCount }],
      [{ last24hCount }],
    ] = await Promise.all([
      this.db
        .select()
        .from(schema.systemErrorLogs)
        .where(whereClause)
        .orderBy(desc(schema.systemErrorLogs.createdAt))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(schema.systemErrorLogs)
        .where(whereClause),
      this.db.select({ totalAll: count() }).from(schema.systemErrorLogs),
      this.db
        .select({ unresolvedCount: count() })
        .from(schema.systemErrorLogs)
        .where(eq(schema.systemErrorLogs.resolved, false)),
      this.db
        .select({ criticalCount: count() })
        .from(schema.systemErrorLogs)
        .where(
          and(
            eq(schema.systemErrorLogs.severity, 'CRITICAL'),
            eq(schema.systemErrorLogs.resolved, false),
          ),
        ),
      this.db
        .select({ last24hCount: count() })
        .from(schema.systemErrorLogs)
        .where(gte(schema.systemErrorLogs.createdAt, since24h)),
    ]);

    return {
      data: rows,
      total: Number(total),
      page,
      limit,
      hasMore: offset + rows.length < Number(total),
      stats: {
        total: Number(totalAll),
        unresolved: Number(unresolvedCount),
        criticalUnresolved: Number(criticalCount),
        last24h: Number(last24hCount),
      },
    };
  }

  /**
   * Fetches full technical details for a single error log entry.
   */
  async findOne(id: string) {
    const [row] = await this.db
      .select()
      .from(schema.systemErrorLogs)
      .where(eq(schema.systemErrorLogs.id, id))
      .limit(1);

    if (!row) {
      throw new NotFoundException(`Error log "${id}" was not found.`);
    }

    return row;
  }

  /**
   * Marks an error log as resolved or unresolved.
   */
  async setResolved(id: string, resolved: boolean) {
    const [updated] = await this.db
      .update(schema.systemErrorLogs)
      .set({
        resolved,
        resolvedAt: resolved ? new Date() : null,
      })
      .where(eq(schema.systemErrorLogs.id, id))
      .returning();

    if (!updated) {
      throw new NotFoundException(`Error log "${id}" was not found.`);
    }

    return {
      success: true,
      message: resolved
        ? `Error ${updated.errorId} marked as resolved.`
        : `Error ${updated.errorId} reopened.`,
      data: updated,
    };
  }

  /**
   * Clears resolved logs (default) or all logs when `onlyResolved` is false.
   */
  async clearLogs(onlyResolved = true) {
    const deleted = onlyResolved
      ? await this.db
          .delete(schema.systemErrorLogs)
          .where(eq(schema.systemErrorLogs.resolved, true))
          .returning({ id: schema.systemErrorLogs.id })
      : await this.db
          .delete(schema.systemErrorLogs)
          .returning({ id: schema.systemErrorLogs.id });

    return {
      success: true,
      deletedCount: deleted.length,
      message: `Cleared ${deleted.length} ${onlyResolved ? 'resolved ' : ''}error log(s).`,
    };
  }
}
