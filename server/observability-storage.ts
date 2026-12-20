import { db } from "./db";
import { estimateCostUsd } from "./ai/pricing";
import { notifyAIFailure } from "./ai/failure-alerts";
import type { ModelUsage } from "./ai/fallback";
import type { TrialRow } from "./ai/model-mix";

// numeric() columns round-trip as strings in Drizzle; match how the benchmark
// storage writes money so the two agree.
const money = (n: number | null | undefined) =>
  typeof n === "number" ? n.toFixed(6) : null;
import { sessions, aiLogs, events, errorLogs } from "@shared/schema";
import { eq, desc, gte, sql, and, count } from "drizzle-orm";

// Types for observability data
export interface SessionData {
  visitorId: string;
  userId?: string;
  userEmail?: string;
  userAgent: string;
  ip: string;
}

export interface AILogData {
  sessionId?: string;
  visitorId?: string;
  userId?: string;
  userEmail?: string;
  ip?: string;
  action: "generate-system" | "wire-components" | "iterate-design";
  prompt: string;
  systemVoltage: number;
  success: boolean;
  durationMs: number;
  iterations?: number;
  qualityScore?: number;
  componentCount?: number;
  wireCount?: number;
  errorMessage?: string;
  model?: string;
  provider?: string;
  modelUsage?: ModelUsage[];
  usageComplete?: boolean;
  aiRouting?: { primaryModel: string; usedFallback: boolean; primaryFailure?: string };
  /** Token usage as reported by the provider, when it reports any. */
  inputTokens?: number;
  outputTokens?: number;
  /** False only for BYOK calls, where the spend is the user's, not ours. */
  billedToPlatform?: boolean;
  response?: {
    review?: unknown;
    stopReason?: string;
    abortCause?: string;
    field?: string;
    attemptContext?: unknown;
    requirements?: unknown;
    requirementCheck?: unknown;
    runStatus?: unknown;
    components?: any[];
    wires?: any[];
    description?: string;
    recommendations?: string[];
  };
  // Enhanced debugging fields
  systemMessage?: string; // Full system prompt sent to AI
  userMessage?: string; // Full user message sent to AI
  rawResponse?: string; // Raw AI response before JSON extraction
  validationFeedback?: {
    score?: number;
    errors?: string[];
    warnings?: string[];
    wireSizingIssues?: string[];
    suggestions?: string[];
  };
  iterationHistory?: Array<{
    iteration: number;
    score: number;
    errorCount: number;
    warningCount: number;
    validationIssues?: any[];
    wireCalculations?: any[];
  }>;
}

export interface EventData {
  sessionId?: string;
  visitorId?: string;
  userId?: string;
  type: "page_view" | "action" | "export" | "save" | "load" | "feedback";
  name: string;
  metadata?: Record<string, any>;
}

export interface ErrorLogData {
  sessionId?: string;
  visitorId?: string;
  userId?: string;
  type: "api_error" | "ai_error" | "validation_error" | "client_error";
  endpoint?: string;
  message: string;
  stack?: string;
  metadata?: Record<string, any>;
}

export interface ObservabilityStats {
  totalSessions: number;
  uniqueVisitors: number;
  totalAIRequests: number;
  successfulAIRequests: number;
  failedAIRequests: number;
  totalEvents: number;
  totalErrors: number;
  averageAIDuration: number;
  averageQualityScore: number;
  sessionsToday: number;
  aiRequestsToday: number;
  sessionsLast7Days: number;
  aiRequestsLast7Days: number;
}

class ObservabilityStorage {
  private sessionCache = new Map<string, { id: string; lastActivity: Date }>();

  // Session management
  async getOrCreateSession(
    visitorId: string,
    userAgent: string,
    ip: string,
    userId?: string,
    userEmail?: string
  ): Promise<{ id: string }> {
    // Check cache first
    const cached = this.sessionCache.get(visitorId);
    if (cached) {
      const now = new Date();
      // Session timeout: 30 minutes
      if (now.getTime() - cached.lastActivity.getTime() < 30 * 60 * 1000) {
        // Update last activity
        await db.update(sessions)
          .set({ 
            lastActivity: now,
            userId: userId || undefined,
            userEmail: userEmail || undefined,
          })
          .where(eq(sessions.id, cached.id));
        
        cached.lastActivity = now;
        return { id: cached.id };
      }
    }

    // Create new session
    const [session] = await db.insert(sessions)
      .values({
        visitorId,
        userId,
        userEmail,
        userAgent,
        ip,
        pageViews: 0,
        actions: 0,
      })
      .returning({ id: sessions.id });

    this.sessionCache.set(visitorId, { id: session.id, lastActivity: new Date() });
    return session;
  }

  async incrementSessionStats(sessionId: string, pageViews: number = 0, actions: number = 0) {
    await db.update(sessions)
      .set({
        pageViews: sql`${sessions.pageViews} + ${pageViews}`,
        actions: sql`${sessions.actions} + ${actions}`,
        lastActivity: new Date(),
      })
      .where(eq(sessions.id, sessionId));
  }

  // AI logging
  async logAIRequest(data: AILogData): Promise<{ id: string }> {
    // Start delivery independently so database trouble cannot suppress alerts
    // and SMTP trouble cannot fail or delay an AI response.
    if (!data.success) void notifyAIFailure(data).catch(error => {
      console.error("[ai-alerts] Unexpected alert error:", error);
    });
    // Store enhanced debugging data in response metadata
    const enhancedResponse = {
      ...data.response,
      _debug: {
        systemMessage: data.systemMessage,
        userMessage: data.userMessage,
        rawResponse: data.rawResponse,
        validationFeedback: data.validationFeedback,
        iterationHistory: data.iterationHistory,
        modelUsage: data.modelUsage,
        usageComplete: data.usageComplete,
        aiRouting: data.aiRouting,
      }
    };

    const [log] = await db.insert(aiLogs)
      .values({
        sessionId: data.sessionId,
        visitorId: data.visitorId,
        userId: data.userId,
        userEmail: data.userEmail,
        ip: data.ip,
        action: data.action,
        prompt: data.prompt,
        systemVoltage: data.systemVoltage,
        success: data.success,
        durationMs: data.durationMs,
        iterations: data.iterations,
        qualityScore: data.qualityScore,
        componentCount: data.componentCount,
        wireCount: data.wireCount,
        errorMessage: data.errorMessage,
        model: data.model,
        provider: data.provider,
        inputTokens: data.usageComplete === false ? null : data.modelUsage?.length ? data.modelUsage.reduce((n, row) => n + row.inputTokens, 0) : data.inputTokens || null,
        outputTokens: data.usageComplete === false ? null : data.modelUsage?.length ? data.modelUsage.reduce((n, row) => n + row.outputTokens, 0) : data.outputTokens || null,
        billedToPlatform: data.billedToPlatform ?? true,
        // Cost is derived here rather than at each call site so every path
        // through the app prices consistently. Unknown models stay null - the
        // quota code treats null as "unknown", not as free.
        costUsd: data.usageComplete === false ? null : money(
          data.modelUsage?.length
            ? data.modelUsage.reduce<number | null>((total, usage) => {
                const cost = estimateCostUsd(usage.model, usage);
                return total === null || cost === null ? null : total + cost;
              }, 0)
            : data.model && (data.inputTokens || data.outputTokens) && data.inputTokens != null && data.outputTokens != null
            ? estimateCostUsd(data.model, {
                inputTokens: data.inputTokens,
                outputTokens: data.outputTokens,
              })
            : null
        ),
        response: enhancedResponse,
      })
      .returning({ id: aiLogs.id });

    return log;
  }

  async getAILogs(limit: number = 100, offset: number = 0) {
    return db.select()
      .from(aiLogs)
      .orderBy(desc(aiLogs.createdAt))
      .limit(limit)
      .offset(offset);
  }

  /** Requests made while a model mix was on, with only the fields the comparison needs. */
  async getTrialRows(days: number): Promise<TrialRow[]> {
    const routing = sql`${aiLogs.response}->'_debug'->'aiRouting'`;
    const rows = await db.select({
      createdAt: aiLogs.createdAt, action: aiLogs.action, userId: aiLogs.userId, success: aiLogs.success,
      errorMessage: aiLogs.errorMessage, qualityScore: aiLogs.qualityScore,
      durationMs: aiLogs.durationMs, costUsd: aiLogs.costUsd,
      stopReason: sql<string | null>`${aiLogs.response}->>'stopReason'`,
      abortCause: sql<string | null>`${aiLogs.response}->>'abortCause'`,
      runStatus: sql<unknown>`${aiLogs.response}->'runStatus'`,
      aiRouting: sql<TrialRow["aiRouting"]>`${routing}`,
    })
      .from(aiLogs)
      .where(and(
        gte(aiLogs.createdAt, new Date(Date.now() - days * 24 * 60 * 60 * 1000)),
        sql`${routing}->>'mixArm' is not null`,
      ));
    return rows.map(row => ({ ...row, costUsd: row.costUsd === null ? null : Number(row.costUsd) }));
  }

  // Event logging
  async logEvent(data: EventData): Promise<{ id: string }> {
    const [event] = await db.insert(events)
      .values({
        sessionId: data.sessionId,
        visitorId: data.visitorId,
        userId: data.userId,
        type: data.type,
        name: data.name,
        metadata: data.metadata,
      })
      .returning({ id: events.id });

    return event;
  }

  async getEvents(limit: number = 100, offset: number = 0) {
    return db.select()
      .from(events)
      .orderBy(desc(events.createdAt))
      .limit(limit)
      .offset(offset);
  }

  // Error logging
  async logError(data: ErrorLogData): Promise<{ id: string }> {
    const [error] = await db.insert(errorLogs)
      .values({
        sessionId: data.sessionId,
        visitorId: data.visitorId,
        userId: data.userId,
        type: data.type,
        endpoint: data.endpoint,
        message: data.message,
        stack: data.stack,
        metadata: data.metadata,
      })
      .returning({ id: errorLogs.id });

    return error;
  }

  async getErrors(limit: number = 100, offset: number = 0) {
    return db.select()
      .from(errorLogs)
      .orderBy(desc(errorLogs.createdAt))
      .limit(limit)
      .offset(offset);
  }

  // Get all sessions
  async getSessions(limit: number = 100, offset: number = 0) {
    return db.select()
      .from(sessions)
      .orderBy(desc(sessions.startTime))
      .limit(limit)
      .offset(offset);
  }

  // Statistics
  async getStats(): Promise<ObservabilityStats> {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const last7Days = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);

    // Get counts using parallel queries
    const [
      totalSessionsResult,
      uniqueVisitorsResult,
      totalAIResult,
      successfulAIResult,
      totalEventsResult,
      totalErrorsResult,
      sessionsTodayResult,
      aiTodayResult,
      sessionsLast7DaysResult,
      aiLast7DaysResult,
      avgDurationResult,
      avgQualityResult,
    ] = await Promise.all([
      db.select({ count: count() }).from(sessions),
      db.select({ count: sql<number>`count(distinct ${sessions.visitorId})` }).from(sessions),
      db.select({ count: count() }).from(aiLogs),
      db.select({ count: count() }).from(aiLogs).where(eq(aiLogs.success, true)),
      db.select({ count: count() }).from(events),
      db.select({ count: count() }).from(errorLogs),
      db.select({ count: count() }).from(sessions).where(gte(sessions.startTime, today)),
      db.select({ count: count() }).from(aiLogs).where(gte(aiLogs.createdAt, today)),
      db.select({ count: count() }).from(sessions).where(gte(sessions.startTime, last7Days)),
      db.select({ count: count() }).from(aiLogs).where(gte(aiLogs.createdAt, last7Days)),
      db.select({ avg: sql<number>`coalesce(avg(${aiLogs.durationMs}), 0)` }).from(aiLogs).where(eq(aiLogs.success, true)),
      db.select({ avg: sql<number>`coalesce(avg(${aiLogs.qualityScore}), 0)` }).from(aiLogs).where(and(eq(aiLogs.success, true), sql`${aiLogs.qualityScore} is not null`)),
    ]);

    const totalAI = totalAIResult[0]?.count || 0;
    const successfulAI = successfulAIResult[0]?.count || 0;

    return {
      totalSessions: totalSessionsResult[0]?.count || 0,
      uniqueVisitors: uniqueVisitorsResult[0]?.count || 0,
      totalAIRequests: totalAI,
      successfulAIRequests: successfulAI,
      failedAIRequests: totalAI - successfulAI,
      totalEvents: totalEventsResult[0]?.count || 0,
      totalErrors: totalErrorsResult[0]?.count || 0,
      averageAIDuration: Math.round(avgDurationResult[0]?.avg || 0),
      averageQualityScore: Math.round((avgQualityResult[0]?.avg || 0) * 10) / 10,
      sessionsToday: sessionsTodayResult[0]?.count || 0,
      aiRequestsToday: aiTodayResult[0]?.count || 0,
      sessionsLast7Days: sessionsLast7DaysResult[0]?.count || 0,
      aiRequestsLast7Days: aiLast7DaysResult[0]?.count || 0,
    };
  }

  // Get daily analytics
  async getAnalytics(days: number = 30) {
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Get daily session counts
    const dailySessions = await db.select({
      date: sql<string>`date(${sessions.startTime})`,
      sessions: count(),
      uniqueVisitors: sql<number>`count(distinct ${sessions.visitorId})`,
    })
      .from(sessions)
      .where(gte(sessions.startTime, startDate))
      .groupBy(sql`date(${sessions.startTime})`)
      .orderBy(sql`date(${sessions.startTime})`);

    // Get daily AI counts
    const dailyAI = await db.select({
      date: sql<string>`date(${aiLogs.createdAt})`,
      aiRequests: count(),
      successfulAI: sql<number>`sum(case when ${aiLogs.success} then 1 else 0 end)`,
    })
      .from(aiLogs)
      .where(gte(aiLogs.createdAt, startDate))
      .groupBy(sql`date(${aiLogs.createdAt})`)
      .orderBy(sql`date(${aiLogs.createdAt})`);

    // Get daily event counts
    const dailyEvents = await db.select({
      date: sql<string>`date(${events.createdAt})`,
      events: count(),
    })
      .from(events)
      .where(gte(events.createdAt, startDate))
      .groupBy(sql`date(${events.createdAt})`)
      .orderBy(sql`date(${events.createdAt})`);

    // Get daily error counts
    const dailyErrors = await db.select({
      date: sql<string>`date(${errorLogs.createdAt})`,
      errors: count(),
    })
      .from(errorLogs)
      .where(gte(errorLogs.createdAt, startDate))
      .groupBy(sql`date(${errorLogs.createdAt})`)
      .orderBy(sql`date(${errorLogs.createdAt})`);

    // Merge data by date
    const emptyDay = () => ({
      sessions: 0,
      uniqueVisitors: 0,
      aiRequests: 0,
      successfulAI: 0,
      events: 0,
      errors: 0,
    });
    const dateMap = new Map<string, ReturnType<typeof emptyDay>>();

    // Initialize all dates
    for (let d = 0; d < days; d++) {
      const date = new Date(Date.now() - d * 24 * 60 * 60 * 1000);
      const key = date.toISOString().split("T")[0];
      dateMap.set(key, emptyDay());
    }

    // Populate from queries
    for (const row of dailySessions) {
      const existing = dateMap.get(row.date) || emptyDay();
      existing.sessions = row.sessions;
      existing.uniqueVisitors = Number(row.uniqueVisitors) || 0;
      dateMap.set(row.date, existing);
    }

    for (const row of dailyAI) {
      const existing = dateMap.get(row.date) || emptyDay();
      existing.aiRequests = row.aiRequests;
      existing.successfulAI = Number(row.successfulAI) || 0;
      dateMap.set(row.date, existing);
    }

    for (const row of dailyEvents) {
      const existing = dateMap.get(row.date) || emptyDay();
      existing.events = row.events;
      dateMap.set(row.date, existing);
    }

    for (const row of dailyErrors) {
      const existing = dateMap.get(row.date) || emptyDay();
      existing.errors = row.errors;
      dateMap.set(row.date, existing);
    }

    return Array.from(dateMap.entries())
      .map(([date, stats]) => ({
        date,
        sessions: stats.sessions,
        uniqueVisitors: stats.uniqueVisitors,
        aiRequests: stats.aiRequests,
        successfulAI: stats.successfulAI,
        aiSuccessRate: stats.aiRequests > 0
          ? Math.round((stats.successfulAI / stats.aiRequests) * 100)
          : 0,
        events: stats.events,
        errors: stats.errors,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  // Error breakdown: counts by type plus the most frequent messages
  async getErrorBreakdown(days: number = 30) {
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const byType = await db.select({
      type: errorLogs.type,
      count: count(),
      latest: sql<string>`max(${errorLogs.createdAt})`,
    })
      .from(errorLogs)
      .where(gte(errorLogs.createdAt, startDate))
      .groupBy(errorLogs.type)
      .orderBy(desc(count()));

    const topMessages = await db.select({
      type: errorLogs.type,
      endpoint: errorLogs.endpoint,
      message: sql<string>`left(${errorLogs.message}, 200)`,
      count: count(),
      latest: sql<string>`max(${errorLogs.createdAt})`,
    })
      .from(errorLogs)
      .where(gte(errorLogs.createdAt, startDate))
      .groupBy(errorLogs.type, errorLogs.endpoint, sql`left(${errorLogs.message}, 200)`)
      .orderBy(desc(count()))
      .limit(15);

    return { byType, topMessages };
  }

  // Top events by name within the window
  async getTopEvents(days: number = 30) {
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const rows = await db.select({
      type: events.type,
      name: events.name,
      count: count(),
      uniqueVisitors: sql<number>`count(distinct ${events.visitorId})`,
    })
      .from(events)
      .where(gte(events.createdAt, startDate))
      .groupBy(events.type, events.name)
      .orderBy(desc(count()))
      .limit(20);

    return rows.map(r => ({ ...r, uniqueVisitors: Number(r.uniqueVisitors) || 0 }));
  }

  // Session engagement metrics for the window
  async getSessionMetrics(days: number = 30) {
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const [metrics] = await db.select({
      totalSessions: count(),
      uniqueVisitors: sql<number>`count(distinct ${sessions.visitorId})`,
      signedInSessions: sql<number>`sum(case when ${sessions.userId} is not null then 1 else 0 end)`,
      avgDurationMinutes: sql<number>`coalesce(avg(extract(epoch from (${sessions.lastActivity} - ${sessions.startTime})) / 60), 0)`,
      avgPageViews: sql<number>`coalesce(avg(${sessions.pageViews}), 0)`,
      avgActions: sql<number>`coalesce(avg(${sessions.actions}), 0)`,
      bouncedSessions: sql<number>`sum(case when ${sessions.actions} = 0 then 1 else 0 end)`,
    })
      .from(sessions)
      .where(gte(sessions.startTime, startDate));

    // Rough browser split from user agents
    const browsers = await db.select({
      browser: sql<string>`case
        when ${sessions.userAgent} ilike '%edg/%' then 'Edge'
        when ${sessions.userAgent} ilike '%opr/%' or ${sessions.userAgent} ilike '%opera%' then 'Opera'
        when ${sessions.userAgent} ilike '%chrome%' then 'Chrome'
        when ${sessions.userAgent} ilike '%safari%' and ${sessions.userAgent} not ilike '%chrome%' then 'Safari'
        when ${sessions.userAgent} ilike '%firefox%' then 'Firefox'
        else 'Other'
      end`,
      count: count(),
    })
      .from(sessions)
      .where(gte(sessions.startTime, startDate))
      .groupBy(sql`1`)
      .orderBy(desc(count()));

    const isMobile = await db.select({
      device: sql<string>`case when ${sessions.userAgent} ilike '%mobile%' or ${sessions.userAgent} ilike '%android%' or ${sessions.userAgent} ilike '%iphone%' then 'Mobile' else 'Desktop' end`,
      count: count(),
    })
      .from(sessions)
      .where(gte(sessions.startTime, startDate))
      .groupBy(sql`1`)
      .orderBy(desc(count()));

    const totalSessions = metrics?.totalSessions || 0;
    return {
      totalSessions,
      uniqueVisitors: Number(metrics?.uniqueVisitors) || 0,
      signedInSessions: Number(metrics?.signedInSessions) || 0,
      avgDurationMinutes: Math.round((Number(metrics?.avgDurationMinutes) || 0) * 10) / 10,
      avgPageViews: Math.round((Number(metrics?.avgPageViews) || 0) * 10) / 10,
      avgActions: Math.round((Number(metrics?.avgActions) || 0) * 10) / 10,
      bounceRate: totalSessions > 0
        ? Math.round(((Number(metrics?.bouncedSessions) || 0) / totalSessions) * 100)
        : 0,
      browsers,
      devices: isMobile,
    };
  }

  // Get AI action breakdown
  async getAIActionBreakdown() {
    const breakdown = await db.select({
      action: aiLogs.action,
      total: count(),
      successful: sql<number>`sum(case when ${aiLogs.success} then 1 else 0 end)`,
      failed: sql<number>`sum(case when not ${aiLogs.success} then 1 else 0 end)`,
      avgDuration: sql<number>`coalesce(avg(${aiLogs.durationMs}), 0)`,
      electricalPassed: sql<number>`count(*) filter (where ${aiLogs.response}->'runStatus'->>'electricalCheck' = 'passed')`,
      electricalIncomplete: sql<number>`count(*) filter (where ${aiLogs.response}->'runStatus'->>'electricalCheck' = 'incomplete')`,
      electricalFailed: sql<number>`count(*) filter (where ${aiLogs.response}->'runStatus'->>'electricalCheck' = 'failed')`,
      requirementsComplete: sql<number>`count(*) filter (where ${aiLogs.response}->'runStatus'->>'requirementsCheck' = 'complete')`,
      avgQuality: sql<number>`coalesce(avg(case when ${aiLogs.qualityScore} is not null then ${aiLogs.qualityScore} end), 0)`,
    })
      .from(aiLogs)
      .groupBy(aiLogs.action);

    const result: Record<string, {
      total: number;
      successful: number;
      failed: number;
      avgDuration: number;
      avgQuality: number;
      electricalPassed: number;
      electricalIncomplete: number;
      electricalFailed: number;
      requirementsComplete: number;
    }> = {};

    for (const row of breakdown) {
      result[row.action] = {
        total: row.total,
        successful: Number(row.successful) || 0,
        failed: Number(row.failed) || 0,
        electricalPassed: Number(row.electricalPassed) || 0,
        electricalIncomplete: Number(row.electricalIncomplete) || 0,
        electricalFailed: Number(row.electricalFailed) || 0,
        requirementsComplete: Number(row.requirementsComplete) || 0,
        avgDuration: Math.round(row.avgDuration),
        avgQuality: Math.round(row.avgQuality * 10) / 10,
      };
    }

    return result;
  }
}

export const observabilityStorage = new ObservabilityStorage();
