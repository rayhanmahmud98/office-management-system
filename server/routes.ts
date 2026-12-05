import crypto from 'node:crypto';
import express, { type Response } from 'express';
import {
  DEFAULT_TENANT_ID,
  getDbStatus,
  isDatabaseReady,
  query,
  queryOne,
  withTransaction,
  type QueryExecutor,
} from './db.ts';
import {
  asyncHandler,
  clearSessionCookie,
  createSessionToken,
  csrfGuard,
  hashPassword,
  isWorkspaceInitialized,
  logAudit,
  rateLimit,
  requireAuth,
  requireDbReady,
  requireRole,
  resolveSessionUser,
  setSessionCookie,
  verifyEnvPasscode,
  verifyPassword,
  type AuthRequest,
} from './auth.ts';
import { createNotification, isValidUuid, toIsoOrNull, toIsoString } from './utils.ts';
import { prooflyRouter } from './prooflyRoutes.ts';
import {
  calculateConversionRates,
  detectDuplicateLead,
  getDhakaDateString,
  isFollowupOverdue,
  normalizeImportRow,
  sanitizeExternalUrl,
  validateStageTransition,
} from '../src/shared/crmRules.ts';
import type {
  ActivityType,
  FollowupStatus,
  LeadPriority,
  LeadStatus,
  UserRole,
  WhatsAppAvailability,
} from '../src/shared/types.ts';

export const apiRouter = express.Router();

apiRouter.use(csrfGuard);

async function getTenantRow(
  tenantId: string = DEFAULT_TENANT_ID,
  executor?: QueryExecutor
) {
  const row = await queryOne<Record<string, any>>(
    'SELECT * FROM tenants WHERE id = $1 AND deleted_at IS NULL',
    [tenantId],
    executor
  );
  if (!row) return null;
  const prefs =
    typeof row.notification_prefs_json === 'string'
      ? JSON.parse(row.notification_prefs_json || '{}')
      : row.notification_prefs_json || {};
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    founderName: row.founder_name,
    email: row.email,
    phonePrimary: row.phone_primary,
    phoneSecondary: row.phone_secondary,
    website: row.website,
    address: row.address,
    currency: row.currency,
    currencySymbol: row.currency_symbol,
    timezone: row.timezone,
    dateFormat: row.date_format,
    logoPath: row.logo_path,
    notificationPrefs: prefs,
    isDemoMode: true,
  };
}

async function getLeadServicesMap(
  tenantId: string,
  executor?: QueryExecutor
): Promise<Map<string, string[]>> {
  const res = await query<{ lead_id: string; service_name: string }>(
    'SELECT lead_id, service_name FROM lead_services WHERE tenant_id = $1',
    [tenantId],
    executor
  );
  const map = new Map<string, string[]>();
  for (const r of res.rows) {
    const arr = map.get(r.lead_id) || [];
    arr.push(r.service_name);
    map.set(r.lead_id, arr);
  }
  return map;
}

function mapLeadRow(row: Record<string, any>, servicesMap: Map<string, string[]>) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    companyId: row.company_id,
    companyName: row.company_name || '',
    businessCategory: row.business_category || '',
    companyAddress: row.company_address || '',
    companyWebsite: row.company_website || '',
    title: row.title,
    contactPerson: row.contact_person,
    phoneNumber: row.phone_number,
    whatsappNumber: row.whatsapp_number,
    whatsappAvailability: row.whatsapp_availability as WhatsAppAvailability,
    email: row.email,
    services: servicesMap.get(row.id) || [],
    leadSource: row.lead_source,
    priority: row.priority as LeadPriority,
    status: row.status as LeadStatus,
    assignedTo: row.assigned_to,
    assignedEmployeeName: row.assigned_employee_name || 'Unassigned',
    createdBy: row.created_by,
    contactDate: row.contact_date ? String(row.contact_date).slice(0, 10) : '',
    lastFollowupAt: row.last_followup_at ? String(row.last_followup_at).slice(0, 10) : null,
    nextFollowupDate: row.next_followup_date ? String(row.next_followup_date).slice(0, 10) : null,
    nextFollowupTime: row.next_followup_time || null,
    dealValue:
      row.deal_value !== null && row.deal_value !== undefined ? Number(row.deal_value) : null,
    conversionDate: row.conversion_date ? String(row.conversion_date).slice(0, 10) : null,
    lostReason: row.lost_reason || null,
    closureDate: row.closure_date ? String(row.closure_date).slice(0, 10) : null,
    needsReview: Boolean(row.needs_review),
    reviewNote: row.review_note || null,
    notes: row.notes || '',
    isDemo: Boolean(row.is_demo),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

async function getScopedLeadRow(
  leadId: string,
  user: NonNullable<AuthRequest['user']>,
  executor?: QueryExecutor
) {
  if (!isValidUuid(leadId)) return undefined;
  return queryOne<Record<string, any>>(
    `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
            c.website AS company_website, u.name AS assigned_employee_name
     FROM leads l
     JOIN companies c ON c.id = l.company_id
     LEFT JOIN users u ON u.id = l.assigned_to
     WHERE l.id = $1 AND l.tenant_id = $2 AND l.deleted_at IS NULL`,
    [leadId, user.tenantId],
    executor
  );
}

function canUserAccessLead(
  user: NonNullable<AuthRequest['user']>,
  leadRow: Record<string, any>
): boolean {
  if (leadRow.tenant_id !== user.tenantId) return false;
  if (user.role === 'ADMIN' || user.role === 'MANAGER') return true;
  return leadRow.assigned_to === user.id;
}

// ==========================================
// HEALTH & AUTH STATUS (AVAILABLE BEFORE DB READY)
// ==========================================

apiRouter.get('/health', (_req, res: Response) => {
  const status = getDbStatus();
  res.status(status.connected ? 200 : 503).json({
    ok: status.connected,
    database: status,
  });
});

apiRouter.get(
  '/auth/status',
  asyncHandler(async (req, res: Response) => {
    const dbStatus = getDbStatus();
    if (!isDatabaseReady()) {
      res.json({
        initialized: false,
        authenticated: false,
        envPasscodeConfigured: Boolean(process.env.ADMIN_DEMO_PASSCODE?.trim()),
        tenant: null,
        database: dbStatus,
        sandboxNotice:
          'PostgreSQL database is not configured or unreachable. Configure DATABASE_URL and run migrations.',
      });
      return;
    }

    const [initialized, sessionUser, tenant] = await Promise.all([
      isWorkspaceInitialized(),
      resolveSessionUser(req),
      getTenantRow(),
    ]);

    res.json({
      initialized,
      authenticated: Boolean(sessionUser),
      envPasscodeConfigured: Boolean(process.env.ADMIN_DEMO_PASSCODE?.trim()),
      tenant,
      database: dbStatus,
      sandboxNotice:
        'PostgreSQL + Express API. Sample records are clearly labelled for evaluation.',
    });
  })
);

apiRouter.post('/auth/logout', (req: AuthRequest, res: Response) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// All remaining routes require an active PostgreSQL pool
apiRouter.use(requireDbReady);

// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

apiRouter.post(
  '/auth/setup',
  rateLimit(20, 60_000),
  asyncHandler(async (req, res: Response) => {
    if (await isWorkspaceInitialized()) {
      res.status(409).json({ error: 'Workspace is already initialized. Please sign in.' });
      return;
    }

    const password = String(req.body?.password || '').trim();
    if (password.length < 8) {
      res.status(400).json({ error: 'Workspace password must be at least 8 characters long.' });
      return;
    }

    const hashed = hashPassword(password);

    const result = await withTransaction(async (client) => {
      await query(
        `UPDATE users SET password_hash = $1 WHERE tenant_id = $2 AND password_hash IS NULL AND deleted_at IS NULL`,
        [hashed, DEFAULT_TENANT_ID],
        client
      );

      const admin = await queryOne<Record<string, any>>(
        `SELECT id, tenant_id, name, email, role, designation, avatar_color
         FROM users WHERE tenant_id = $1 AND role = 'ADMIN' AND deleted_at IS NULL LIMIT 1`,
        [DEFAULT_TENANT_ID],
        client
      );

      if (!admin) {
        return null;
      }

      await logAudit(
        admin.tenant_id,
        admin.id,
        admin.name,
        'WORKSPACE_CLAIMED',
        'user',
        admin.id,
        'Initial workspace admin password configured and demo sandbox accounts initialized.',
        client
      );

      return admin;
    });

    if (!result) {
      res.status(500).json({ error: 'Admin account not found.' });
      return;
    }

    const token = createSessionToken({
      id: result.id,
      tenantId: result.tenant_id,
      role: result.role,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: {
        id: result.id,
        tenantId: result.tenant_id,
        name: result.name,
        email: result.email,
        role: result.role,
        designation: result.designation,
        avatarColor: result.avatar_color,
      },
      tenant: await getTenantRow(result.tenant_id),
    });
  })
);

apiRouter.post(
  '/auth/login',
  rateLimit(30, 60_000),
  asyncHandler(async (req, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    if (!(await isWorkspaceInitialized())) {
      res.status(403).json({
        error: 'Workspace has not been claimed yet. Please complete first-run setup first.',
      });
      return;
    }

    const user = await queryOne<Record<string, any>>(
      `SELECT id, tenant_id, name, email, role, designation, avatar_color, password_hash, is_active
       FROM users WHERE tenant_id = $1 AND lower(email) = $2 AND deleted_at IS NULL`,
      [DEFAULT_TENANT_ID, email]
    );

    if (!user || !user.is_active) {
      res.status(401).json({ error: 'Invalid credentials or inactive account.' });
      return;
    }

    const envMatch = user.role === 'ADMIN' && verifyEnvPasscode(password);
    const hashMatch = verifyPassword(password, user.password_hash);
    if (!envMatch && !hashMatch) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = createSessionToken({
      id: user.id,
      tenantId: user.tenant_id,
      role: user.role,
    });
    setSessionCookie(req, res, token);

    await logAudit(
      user.tenant_id,
      user.id,
      user.name,
      'USER_LOGIN',
      'user',
      user.id,
      `Signed in as ${user.role}`
    );

    res.json({
      token,
      user: {
        id: user.id,
        tenantId: user.tenant_id,
        name: user.name,
        email: user.email,
        role: user.role,
        designation: user.designation,
        avatarColor: user.avatar_color,
      },
      tenant: await getTenantRow(user.tenant_id),
    });
  })
);

apiRouter.get(
  '/auth/me',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const unreadCountRow = await queryOne<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt FROM notifications WHERE tenant_id = $1 AND user_id = $2 AND is_read = FALSE`,
      [user.tenantId, user.id]
    );

    const today = getDhakaDateString();
    const followupFilter = user.role === 'EMPLOYEE' ? 'AND assigned_to = $3' : '';
    const followupArgs =
      user.role === 'EMPLOYEE' ? [user.tenantId, today, user.id] : [user.tenantId, today];
    const pendingFollowupsRow = await queryOne<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt FROM followups
       WHERE tenant_id = $1 AND deleted_at IS NULL AND status <> 'Completed' AND status <> 'Cancelled'
         AND scheduled_date <= $2::date ${followupFilter}`,
      followupArgs
    );

    let pendingProofReviews = 0;
    if (user.role === 'ADMIN' || user.role === 'MANAGER') {
      const reviewRow = await queryOne<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM proof_submissions ps
         JOIN tasks t ON t.id = ps.task_id AND t.deleted_at IS NULL
         WHERE ps.tenant_id = $1 AND ps.status = 'PENDING' AND ps.submitted_by <> $2`,
        [user.tenantId, user.id]
      );
      pendingProofReviews = Number(reviewRow?.cnt || 0);
    }

    const pendingTasksRow = await queryOne<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt FROM tasks
       WHERE tenant_id = $1 AND assigned_to = $2 AND deleted_at IS NULL
         AND status IN ('PENDING', 'IN_PROGRESS', 'REJECTED')`,
      [user.tenantId, user.id]
    );

    res.json({
      user,
      tenant: await getTenantRow(user.tenantId),
      counters: {
        unreadNotifications: Number(unreadCountRow?.cnt || 0),
        actionableFollowups: Number(pendingFollowupsRow?.cnt || 0),
        pendingProofReviews,
        pendingTasks: Number(pendingTasksRow?.cnt || 0),
      },
    });
  })
);

apiRouter.patch(
  '/auth/profile',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const name = String(req.body?.name || user.name).trim();
    const phone = String(req.body?.phone || '').trim();
    const designation = String(req.body?.designation || user.designation).trim();
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (!name) {
      res.status(400).json({ error: 'Name is required.' });
      return;
    }

    if (newPassword) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }
      const existing = await queryOne<{ password_hash: string | null }>(
        'SELECT password_hash FROM users WHERE id = $1 AND tenant_id = $2',
        [user.id, user.tenantId]
      );
      if (!verifyPassword(currentPassword, existing?.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      await query(
        `UPDATE users SET name = $1, phone = $2, designation = $3, password_hash = $4 WHERE id = $5 AND tenant_id = $6`,
        [name, phone, designation, hashPassword(newPassword), user.id, user.tenantId]
      );
    } else {
      await query(
        `UPDATE users SET name = $1, phone = $2, designation = $3 WHERE id = $4 AND tenant_id = $5`,
        [name, phone, designation, user.id, user.tenantId]
      );
    }

    await logAudit(
      user.tenantId,
      user.id,
      name,
      'PROFILE_UPDATED',
      'user',
      user.id,
      'Updated user profile'
    );

    res.json({
      user: {
        ...user,
        name,
        designation,
      },
    });
  })
);

// ==========================================
// DASHBOARD ANALYTICS ROUTE
// ==========================================

apiRouter.get(
  '/dashboard',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const range = String(req.query.range || 'all');
    const fromParam = String(req.query.from || '');
    const toParam = String(req.query.to || '');
    const today = getDhakaDateString();

    let dateFrom = '';
    let dateTo = '';
    if (range === 'today') {
      dateFrom = today;
      dateTo = today;
    } else if (range === 'this_week') {
      const dt = new Date(`${today}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() - 6);
      dateFrom = dt.toISOString().slice(0, 10);
      dateTo = today;
    } else if (range === 'this_month') {
      dateFrom = `${today.slice(0, 7)}-01`;
      dateTo = today;
    } else if (range === 'last_month') {
      const dt = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
      dt.setUTCMonth(dt.getUTCMonth() - 1);
      dateFrom = dt.toISOString().slice(0, 10);
      const endDt = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0));
      dateTo = endDt.toISOString().slice(0, 10);
    } else if (range === 'custom' && fromParam && toParam) {
      dateFrom = fromParam;
      dateTo = toParam;
    }

    const servicesMap = await getLeadServicesMap(user.tenantId);
    const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const baseArgs: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const leadsRes = await query<Record<string, any>>(
      `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.tenant_id = $1 AND l.deleted_at IS NULL ${scopeClause}
       ORDER BY l.created_at DESC`,
      baseArgs
    );
    const allLeadRows = leadsRes.rows;

    const filteredLeads = allLeadRows.filter((l) => {
      if (!dateFrom && !dateTo) return true;
      const d = (
        l.contact_date ? String(l.contact_date) : toIsoString(l.created_at)
      ).slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });

    const fScope = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = $2' : '';
    const followupRes = await query<Record<string, any>>(
      `SELECT f.*, c.name AS company_name, l.title AS lead_title, l.contact_person,
              l.phone_number, l.whatsapp_number, l.whatsapp_availability, u.name AS assigned_employee_name
       FROM followups f
       JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = f.company_id
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.tenant_id = $1 AND f.deleted_at IS NULL ${fScope}
       ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`,
      baseArgs
    );
    const followupRows = followupRes.rows;

    const now = new Date();
    const todaysFollowups = followupRows
      .filter(
        (f) =>
          String(f.scheduled_date).slice(0, 10) === today &&
          f.status !== 'Completed' &&
          f.status !== 'Cancelled'
      )
      .map((f) => ({
        id: f.id,
        leadId: f.lead_id,
        companyId: f.company_id,
        companyName: f.company_name,
        leadTitle: f.lead_title,
        contactPerson: f.contact_person,
        phoneNumber: f.phone_number,
        whatsappNumber: f.whatsapp_number,
        whatsappAvailability: f.whatsapp_availability,
        services: servicesMap.get(f.lead_id) || [],
        assignedEmployeeName: f.assigned_employee_name,
        scheduledDate: String(f.scheduled_date).slice(0, 10),
        scheduledTime: f.scheduled_time,
        method: f.method,
        purpose: f.purpose,
        status: f.status,
      }));

    const overdueFollowupsCount = followupRows.filter((f) =>
      isFollowupOverdue(
        String(f.scheduled_date).slice(0, 10),
        f.scheduled_time,
        f.status as FollowupStatus,
        now
      )
    ).length;

    const kpis = {
      totalLeads: filteredLeads.length,
      newLeads: filteredLeads.filter((l) => l.status === 'New').length,
      interested: filteredLeads.filter((l) => l.status === 'Interested').length,
      followupsToday: todaysFollowups.length,
      overdueFollowups: overdueFollowupsCount,
      proposalsSent: filteredLeads.filter((l) => l.status === 'Proposal Sent').length,
      wonClients: filteredLeads.filter((l) => l.status === 'Won').length,
      lostLeads: filteredLeads.filter((l) => l.status === 'Lost').length,
    };

    const trendMap = new Map<string, { date: string; newLeads: number; wonLeads: number }>();
    for (let i = 13; i >= 0; i--) {
      const dt = new Date(`${today}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() - i);
      const key = dt.toISOString().slice(0, 10);
      trendMap.set(key, { date: key, newLeads: 0, wonLeads: 0 });
    }
    for (const l of filteredLeads) {
      const cDate = (l.contact_date ? String(l.contact_date) : '').slice(0, 10);
      if (cDate) {
        const existing = trendMap.get(cDate) || { date: cDate, newLeads: 0, wonLeads: 0 };
        existing.newLeads += 1;
        trendMap.set(cDate, existing);
      }
      if (l.status === 'Won' && l.conversion_date) {
        const wDate = String(l.conversion_date).slice(0, 10);
        const existing = trendMap.get(wDate) || { date: wDate, newLeads: 0, wonLeads: 0 };
        existing.wonLeads += 1;
        trendMap.set(wDate, existing);
      }
    }
    const leadGenerationTrend = Array.from(trendMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    const funnelStages: LeadStatus[] = [
      'New',
      'Contacted',
      'Interested',
      'Meeting Scheduled',
      'Proposal Sent',
      'Negotiation',
      'Won',
    ];
    const totalForFunnel = Math.max(filteredLeads.length, 1);
    const salesPipeline = funnelStages.map((stage) => {
      const count = filteredLeads.filter((l) => l.status === stage).length;
      return {
        stage,
        count,
        percentage: Number(((count / totalForFunnel) * 100).toFixed(1)),
      };
    });

    const primaryServiceBuckets = new Map<string, number>([
      ['Website Development', 0],
      ['Digital Marketing', 0],
      ['SEO', 0],
      ['Graphic Design', 0],
      ['Video Editing', 0],
      ['Other Services', 0],
    ]);
    for (const l of filteredLeads) {
      const svcs = servicesMap.get(l.id) || [];
      if (svcs.length === 0) {
        primaryServiceBuckets.set(
          'Other Services',
          (primaryServiceBuckets.get('Other Services') || 0) + 1
        );
      } else {
        for (const s of svcs) {
          if (primaryServiceBuckets.has(s)) {
            primaryServiceBuckets.set(s, (primaryServiceBuckets.get(s) || 0) + 1);
          } else {
            primaryServiceBuckets.set(
              'Other Services',
              (primaryServiceBuckets.get('Other Services') || 0) + 1
            );
          }
        }
      }
    }
    const serviceDistribution = Array.from(primaryServiceBuckets.entries())
      .map(([name, value]) => ({ name, value }))
      .filter((item) => item.value > 0);

    const aScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const recentActivitiesRes = await query<Record<string, any>>(
      `SELECT a.*, c.name AS company_name, l.title AS lead_title, u.name AS employee_name
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = a.company_id
       JOIN users u ON u.id = a.employee_id
       WHERE a.tenant_id = $1 AND a.deleted_at IS NULL ${aScope}
       ORDER BY a.occurred_at DESC, a.created_at DESC
       LIMIT 6`,
      baseArgs
    );

    const employeeScope = user.role === 'EMPLOYEE' ? 'AND u.id = $2' : '';
    const employeesRes = await query<Record<string, any>>(
      `SELECT u.id, u.name, u.avatar_color, u.role, u.designation
       FROM users u
       WHERE u.tenant_id = $1 AND u.deleted_at IS NULL AND u.is_active = TRUE ${employeeScope}`,
      baseArgs
    );

    const topPerformers = employeesRes.rows
      .map((emp) => {
        const empLeads = allLeadRows.filter((l) => l.assigned_to === emp.id);
        const metrics = calculateConversionRates(
          empLeads.map((l) => ({ status: l.status as LeadStatus }))
        );
        return {
          id: emp.id,
          name: emp.name,
          avatarColor: emp.avatar_color,
          role: emp.role,
          assignedLeads: empLeads.length,
          wonDeals: metrics.wonLeads,
          conversionRate: metrics.overallConversionRate,
          qualifiedConversionRate: metrics.qualifiedConversionRate,
        };
      })
      .filter((e) => e.assignedLeads > 0 || e.role !== 'ADMIN')
      .sort((a, b) => b.wonDeals - a.wonDeals || b.conversionRate - a.conversionRate)
      .slice(0, 5);

    res.json({
      kpis,
      leadGenerationTrend,
      salesPipeline,
      serviceDistribution,
      todaysFollowups,
      recentActivities: recentActivitiesRes.rows.map((a) => ({
        id: a.id,
        leadId: a.lead_id,
        companyId: a.company_id,
        companyName: a.company_name,
        leadTitle: a.lead_title,
        employeeId: a.employee_id,
        employeeName: a.employee_name,
        activityType: a.activity_type,
        occurredAt: toIsoString(a.occurred_at),
        summary: a.summary,
        outcome: a.outcome,
      })),
      topPerformers,
    });
  })
);

// ==========================================
// COMPANIES ROUTES
// ==========================================

apiRouter.get(
  '/companies',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();

    const leadFilter = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const args: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const rowsRes = await query<Record<string, any>>(
      `SELECT c.*,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.id AND l.deleted_at IS NULL ${leadFilter}) AS lead_count,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.id AND l.status = 'Won' AND l.deleted_at IS NULL ${leadFilter}) AS won_count
       FROM companies c
       WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
       ORDER BY c.created_at DESC`,
      args
    );

    const filtered = rowsRes.rows
      .filter((r) => {
        if (category && r.business_category !== category) return false;
        if (q) {
          const hay = `${r.name} ${r.business_category} ${r.general_phone} ${r.address}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        businessCategory: r.business_category,
        generalPhone: r.general_phone,
        generalEmail: r.general_email,
        website: r.website,
        address: r.address,
        notes: r.notes,
        isDemo: Boolean(r.is_demo),
        createdAt: toIsoString(r.created_at),
        leadCount: Number(r.lead_count || 0),
        wonCount: Number(r.won_count || 0),
      }));

    res.json({ companies: filtered });
  })
);

apiRouter.get(
  '/companies/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const company = await queryOne<Record<string, any>>(
      'SELECT * FROM companies WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [req.params.id, user.tenantId]
    );

    if (!company) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const servicesMap = await getLeadServicesMap(user.tenantId);
    const leadScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $3' : '';
    const leadArgs =
      user.role === 'EMPLOYEE' ? [company.id, user.tenantId, user.id] : [company.id, user.tenantId];

    const leadRes = await query<Record<string, any>>(
      `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
              c.website AS company_website, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.company_id = $1 AND l.tenant_id = $2 AND l.deleted_at IS NULL ${leadScope}
       ORDER BY l.created_at DESC`,
      leadArgs
    );

    const activityScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $3' : '';
    const activityRes = await query<Record<string, any>>(
      `SELECT a.*, u.name AS employee_name, l.title AS lead_title
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN users u ON u.id = a.employee_id
       WHERE a.company_id = $1 AND a.tenant_id = $2 AND a.deleted_at IS NULL ${activityScope}
       ORDER BY a.occurred_at DESC, a.created_at DESC`,
      leadArgs
    );

    const contactsMap = new Map<
      string,
      { contactPerson: string; phoneNumber: string; whatsappAvailability: string; email: string }
    >();
    for (const l of leadRes.rows) {
      const key = `${l.contact_person}:${l.phone_number}`;
      if (!contactsMap.has(key)) {
        contactsMap.set(key, {
          contactPerson: l.contact_person,
          phoneNumber: l.phone_number,
          whatsappAvailability: l.whatsapp_availability,
          email: l.email,
        });
      }
    }

    res.json({
      company: {
        id: company.id,
        tenantId: company.tenant_id,
        name: company.name,
        businessCategory: company.business_category,
        generalPhone: company.general_phone,
        generalEmail: company.general_email,
        website: company.website,
        address: company.address,
        notes: company.notes,
        isDemo: Boolean(company.is_demo),
        createdAt: toIsoString(company.created_at),
      },
      leads: leadRes.rows.map((r) => mapLeadRow(r, servicesMap)),
      contacts: Array.from(contactsMap.values()),
      activities: activityRes.rows.map((a) => ({
        id: a.id,
        leadId: a.lead_id,
        companyId: a.company_id,
        leadTitle: a.lead_title,
        employeeId: a.employee_id,
        employeeName: a.employee_name,
        activityType: a.activity_type,
        occurredAt: toIsoString(a.occurred_at),
        summary: a.summary,
        outcome: a.outcome,
        attachmentName: a.attachment_name,
        createdAt: toIsoString(a.created_at),
      })),
    });
  })
);

apiRouter.post(
  '/companies',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const name = String(req.body?.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Company name is required.' });
      return;
    }

    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM companies WHERE tenant_id = $1 AND lower(name) = $2 AND deleted_at IS NULL`,
      [user.tenantId, name.toLowerCase()]
    );

    if (existing) {
      res.status(409).json({
        error: `Company "${name}" already exists. Select the existing company to add a new lead under it.`,
        existingCompanyId: existing.id,
      });
      return;
    }

    const id = crypto.randomUUID();
    const businessCategory = String(req.body?.businessCategory || 'General Business').trim();
    const generalPhone = String(req.body?.generalPhone || '').trim();
    const generalEmail = String(req.body?.generalEmail || '').trim();
    const website = sanitizeExternalUrl(req.body?.website) || '';
    const address = String(req.body?.address || '').trim();
    const notes = String(req.body?.notes || '').trim();

    await query(
      `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, general_email, website, address, notes, is_demo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE)`,
      [id, user.tenantId, name, businessCategory, generalPhone, generalEmail, website, address, notes]
    );

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'COMPANY_CREATED',
      'company',
      id,
      `Created company "${name}"`
    );

    res.status(201).json({
      company: {
        id,
        tenantId: user.tenantId,
        name,
        businessCategory,
        generalPhone,
        generalEmail,
        website,
        address,
        notes,
        isDemo: false,
        createdAt: new Date().toISOString(),
      },
    });
  })
);

apiRouter.patch(
  '/companies/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const existing = await queryOne<Record<string, any>>(
      'SELECT * FROM companies WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [req.params.id, user.tenantId]
    );

    if (!existing) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const name = String(req.body?.name ?? existing.name).trim();
    if (!name) {
      res.status(400).json({ error: 'Company name cannot be empty.' });
      return;
    }

    const businessCategory = String(req.body?.businessCategory ?? existing.business_category).trim();
    const generalPhone = String(req.body?.generalPhone ?? existing.general_phone).trim();
    const generalEmail = String(req.body?.generalEmail ?? existing.general_email).trim();
    const website =
      req.body?.website !== undefined
        ? sanitizeExternalUrl(req.body.website) || ''
        : existing.website;
    const address = String(req.body?.address ?? existing.address).trim();
    const notes = String(req.body?.notes ?? existing.notes).trim();

    await query(
      `UPDATE companies SET name = $1, business_category = $2, general_phone = $3, general_email = $4,
              website = $5, address = $6, notes = $7
       WHERE id = $8 AND tenant_id = $9`,
      [name, businessCategory, generalPhone, generalEmail, website, address, notes, existing.id, user.tenantId]
    );

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'COMPANY_UPDATED',
      'company',
      existing.id,
      `Updated "${name}"`
    );
    res.json({ ok: true });
  })
);

// ==========================================
// LEADS ROUTES
// ==========================================

apiRouter.get(
  '/leads',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const companyId = String(req.query.companyId || '').trim();
    const category = String(req.query.category || '').trim();
    const service = String(req.query.service || '').trim();
    const status = String(req.query.status || '').trim();
    const employeeId = String(req.query.employeeId || '').trim();
    const whatsappAvailability = String(req.query.whatsappAvailability || '').trim();
    const priority = String(req.query.priority || '').trim();
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const needsReview = String(req.query.needsReview || '').trim();

    const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const args: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const rowsRes = await query<Record<string, any>>(
      `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
              c.website AS company_website, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.tenant_id = $1 AND l.deleted_at IS NULL ${scopeClause}
       ORDER BY l.updated_at DESC, l.created_at DESC`,
      args
    );

    const servicesMap = await getLeadServicesMap(user.tenantId);
    let leads = rowsRes.rows.map((r) => mapLeadRow(r, servicesMap));

    leads = leads.filter((l) => {
      if (companyId && l.companyId !== companyId) return false;
      if (category && l.businessCategory !== category) return false;
      if (service && !l.services.includes(service)) return false;
      if (status && l.status !== status) return false;
      if (employeeId && l.assignedTo !== employeeId) return false;
      if (whatsappAvailability && l.whatsappAvailability !== whatsappAvailability) return false;
      if (priority && l.priority !== priority) return false;
      if (dateFrom && l.contactDate < dateFrom) return false;
      if (dateTo && l.contactDate > dateTo) return false;
      if (needsReview === 'true' && !l.needsReview) return false;
      if (q) {
        const hay = `${l.companyName} ${l.title} ${l.contactPerson} ${l.phoneNumber} ${l.whatsappNumber} ${l.businessCategory} ${l.services.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    res.json({ leads });
  })
);

apiRouter.get(
  '/leads/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const row = await getScopedLeadRow(req.params.id, user);
    if (!row) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canUserAccessLead(user, row)) {
      res.status(403).json({ error: 'Forbidden: you can only view leads assigned to you.' });
      return;
    }

    const servicesMap = await getLeadServicesMap(user.tenantId);
    const lead = mapLeadRow(row, servicesMap);

    const [activitiesRes, followupsRes] = await Promise.all([
      query<Record<string, any>>(
        `SELECT a.*, u.name AS employee_name
         FROM activities a
         JOIN users u ON u.id = a.employee_id
         WHERE a.lead_id = $1 AND a.tenant_id = $2 AND a.deleted_at IS NULL
         ORDER BY a.occurred_at DESC, a.created_at DESC`,
        [lead.id, user.tenantId]
      ),
      query<Record<string, any>>(
        `SELECT f.*, u.name AS assigned_employee_name
         FROM followups f
         LEFT JOIN users u ON u.id = f.assigned_to
         WHERE f.lead_id = $1 AND f.tenant_id = $2 AND f.deleted_at IS NULL
         ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`,
        [lead.id, user.tenantId]
      ),
    ]);

    const now = new Date();
    res.json({
      lead,
      activities: activitiesRes.rows.map((a) => ({
        id: a.id,
        tenantId: a.tenant_id,
        leadId: a.lead_id,
        companyId: a.company_id,
        employeeId: a.employee_id,
        employeeName: a.employee_name,
        activityType: a.activity_type,
        occurredAt: toIsoString(a.occurred_at),
        summary: a.summary,
        outcome: a.outcome,
        attachmentName: a.attachment_name,
        isDemo: Boolean(a.is_demo),
        createdAt: toIsoString(a.created_at),
      })),
      followups: followupsRes.rows.map((f) => {
        const sDate = String(f.scheduled_date).slice(0, 10);
        return {
          id: f.id,
          tenantId: f.tenant_id,
          leadId: f.lead_id,
          companyId: f.company_id,
          assignedTo: f.assigned_to,
          assignedEmployeeName: f.assigned_employee_name,
          scheduledDate: sDate,
          scheduledTime: f.scheduled_time,
          method: f.method,
          purpose: f.purpose,
          reminderMinutes: Number(f.reminder_minutes),
          status: f.status,
          outcomeNotes: f.outcome_notes,
          completedAt: toIsoOrNull(f.completed_at),
          isOverdue: isFollowupOverdue(sDate, f.scheduled_time, f.status as FollowupStatus, now),
          isDemo: Boolean(f.is_demo),
          createdAt: toIsoString(f.created_at),
        };
      }),
    });
  })
);

apiRouter.post(
  '/leads',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const body = req.body || {};

    const contactPerson = String(body.contactPerson || '').trim();
    const phoneNumber = String(body.phoneNumber || '').trim();
    const services: string[] = Array.isArray(body.services)
      ? body.services.map((s: any) => String(s).trim()).filter(Boolean)
      : [];

    if (!contactPerson || !phoneNumber) {
      res.status(400).json({ error: 'Contact person and phone number are required.' });
      return;
    }
    if (services.length === 0) {
      res.status(400).json({ error: 'Select at least one interested service.' });
      return;
    }

    const status = (body.status || 'New') as LeadStatus;
    const stageCheck = validateStageTransition(status, {
      conversionDate: body.conversionDate,
      dealValue: body.dealValue,
      lostReason: body.lostReason,
      closureDate: body.closureDate,
    });
    if (!stageCheck.valid) {
      res.status(400).json({ error: stageCheck.error });
      return;
    }

    let assignedTo: string = user.id;
    if ((user.role === 'ADMIN' || user.role === 'MANAGER') && body.assignedTo) {
      assignedTo = String(body.assignedTo);
    }

    const whatsappAvailability: WhatsAppAvailability =
      body.whatsappAvailability === 'Available' ||
      body.whatsappAvailability === 'Not Available' ||
      body.whatsappAvailability === 'Not Checked'
        ? body.whatsappAvailability
        : 'Not Checked';

    const today = getDhakaDateString();
    const contactDate = String(body.contactDate || today).trim();

    const outcome = await withTransaction(async (client) => {
      let companyId = String(body.companyId || '').trim();
      let companyName = String(body.companyName || '').trim();

      if (!companyId) {
        if (!companyName) {
          return {
            status: 400,
            payload: { error: 'Select an existing company or enter a new company name.' },
          };
        }
        const existingCompany = await queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM companies WHERE tenant_id = $1 AND lower(name) = $2 AND deleted_at IS NULL`,
          [user.tenantId, companyName.toLowerCase()],
          client
        );

        if (existingCompany) {
          companyId = existingCompany.id;
          companyName = existingCompany.name;
        } else {
          companyId = crypto.randomUUID();
          await query(
            `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, website, address, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)`,
            [
              companyId,
              user.tenantId,
              companyName,
              String(body.businessCategory || 'General Business').trim(),
              phoneNumber,
              sanitizeExternalUrl(body.website) || '',
              String(body.address || '').trim(),
            ],
            client
          );
        }
      } else {
        if (!isValidUuid(companyId)) {
          return { status: 400, payload: { error: 'Selected company does not exist.' } };
        }
        const compRow = await queryOne<{ id: string; name: string }>(
          'SELECT id, name FROM companies WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
          [companyId, user.tenantId],
          client
        );
        if (!compRow) {
          return { status: 400, payload: { error: 'Selected company does not exist.' } };
        }
        companyName = compRow.name;
      }

      const leadId = crypto.randomUUID();
      const title = String(body.title || '').trim() || `${companyName} — ${services[0]}`;
      const dealValue =
        body.dealValue !== undefined && body.dealValue !== null && String(body.dealValue).trim() !== ''
          ? Number(body.dealValue)
          : null;

      const nextFollowupDate = body.nextFollowupDate ? String(body.nextFollowupDate).trim() : null;
      const nextFollowupTime = body.nextFollowupTime ? String(body.nextFollowupTime).trim() : '11:00';
      const interactionSummary = String(body.discussionNotes || '').trim();
      const interactionType = (body.interactionType || 'Phone Call') as ActivityType;

      await query(
        `INSERT INTO leads (
          id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
          whatsapp_availability, email, lead_source, priority, status, assigned_to, created_by,
          contact_date, last_followup_at, next_followup_date, next_followup_time, deal_value,
          conversion_date, lost_reason, closure_date, notes, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::date, $16::date, $17::date, $18, $19, $20::date, $21, $22::date, $23, FALSE)`,
        [
          leadId,
          user.tenantId,
          companyId,
          title,
          contactPerson,
          phoneNumber,
          String(body.whatsappNumber || '').trim(),
          whatsappAvailability,
          String(body.email || '').trim(),
          String(body.leadSource || 'Direct').trim(),
          (body.priority || 'Medium') as LeadPriority,
          status,
          assignedTo,
          user.id,
          contactDate,
          interactionSummary ? today : null,
          nextFollowupDate,
          nextFollowupDate ? nextFollowupTime : null,
          dealValue !== null && !Number.isNaN(dealValue) ? dealValue : null,
          body.conversionDate || null,
          body.lostReason || null,
          body.closureDate || null,
          String(body.notes || '').trim(),
        ],
        client
      );

      const serviceLookup = await query<{ id: string; name: string }>(
        'SELECT id, name FROM services WHERE tenant_id = $1',
        [user.tenantId],
        client
      );
      const serviceMap = new Map(serviceLookup.rows.map((s) => [s.name.toLowerCase(), s.id]));

      for (const sName of services) {
        await query(
          `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name) VALUES ($1, $2, $3, $4, $5)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            leadId,
            serviceMap.get(sName.toLowerCase()) ?? null,
            sName,
          ],
          client
        );
      }

      if (interactionSummary) {
        await query(
          `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, FALSE)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            leadId,
            companyId,
            user.id,
            interactionType,
            new Date().toISOString(),
            interactionSummary,
            'Initial discussion logged',
          ],
          client
        );
      }

      if (nextFollowupDate) {
        await query(
          `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, status, is_demo)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, 'Scheduled', FALSE)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            leadId,
            companyId,
            assignedTo,
            nextFollowupDate,
            nextFollowupTime,
            interactionType === 'WhatsApp' && whatsappAvailability === 'Available'
              ? 'WhatsApp'
              : 'Phone Call',
            `Initial follow-up for ${title}`,
          ],
          client
        );
      }

      if (assignedTo !== user.id) {
        await createNotification(
          user.tenantId,
          assignedTo,
          'New Lead Assigned',
          `New Lead Assigned: ${companyName}`,
          `${user.name} assigned "${title}" to you.`,
          leadId,
          null,
          client
        );
      }

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'LEAD_CREATED',
        'lead',
        leadId,
        `Created lead "${title}" under ${companyName}`,
        client
      );

      return { status: 201, payload: { id: leadId, companyId } };
    });

    res.status(outcome.status).json(outcome.payload);
  })
);

apiRouter.patch(
  '/leads/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const existing = await getScopedLeadRow(req.params.id, user);
    if (!existing) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canUserAccessLead(user, existing)) {
      res.status(403).json({ error: 'Forbidden: you cannot modify another employee’s lead.' });
      return;
    }

    const body = req.body || {};
    const nextStatus = (body.status ?? existing.status) as LeadStatus;
    const stageCheck = validateStageTransition(nextStatus, {
      conversionDate: body.conversionDate ?? existing.conversion_date,
      dealValue: body.dealValue !== undefined ? body.dealValue : existing.deal_value,
      lostReason: body.lostReason ?? existing.lost_reason,
      closureDate: body.closureDate ?? existing.closure_date,
    });
    if (!stageCheck.valid) {
      res.status(400).json({ error: stageCheck.error });
      return;
    }

    let nextAssignedTo = existing.assigned_to;
    if (body.assignedTo !== undefined && body.assignedTo !== existing.assigned_to) {
      if (user.role !== 'ADMIN' && user.role !== 'MANAGER') {
        res.status(403).json({ error: 'Only Admin or Manager can reassign leads.' });
        return;
      }
      nextAssignedTo = body.assignedTo || null;
    }

    const dealValue =
      body.dealValue !== undefined
        ? body.dealValue === null || String(body.dealValue).trim() === ''
          ? null
          : Number(body.dealValue)
        : existing.deal_value;

    await withTransaction(async (client) => {
      await query(
        `UPDATE leads SET
          title = $1, contact_person = $2, phone_number = $3, whatsapp_number = $4,
          whatsapp_availability = $5, email = $6, lead_source = $7, priority = $8,
          status = $9, assigned_to = $10, contact_date = $11::date, next_followup_date = $12::date,
          next_followup_time = $13, deal_value = $14, conversion_date = $15::date, lost_reason = $16,
          closure_date = $17::date, needs_review = $18, review_note = $19, notes = $20,
          updated_at = NOW()
         WHERE id = $21 AND tenant_id = $22`,
        [
          String(body.title ?? existing.title).trim(),
          String(body.contactPerson ?? existing.contact_person).trim(),
          String(body.phoneNumber ?? existing.phone_number).trim(),
          String(body.whatsappNumber ?? existing.whatsapp_number).trim(),
          body.whatsappAvailability ?? existing.whatsapp_availability,
          String(body.email ?? existing.email).trim(),
          String(body.leadSource ?? existing.lead_source).trim(),
          body.priority ?? existing.priority,
          nextStatus,
          nextAssignedTo,
          String(body.contactDate ?? existing.contact_date).trim(),
          body.nextFollowupDate !== undefined ? body.nextFollowupDate : existing.next_followup_date,
          body.nextFollowupTime !== undefined ? body.nextFollowupTime : existing.next_followup_time,
          dealValue,
          body.conversionDate !== undefined ? body.conversionDate : existing.conversion_date,
          body.lostReason !== undefined ? body.lostReason : existing.lost_reason,
          body.closureDate !== undefined ? body.closureDate : existing.closure_date,
          body.needsReview !== undefined ? Boolean(body.needsReview) : Boolean(existing.needs_review),
          body.reviewNote !== undefined ? body.reviewNote : existing.review_note,
          String(body.notes ?? existing.notes).trim(),
          existing.id,
          user.tenantId,
        ],
        client
      );

      if (Array.isArray(body.services) && body.services.length > 0) {
        await query(
          'DELETE FROM lead_services WHERE lead_id = $1 AND tenant_id = $2',
          [existing.id, user.tenantId],
          client
        );
        const serviceLookup = await query<{ id: string; name: string }>(
          'SELECT id, name FROM services WHERE tenant_id = $1',
          [user.tenantId],
          client
        );
        const serviceMap = new Map(serviceLookup.rows.map((s) => [s.name.toLowerCase(), s.id]));
        for (const sName of body.services) {
          const clean = String(sName).trim();
          if (clean) {
            await query(
              `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name) VALUES ($1, $2, $3, $4, $5)`,
              [
                crypto.randomUUID(),
                user.tenantId,
                existing.id,
                serviceMap.get(clean.toLowerCase()) ?? null,
                clean,
              ],
              client
            );
          }
        }
      }

      if (nextStatus !== existing.status) {
        const stageNote =
          nextStatus === 'Won'
            ? `Stage moved from ${existing.status} to Won (Conversion: ${body.conversionDate}).`
            : nextStatus === 'Lost'
            ? `Stage moved from ${existing.status} to Lost (Reason: ${body.lostReason}).`
            : `Stage moved from ${existing.status} to ${nextStatus}.`;

        await query(
          `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
           VALUES ($1, $2, $3, $4, $5, 'Note', $6::timestamptz, $7, $8, FALSE)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            existing.id,
            existing.company_id,
            user.id,
            new Date().toISOString(),
            stageNote,
            `Pipeline stage: ${nextStatus}`,
          ],
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'LEAD_STAGE_CHANGED',
          'lead',
          existing.id,
          `${existing.title}: ${existing.status} -> ${nextStatus}`,
          client
        );
      }

      if (nextAssignedTo && nextAssignedTo !== existing.assigned_to && nextAssignedTo !== user.id) {
        await createNotification(
          user.tenantId,
          nextAssignedTo,
          'Lead Reassigned',
          `Lead Assigned: ${existing.company_name}`,
          `${user.name} assigned "${existing.title}" to you.`,
          existing.id,
          null,
          client
        );
        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'LEAD_REASSIGNED',
          'lead',
          existing.id,
          `Reassigned "${existing.title}" to user ${nextAssignedTo}`,
          client
        );
      }
    });

    res.json({ ok: true });
  })
);

apiRouter.post(
  '/leads/bulk',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const rawIds: string[] = Array.isArray(req.body?.leadIds) ? req.body.leadIds : [];
    const leadIds = rawIds.filter((id) => isValidUuid(id));
    const action = String(req.body?.action || '');

    if (leadIds.length === 0) {
      res.status(400).json({ error: 'Select at least one valid lead.' });
      return;
    }

    if (action === 'assign') {
      const assignedTo = String(req.body?.assignedTo || '').trim();
      if (!isValidUuid(assignedTo)) {
        res.status(400).json({ error: 'Target employee is required.' });
        return;
      }
      await withTransaction(async (client) => {
        await query(
          `UPDATE leads SET assigned_to = $1, updated_at = NOW()
           WHERE id = ANY($2::uuid[]) AND tenant_id = $3 AND deleted_at IS NULL`,
          [assignedTo, leadIds, user.tenantId],
          client
        );
        await createNotification(
          user.tenantId,
          assignedTo,
          'Lead Reassigned',
          `${leadIds.length} Lead(s) Assigned`,
          `${user.name} bulk-assigned ${leadIds.length} lead(s) to you.`,
          leadIds[0],
          null,
          client
        );
        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'BULK_REASSIGN',
          'lead',
          leadIds.join(','),
          `Bulk assigned ${leadIds.length} leads to ${assignedTo}`,
          client
        );
      });
      res.json({ ok: true, count: leadIds.length });
      return;
    }

    if (action === 'status') {
      const status = String(req.body?.status || '') as LeadStatus;
      if (status === 'Won' || status === 'Lost') {
        res.status(400).json({
          error:
            'Bulk update cannot move leads directly to Won or Lost because conversion/lost details are required per lead.',
        });
        return;
      }
      await withTransaction(async (client) => {
        await query(
          `UPDATE leads SET status = $1, updated_at = NOW()
           WHERE id = ANY($2::uuid[]) AND tenant_id = $3 AND deleted_at IS NULL`,
          [status, leadIds, user.tenantId],
          client
        );
        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'BULK_STATUS_UPDATE',
          'lead',
          leadIds.join(','),
          `Bulk updated ${leadIds.length} leads to ${status}`,
          client
        );
      });
      res.json({ ok: true, count: leadIds.length });
      return;
    }

    res.status(400).json({ error: 'Unsupported bulk action.' });
  })
);

apiRouter.delete(
  '/leads/:id',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const existing = await getScopedLeadRow(req.params.id, user);
    if (!existing) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    await query(
      `UPDATE leads SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
      [existing.id, user.tenantId]
    );
    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'LEAD_SOFT_DELETED',
      'lead',
      existing.id,
      existing.title
    );
    res.json({ ok: true });
  })
);

// ==========================================
// ACTIVITIES ROUTES (APPEND-ONLY)
// ==========================================

apiRouter.get(
  '/activities',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const activityType = String(req.query.type || '').trim();
    const employeeId = String(req.query.employeeId || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const args: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const rowsRes = await query<Record<string, any>>(
      `SELECT a.*, c.name AS company_name, l.title AS lead_title, u.name AS employee_name
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = a.company_id
       JOIN users u ON u.id = a.employee_id
       WHERE a.tenant_id = $1 AND a.deleted_at IS NULL ${scopeClause}
       ORDER BY a.occurred_at DESC, a.created_at DESC`,
      args
    );

    const activities = rowsRes.rows
      .filter((a) => {
        if (activityType && a.activity_type !== activityType) return false;
        if (employeeId && a.employee_id !== employeeId) return false;
        if (q) {
          const hay = `${a.company_name} ${a.lead_title} ${a.summary} ${a.outcome} ${a.employee_name}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((a) => ({
        id: a.id,
        tenantId: a.tenant_id,
        leadId: a.lead_id,
        companyId: a.company_id,
        companyName: a.company_name,
        leadTitle: a.lead_title,
        employeeId: a.employee_id,
        employeeName: a.employee_name,
        activityType: a.activity_type,
        occurredAt: toIsoString(a.occurred_at),
        summary: a.summary,
        outcome: a.outcome,
        attachmentName: a.attachment_name,
        isDemo: Boolean(a.is_demo),
        createdAt: toIsoString(a.created_at),
      }));

    res.json({ activities });
  })
);

apiRouter.post(
  '/activities',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const leadId = String(req.body?.leadId || '').trim();
    const activityType = String(req.body?.activityType || 'Note').trim() as ActivityType;
    const summary = String(req.body?.summary || '').trim();
    const outcome = String(req.body?.outcome || '').trim();
    const attachmentName = req.body?.attachmentName ? String(req.body.attachmentName).trim() : null;
    const occurredAt = String(req.body?.occurredAt || new Date().toISOString()).trim();

    if (!leadId || !summary) {
      res.status(400).json({ error: 'Lead and discussion summary are required.' });
      return;
    }

    const lead = await getScopedLeadRow(leadId, user);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canUserAccessLead(user, lead)) {
      res.status(403).json({ error: 'Forbidden: cannot add activity to an unassigned lead.' });
      return;
    }

    const id = crypto.randomUUID();
    await withTransaction(async (client) => {
      await query(
        `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, attachment_name, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, $10, FALSE)`,
        [
          id,
          user.tenantId,
          lead.id,
          lead.company_id,
          user.id,
          activityType,
          occurredAt,
          summary,
          outcome,
          attachmentName,
        ],
        client
      );

      await query(
        `UPDATE leads SET last_followup_at = $1::date, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
        [occurredAt.slice(0, 10), lead.id, user.tenantId],
        client
      );

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'ACTIVITY_LOGGED',
        'activity',
        id,
        `${activityType} on ${lead.title}`,
        client
      );
    });

    res.status(201).json({ id });
  })
);

// ==========================================
// FOLLOW-UPS ROUTES
// ==========================================

apiRouter.get(
  '/followups',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const tab = String(req.query.tab || 'all');
    const today = getDhakaDateString();
    const scopeClause = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = $2' : '';
    const args: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const rowsRes = await query<Record<string, any>>(
      `SELECT f.*, c.name AS company_name, l.title AS lead_title, l.contact_person,
              l.phone_number, l.whatsapp_number, l.whatsapp_availability, l.status AS lead_status,
              u.name AS assigned_employee_name
       FROM followups f
       JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = f.company_id
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.tenant_id = $1 AND f.deleted_at IS NULL ${scopeClause}
       ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`,
      args
    );

    const servicesMap = await getLeadServicesMap(user.tenantId);
    const now = new Date();

    const enriched = rowsRes.rows.map((f) => {
      const sDate = String(f.scheduled_date).slice(0, 10);
      const overdue = isFollowupOverdue(
        sDate,
        f.scheduled_time,
        f.status as FollowupStatus,
        now
      );
      return {
        id: f.id,
        tenantId: f.tenant_id,
        leadId: f.lead_id,
        companyId: f.company_id,
        companyName: f.company_name,
        leadTitle: f.lead_title,
        leadStatus: f.lead_status,
        contactPerson: f.contact_person,
        phoneNumber: f.phone_number,
        whatsappNumber: f.whatsapp_number,
        whatsappAvailability: f.whatsapp_availability,
        services: servicesMap.get(f.lead_id) || [],
        assignedTo: f.assigned_to,
        assignedEmployeeName: f.assigned_employee_name,
        scheduledDate: sDate,
        scheduledTime: f.scheduled_time,
        method: f.method,
        purpose: f.purpose,
        reminderMinutes: Number(f.reminder_minutes),
        status: f.status,
        outcomeNotes: f.outcome_notes,
        completedAt: toIsoOrNull(f.completed_at),
        isOverdue: overdue,
        isDemo: Boolean(f.is_demo),
        createdAt: toIsoString(f.created_at),
      };
    });

    const filtered = enriched.filter((f) => {
      if (tab === 'today') {
        return f.scheduledDate === today && f.status !== 'Completed' && f.status !== 'Cancelled';
      }
      if (tab === 'upcoming') {
        return f.scheduledDate > today && f.status !== 'Completed' && f.status !== 'Cancelled';
      }
      if (tab === 'overdue') {
        return f.isOverdue;
      }
      if (tab === 'completed') {
        return f.status === 'Completed';
      }
      return true;
    });

    const counts = {
      today: enriched.filter(
        (f) => f.scheduledDate === today && f.status !== 'Completed' && f.status !== 'Cancelled'
      ).length,
      upcoming: enriched.filter(
        (f) => f.scheduledDate > today && f.status !== 'Completed' && f.status !== 'Cancelled'
      ).length,
      overdue: enriched.filter((f) => f.isOverdue).length,
      completed: enriched.filter((f) => f.status === 'Completed').length,
    };

    res.json({ followups: filtered, counts });
  })
);

apiRouter.post(
  '/followups',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const leadId = String(req.body?.leadId || '').trim();
    const scheduledDate = String(req.body?.scheduledDate || '').trim();
    const scheduledTime = String(req.body?.scheduledTime || '11:00').trim();
    const method = String(req.body?.method || 'Phone Call').trim() as ActivityType;
    const purpose = String(req.body?.purpose || '').trim();
    const reminderMinutes = Number(req.body?.reminderMinutes ?? 30);

    if (!leadId || !scheduledDate) {
      res.status(400).json({ error: 'Lead and scheduled date are required.' });
      return;
    }

    const lead = await getScopedLeadRow(leadId, user);
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    if (!canUserAccessLead(user, lead)) {
      res.status(403).json({ error: 'Forbidden: cannot schedule follow-up on unassigned lead.' });
      return;
    }

    const assignedTo =
      (user.role === 'ADMIN' || user.role === 'MANAGER') && req.body?.assignedTo
        ? String(req.body.assignedTo)
        : lead.assigned_to || user.id;

    const id = crypto.randomUUID();
    await withTransaction(async (client) => {
      await query(
        `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, reminder_minutes, status, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10, 'Scheduled', FALSE)`,
        [
          id,
          user.tenantId,
          lead.id,
          lead.company_id,
          assignedTo,
          scheduledDate,
          scheduledTime,
          method,
          purpose,
          reminderMinutes,
        ],
        client
      );

      await query(
        `UPDATE leads SET next_followup_date = $1::date, next_followup_time = $2, updated_at = NOW()
         WHERE id = $3 AND tenant_id = $4`,
        [scheduledDate, scheduledTime, lead.id, user.tenantId],
        client
      );

      if (method === 'Meeting') {
        await createNotification(
          user.tenantId,
          assignedTo,
          'Meeting Scheduled',
          `Meeting Scheduled: ${lead.company_name}`,
          `Scheduled on ${scheduledDate} at ${scheduledTime}.`,
          lead.id,
          null,
          client
        );
      }

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'FOLLOWUP_SCHEDULED',
        'followup',
        id,
        `Scheduled ${method} for ${lead.title} on ${scheduledDate}`,
        client
      );
    });

    res.status(201).json({ id });
  })
);

apiRouter.patch(
  '/followups/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Follow-up not found.' });
      return;
    }

    const existing = await queryOne<Record<string, any>>(
      `SELECT f.*, l.assigned_to AS lead_assigned_to, l.title AS lead_title, l.company_id
       FROM followups f
       JOIN leads l ON l.id = f.lead_id
       WHERE f.id = $1 AND f.tenant_id = $2 AND f.deleted_at IS NULL`,
      [req.params.id, user.tenantId]
    );

    if (!existing) {
      res.status(404).json({ error: 'Follow-up not found.' });
      return;
    }

    if (
      user.role === 'EMPLOYEE' &&
      existing.assigned_to !== user.id &&
      existing.lead_assigned_to !== user.id
    ) {
      res.status(403).json({ error: 'Forbidden: cannot update another employee’s follow-up.' });
      return;
    }

    const action = String(req.body?.action || '');
    const outcome = await withTransaction(async (client) => {
      if (action === 'complete') {
        const outcomeNotes = String(req.body?.outcomeNotes || '').trim();
        if (!outcomeNotes) {
          return {
            status: 400,
            payload: { error: 'Outcome notes are required when completing a follow-up.' },
          };
        }
        const nowIso = new Date().toISOString();
        await query(
          `UPDATE followups SET status = 'Completed', outcome_notes = $1, completed_at = $2::timestamptz
           WHERE id = $3 AND tenant_id = $4`,
          [outcomeNotes, nowIso, existing.id, user.tenantId],
          client
        );

        await query(
          `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, FALSE)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            existing.lead_id,
            existing.company_id,
            user.id,
            existing.method,
            nowIso,
            `Completed scheduled follow-up (${existing.purpose || existing.method}).`,
            outcomeNotes,
          ],
          client
        );

        await query(
          `UPDATE leads SET last_followup_at = $1::date, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
          [getDhakaDateString(), existing.lead_id, user.tenantId],
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'FOLLOWUP_COMPLETED',
          'followup',
          existing.id,
          `Completed follow-up for ${existing.lead_title} without altering lead Won/Lost status.`,
          client
        );
        return { status: 200, payload: { ok: true } };
      }

      if (action === 'reschedule') {
        const scheduledDate = String(req.body?.scheduledDate || '').trim();
        const scheduledTime = String(req.body?.scheduledTime || existing.scheduled_time).trim();
        if (!scheduledDate) {
          return { status: 400, payload: { error: 'New scheduled date is required.' } };
        }
        await query(
          `UPDATE followups SET scheduled_date = $1::date, scheduled_time = $2, status = 'Scheduled'
           WHERE id = $3 AND tenant_id = $4`,
          [scheduledDate, scheduledTime, existing.id, user.tenantId],
          client
        );

        await query(
          `UPDATE leads SET next_followup_date = $1::date, next_followup_time = $2, updated_at = NOW()
           WHERE id = $3 AND tenant_id = $4`,
          [scheduledDate, scheduledTime, existing.lead_id, user.tenantId],
          client
        );

        await logAudit(
          user.tenantId,
          user.id,
          user.name,
          'FOLLOWUP_RESCHEDULED',
          'followup',
          existing.id,
          `Rescheduled to ${scheduledDate} ${scheduledTime}`,
          client
        );
        return { status: 200, payload: { ok: true } };
      }

      return { status: 400, payload: { error: 'Unsupported follow-up action.' } };
    });

    res.status(outcome.status).json(outcome.payload);
  })
);

// ==========================================
// TEAM MANAGEMENT ROUTES
// ==========================================

apiRouter.get(
  '/team',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const [usersRes, leadsRes, followupsRes] = await Promise.all([
      query<Record<string, any>>(
        `SELECT id, tenant_id, name, email, phone, role, designation, is_active, is_demo, avatar_color, created_at
         FROM users WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC`,
        [user.tenantId]
      ),
      query<{ id: string; assigned_to: string | null; created_by: string; status: LeadStatus }>(
        'SELECT id, assigned_to, created_by, status FROM leads WHERE tenant_id = $1 AND deleted_at IS NULL',
        [user.tenantId]
      ),
      query<{
        id: string;
        assigned_to: string;
        scheduled_date: string;
        scheduled_time: string;
        status: FollowupStatus;
      }>(
        'SELECT id, assigned_to, scheduled_date, scheduled_time, status FROM followups WHERE tenant_id = $1 AND deleted_at IS NULL',
        [user.tenantId]
      ),
    ]);

    const now = new Date();
    const team = usersRes.rows.map((u) => {
      const assigned = leadsRes.rows.filter((l) => l.assigned_to === u.id);
      const created = leadsRes.rows.filter((l) => l.created_by === u.id);
      const empFollowups = followupsRes.rows.filter((f) => f.assigned_to === u.id);
      const completedFollowups = empFollowups.filter((f) => f.status === 'Completed').length;
      const overdueFollowups = empFollowups.filter((f) =>
        isFollowupOverdue(String(f.scheduled_date).slice(0, 10), f.scheduled_time, f.status, now)
      ).length;
      const conv = calculateConversionRates(assigned);

      return {
        id: u.id,
        tenantId: u.tenant_id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        designation: u.designation,
        isActive: Boolean(u.is_active),
        isDemo: Boolean(u.is_demo),
        avatarColor: u.avatar_color,
        createdAt: toIsoString(u.created_at),
        performance: {
          assignedLeads: assigned.length,
          createdLeads: created.length,
          completedFollowups,
          overdueFollowups,
          wonDeals: conv.wonLeads,
          lostDeals: assigned.filter((l) => l.status === 'Lost').length,
          qualifiedConversionRate: conv.qualifiedConversionRate,
          overallConversionRate: conv.overallConversionRate,
        },
      };
    });

    res.json({ team });
  })
);

apiRouter.get(
  '/team/:id',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const target = await queryOne<Record<string, any>>(
      `SELECT id, tenant_id, name, email, phone, role, designation, is_active, is_demo, avatar_color, created_at
       FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [req.params.id, user.tenantId]
    );

    if (!target) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const leadScope = user.role === 'EMPLOYEE' && target.id !== user.id ? 'AND 1 = 0' : '';
    const [leadRes, activityRes, allAssignedRes, servicesMap] = await Promise.all([
      query<Record<string, any>>(
        `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
         FROM leads l
         JOIN companies c ON c.id = l.company_id
         LEFT JOIN users u ON u.id = l.assigned_to
         WHERE l.assigned_to = $1 AND l.tenant_id = $2 AND l.deleted_at IS NULL ${leadScope}
         ORDER BY l.updated_at DESC`,
        [target.id, user.tenantId]
      ),
      query<Record<string, any>>(
        `SELECT a.*, c.name AS company_name, l.title AS lead_title
         FROM activities a
         JOIN leads l ON l.id = a.lead_id
         JOIN companies c ON c.id = a.company_id
         WHERE a.employee_id = $1 AND a.tenant_id = $2 AND a.deleted_at IS NULL ${
           user.role === 'EMPLOYEE' && target.id !== user.id ? 'AND 1 = 0' : ''
         }
         ORDER BY a.occurred_at DESC
         LIMIT 30`,
        [target.id, user.tenantId]
      ),
      query<{ status: LeadStatus }>(
        'SELECT status FROM leads WHERE assigned_to = $1 AND tenant_id = $2 AND deleted_at IS NULL',
        [target.id, user.tenantId]
      ),
      getLeadServicesMap(user.tenantId),
    ]);

    const conv = calculateConversionRates(allAssignedRes.rows);

    res.json({
      employee: {
        id: target.id,
        tenantId: target.tenant_id,
        name: target.name,
        email: target.email,
        phone: target.phone,
        role: target.role,
        designation: target.designation,
        isActive: Boolean(target.is_active),
        isDemo: Boolean(target.is_demo),
        avatarColor: target.avatar_color,
        createdAt: toIsoString(target.created_at),
      },
      performance: {
        assignedLeads: allAssignedRes.rows.length,
        wonDeals: conv.wonLeads,
        lostDeals: allAssignedRes.rows.filter((l) => l.status === 'Lost').length,
        qualifiedConversionRate: conv.qualifiedConversionRate,
        overallConversionRate: conv.overallConversionRate,
      },
      leads: leadRes.rows.map((r) => mapLeadRow(r, servicesMap)),
      activities: activityRes.rows.map((a) => ({
        id: a.id,
        leadId: a.lead_id,
        companyName: a.company_name,
        leadTitle: a.lead_title,
        activityType: a.activity_type,
        occurredAt: toIsoString(a.occurred_at),
        summary: a.summary,
        outcome: a.outcome,
      })),
    });
  })
);

apiRouter.post(
  '/team',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const role = String(req.body?.role || 'EMPLOYEE') as UserRole;
    const designation = String(req.body?.designation || 'Sales Executive').trim();
    const password = String(req.body?.password || '').trim();

    if (!name || !email || !password) {
      res.status(400).json({ error: 'Name, email, and initial password are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Initial password must be at least 8 characters.' });
      return;
    }
    if (!['ADMIN', 'MANAGER', 'EMPLOYEE'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }

    const dup = await queryOne<{ id: string }>(
      'SELECT id FROM users WHERE tenant_id = $1 AND lower(email) = $2 AND deleted_at IS NULL',
      [user.tenantId, email]
    );
    if (dup) {
      res.status(409).json({ error: 'An employee with this email already exists.' });
      return;
    }

    const roleRow = await queryOne<{ id: string }>(
      'SELECT id FROM roles WHERE tenant_id = $1 AND name = $2',
      [user.tenantId, role]
    );

    const id = crypto.randomUUID();
    const colors = ['#079FE0', '#111827', '#0F766E', '#B45309', '#4338CA'];
    const avatarColor = colors[Math.floor(Math.random() * colors.length)];

    await query(
      `INSERT INTO users (id, tenant_id, role_id, name, email, phone, role, designation, password_hash, is_active, is_demo, avatar_color)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, FALSE, $10)`,
      [
        id,
        user.tenantId,
        roleRow?.id ?? null,
        name,
        email,
        phone,
        role,
        designation,
        hashPassword(password),
        avatarColor,
      ]
    );

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'EMPLOYEE_CREATED',
      'user',
      id,
      `Added ${name} (${role})`
    );
    res.status(201).json({ id });
  })
);

apiRouter.patch(
  '/team/:id',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const target = await queryOne<Record<string, any>>(
      'SELECT * FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [req.params.id, user.tenantId]
    );

    if (!target) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const name = String(req.body?.name ?? target.name).trim();
    const phone = String(req.body?.phone ?? target.phone).trim();
    const designation = String(req.body?.designation ?? target.designation).trim();
    const role = (req.body?.role ?? target.role) as UserRole;
    if (!['ADMIN', 'MANAGER', 'EMPLOYEE'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const isActive =
      req.body?.isActive !== undefined ? Boolean(req.body.isActive) : Boolean(target.is_active);
    const newPassword = String(req.body?.password || '').trim();

    if (target.id === user.id && !isActive) {
      res.status(400).json({ error: 'You cannot deactivate your own active admin account.' });
      return;
    }

    const roleRow = await queryOne<{ id: string }>(
      'SELECT id FROM roles WHERE tenant_id = $1 AND name = $2',
      [user.tenantId, role]
    );

    if (newPassword) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      await query(
        `UPDATE users SET name = $1, phone = $2, designation = $3, role = $4, role_id = $5, is_active = $6, password_hash = $7
         WHERE id = $8 AND tenant_id = $9`,
        [
          name,
          phone,
          designation,
          role,
          roleRow?.id ?? target.role_id,
          isActive,
          hashPassword(newPassword),
          target.id,
          user.tenantId,
        ]
      );
    } else {
      await query(
        `UPDATE users SET name = $1, phone = $2, designation = $3, role = $4, role_id = $5, is_active = $6
         WHERE id = $7 AND tenant_id = $8`,
        [name, phone, designation, role, roleRow?.id ?? target.role_id, isActive, target.id, user.tenantId]
      );
    }

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      isActive ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
      'user',
      target.id,
      `${name} (${role}) active=${Boolean(isActive)}`
    );
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/team/:id/reassign',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const fromId = req.params.id;
    const toId = String(req.body?.toEmployeeId || '').trim();
    if (!isValidUuid(fromId) || !isValidUuid(toId) || toId === fromId) {
      res.status(400).json({ error: 'Select a different active target employee.' });
      return;
    }

    const targetUser = await queryOne<{ id: string; name: string; is_active: boolean }>(
      'SELECT id, name, is_active FROM users WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
      [toId, user.tenantId]
    );
    if (!targetUser || !targetUser.is_active) {
      res.status(400).json({ error: 'Target employee must be active.' });
      return;
    }

    const reassignedCount = await withTransaction(async (client) => {
      const updateLeads = await query(
        `UPDATE leads SET assigned_to = $1, updated_at = NOW()
         WHERE tenant_id = $2 AND assigned_to = $3 AND status NOT IN ('Won', 'Lost') AND deleted_at IS NULL`,
        [toId, user.tenantId, fromId],
        client
      );

      await query(
        `UPDATE followups SET assigned_to = $1
         WHERE tenant_id = $2 AND assigned_to = $3 AND status = 'Scheduled' AND deleted_at IS NULL`,
        [toId, user.tenantId, fromId],
        client
      );

      const changes = updateLeads.rowCount || 0;
      await createNotification(
        user.tenantId,
        toId,
        'Lead Reassigned',
        'Open Leads Reassigned to You',
        `${user.name} reassigned ${changes} open lead(s) to you.`,
        null,
        null,
        client
      );
      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'TEAM_LEADS_REASSIGNED',
        'user',
        fromId,
        `Reassigned ${changes} open leads from ${fromId} to ${targetUser.name}`,
        client
      );
      return changes;
    });

    res.json({ ok: true, reassignedCount });
  })
);

// ==========================================
// REPORTS & ANALYTICS ROUTES
// ==========================================

apiRouter.get(
  '/reports',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();
    const employeeId = String(req.query.employeeId || '').trim();
    const serviceFilter = String(req.query.service || '').trim();
    const categoryFilter = String(req.query.category || '').trim();

    const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = $2' : '';
    const args: unknown[] =
      user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

    const fScope = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = $2' : '';

    const [rowsRes, servicesMap, fRes] = await Promise.all([
      query<Record<string, any>>(
        `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
         FROM leads l
         JOIN companies c ON c.id = l.company_id
         LEFT JOIN users u ON u.id = l.assigned_to
         WHERE l.tenant_id = $1 AND l.deleted_at IS NULL ${scopeClause}`,
        args
      ),
      getLeadServicesMap(user.tenantId),
      query<Record<string, any>>(
        `SELECT f.*, u.name AS employee_name FROM followups f
         LEFT JOIN users u ON u.id = f.assigned_to
         WHERE f.tenant_id = $1 AND f.deleted_at IS NULL ${fScope}`,
        args
      ),
    ]);

    let leads = rowsRes.rows.map((r) => mapLeadRow(r, servicesMap));

    leads = leads.filter((l) => {
      if (dateFrom && l.contactDate < dateFrom) return false;
      if (dateTo && l.contactDate > dateTo) return false;
      if (employeeId && l.assignedTo !== employeeId) return false;
      if (serviceFilter && !l.services.includes(serviceFilter)) return false;
      if (categoryFilter && l.businessCategory !== categoryFilter) return false;
      return true;
    });

    const monthlyMap = new Map<
      string,
      { month: string; created: number; qualified: number; won: number; lost: number; revenueBdt: number }
    >();
    for (const l of leads) {
      const month = l.contactDate.slice(0, 7) || 'Unknown';
      const cur = monthlyMap.get(month) || {
        month,
        created: 0,
        qualified: 0,
        won: 0,
        lost: 0,
        revenueBdt: 0,
      };
      cur.created += 1;
      if (
        ['Interested', 'Meeting Scheduled', 'Proposal Sent', 'Negotiation', 'Won'].includes(
          l.status
        )
      ) {
        cur.qualified += 1;
      }
      if (l.status === 'Won') {
        cur.won += 1;
        if (l.dealValue !== null) cur.revenueBdt += l.dealValue;
      }
      if (l.status === 'Lost') cur.lost += 1;
      monthlyMap.set(month, cur);
    }

    const empMap = new Map<string, { employeeName: string; leads: typeof leads }>();
    for (const l of leads) {
      const key = l.assignedEmployeeName || 'Unassigned';
      let cur = empMap.get(key);
      if (!cur) {
        cur = { employeeName: key, leads: [] };
        empMap.set(key, cur);
      }
      cur.leads.push(l);
    }
    const employeePerformance = Array.from(empMap.values()).map((e) => {
      const conv = calculateConversionRates(e.leads);
      const revenueBdt = e.leads
        .filter((l) => l.status === 'Won' && l.dealValue !== null)
        .reduce((acc, l) => acc + (l.dealValue || 0), 0);
      return {
        employeeName: e.employeeName,
        totalLeads: conv.totalLeads,
        qualifiedLeads: conv.qualifiedLeads,
        wonLeads: conv.wonLeads,
        lostLeads: e.leads.filter((l) => l.status === 'Lost').length,
        qualifiedConversionRate: conv.qualifiedConversionRate,
        overallConversionRate: conv.overallConversionRate,
        revenueBdt,
      };
    });

    const serviceStatsMap = new Map<
      string,
      { service: string; total: number; won: number; revenueBdt: number }
    >();
    for (const l of leads) {
      for (const s of l.services) {
        const cur = serviceStatsMap.get(s) || { service: s, total: 0, won: 0, revenueBdt: 0 };
        cur.total += 1;
        if (l.status === 'Won') {
          cur.won += 1;
          if (l.dealValue !== null) cur.revenueBdt += l.dealValue;
        }
        serviceStatsMap.set(s, cur);
      }
    }

    const catStatsMap = new Map<
      string,
      { category: string; total: number; won: number; revenueBdt: number }
    >();
    for (const l of leads) {
      const cat = l.businessCategory || 'General Business';
      const cur = catStatsMap.get(cat) || { category: cat, total: 0, won: 0, revenueBdt: 0 };
      cur.total += 1;
      if (l.status === 'Won') {
        cur.won += 1;
        if (l.dealValue !== null) cur.revenueBdt += l.dealValue;
      }
      catStatsMap.set(cat, cur);
    }

    const conversionSummary = calculateConversionRates(leads);

    const now = new Date();
    const fRows = fRes.rows;
    const followupPerformance = {
      totalScheduled: fRows.length,
      completed: fRows.filter((f) => f.status === 'Completed').length,
      overdue: fRows.filter((f) =>
        isFollowupOverdue(
          String(f.scheduled_date).slice(0, 10),
          f.scheduled_time,
          f.status as FollowupStatus,
          now
        )
      ).length,
      pendingOnTime: fRows.filter(
        (f) =>
          f.status === 'Scheduled' &&
          !isFollowupOverdue(
            String(f.scheduled_date).slice(0, 10),
            f.scheduled_time,
            f.status as FollowupStatus,
            now
          )
      ).length,
    };

    const lostMap = new Map<string, number>();
    for (const l of leads.filter((x) => x.status === 'Lost')) {
      const reason = l.lostReason || 'Unspecified';
      lostMap.set(reason, (lostMap.get(reason) || 0) + 1);
    }

    const sourceMap = new Map<string, { source: string; total: number; won: number }>();
    for (const l of leads) {
      const src = l.leadSource || 'Direct';
      const cur = sourceMap.get(src) || { source: src, total: 0, won: 0 };
      cur.total += 1;
      if (l.status === 'Won') cur.won += 1;
      sourceMap.set(src, cur);
    }

    const totalRevenueBdt = leads
      .filter((l) => l.status === 'Won' && l.dealValue !== null)
      .reduce((acc, l) => acc + (l.dealValue || 0), 0);

    res.json({
      conversionSummary: { ...conversionSummary, totalRevenueBdt },
      monthlyReport: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      employeePerformance,
      serviceWiseLeads: Array.from(serviceStatsMap.values()).sort((a, b) => b.total - a.total),
      businessCategoryReport: Array.from(catStatsMap.values()).sort((a, b) => b.total - a.total),
      followupPerformance,
      lostLeadAnalysis: Array.from(lostMap.entries()).map(([reason, count]) => ({ reason, count })),
      leadSourceReport: Array.from(sourceMap.values()).sort((a, b) => b.total - a.total),
    });
  })
);

// ==========================================
// IMPORT / EXPORT ROUTES
// ==========================================

apiRouter.post(
  '/import/preview',
  requireAuth,
  rateLimit(20, 60_000),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const rows: Array<Record<string, string>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const columnMap: Record<string, string> = req.body?.columnMap || {};

    if (rows.length === 0) {
      res.status(400).json({ error: 'No spreadsheet rows provided.' });
      return;
    }

    const [existingLeadRes, servicesMap] = await Promise.all([
      query<{ id: string; company_name: string; phone_number: string }>(
        `SELECT l.id, c.name AS company_name, l.phone_number
         FROM leads l JOIN companies c ON c.id = l.company_id
         WHERE l.tenant_id = $1 AND l.deleted_at IS NULL`,
        [user.tenantId]
      ),
      getLeadServicesMap(user.tenantId),
    ]);

    const existingLeads = existingLeadRes.rows.map((r) => ({
      id: r.id,
      companyName: r.company_name,
      phoneNumber: r.phone_number,
      services: servicesMap.get(r.id) || [],
    }));

    const preview = rows.slice(0, 200).map((rawRow, idx) => {
      const normalized = normalizeImportRow(rawRow, columnMap);
      const errors: string[] = [];
      if (!normalized.companyName) errors.push('Missing Company Name');
      if (!normalized.phoneNumber) errors.push('Missing Phone Number');
      const duplicateWarning = detectDuplicateLead(
        {
          companyName: normalized.companyName,
          phoneNumber: normalized.phoneNumber,
          services: normalized.services,
        },
        existingLeads
      );
      return {
        rowIndex: idx + 1,
        rawRow,
        normalized,
        errors,
        duplicateWarning,
      };
    });

    res.json({
      preview,
      summary: {
        totalRows: preview.length,
        validRows: preview.filter((p) => p.errors.length === 0).length,
        errorRows: preview.filter((p) => p.errors.length > 0).length,
        duplicateWarnings: preview.filter((p) => p.duplicateWarning !== null).length,
        flaggedForReview: preview.filter((p) => p.normalized.needsReview).length,
      },
    });
  })
);

apiRouter.post(
  '/import/confirm',
  requireAuth,
  rateLimit(20, 60_000),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const fileName = String(req.body?.fileName || 'spreadsheet-import.csv').trim();
    const rows: Array<Record<string, string>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const columnMap: Record<string, string> = req.body?.columnMap || {};

    if (rows.length === 0) {
      res.status(400).json({ error: 'No rows to import.' });
      return;
    }

    const batchId = crypto.randomUUID();
    const [teamRes, existingLeadRes, servicesMap] = await Promise.all([
      query<{ id: string; name: string }>(
        'SELECT id, name FROM users WHERE tenant_id = $1 AND deleted_at IS NULL',
        [user.tenantId]
      ),
      query<{ id: string; company_name: string; phone_number: string }>(
        `SELECT l.id, c.name AS company_name, l.phone_number
         FROM leads l JOIN companies c ON c.id = l.company_id
         WHERE l.tenant_id = $1 AND l.deleted_at IS NULL`,
        [user.tenantId]
      ),
      getLeadServicesMap(user.tenantId),
    ]);

    const teamByName = new Map(teamRes.rows.map((u) => [u.name.toLowerCase(), u.id]));
    const existingLeads = existingLeadRes.rows.map((r) => ({
      id: r.id,
      companyName: r.company_name,
      phoneNumber: r.phone_number,
      services: servicesMap.get(r.id) || [],
    }));

    let importedCount = 0;
    let skippedCount = 0;
    let flaggedForReviewCount = 0;
    let duplicateWarningsCount = 0;

    await withTransaction(async (client) => {
      for (let i = 0; i < rows.length; i++) {
        const rawRow = rows[i];
        const norm = normalizeImportRow(rawRow, columnMap);
        if (!norm.companyName || !norm.phoneNumber) {
          skippedCount += 1;
          continue;
        }

        const dupWarn = detectDuplicateLead(
          {
            companyName: norm.companyName,
            phoneNumber: norm.phoneNumber,
            services: norm.services,
          },
          existingLeads
        );
        if (dupWarn) duplicateWarningsCount += 1;
        if (norm.needsReview) flaggedForReviewCount += 1;

        const comp = await queryOne<{ id: string }>(
          'SELECT id FROM companies WHERE tenant_id = $1 AND lower(name) = $2 AND deleted_at IS NULL',
          [user.tenantId, norm.companyName.toLowerCase()],
          client
        );

        let companyId = comp?.id;
        if (!companyId) {
          companyId = crypto.randomUUID();
          await query(
            `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, address, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6, FALSE)`,
            [
              companyId,
              user.tenantId,
              norm.companyName,
              norm.businessCategory,
              norm.phoneNumber,
              norm.address,
            ],
            client
          );
        }

        const assignedId =
          (norm.contactedBy && teamByName.get(norm.contactedBy.toLowerCase())) || user.id;

        const leadId = crypto.randomUUID();
        const leadServices = norm.services.length > 0 ? norm.services : ['Website Development'];
        const title = `${norm.companyName} — ${leadServices.join(' + ')}`;

        await query(
          `INSERT INTO leads (
            id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
            whatsapp_availability, lead_source, priority, status, assigned_to, created_by,
            contact_date, last_followup_at, next_followup_date, needs_review, review_note, notes, is_demo
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Spreadsheet Import', 'Medium', $9, $10, $11, $12::date, $13::date, $14::date, $15, $16, $17, FALSE)`,
          [
            leadId,
            user.tenantId,
            companyId,
            title,
            norm.companyName,
            norm.phoneNumber,
            norm.whatsappAvailability === 'Available' ? norm.phoneNumber : '',
            norm.whatsappAvailability,
            norm.leadStatus,
            assignedId,
            user.id,
            norm.contactDate,
            norm.lastFollowupDate,
            norm.nextFollowupDate,
            Boolean(norm.needsReview),
            norm.reviewReason,
            norm.discussionSummary ? `Imported note: ${norm.discussionSummary}` : '',
          ],
          client
        );

        for (const s of leadServices) {
          await query(
            `INSERT INTO lead_services (id, tenant_id, lead_id, service_name) VALUES ($1, $2, $3, $4)`,
            [crypto.randomUUID(), user.tenantId, leadId, s],
            client
          );
        }

        if (norm.discussionSummary) {
          await query(
            `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9, FALSE)`,
            [
              crypto.randomUUID(),
              user.tenantId,
              leadId,
              companyId,
              assignedId,
              norm.interactionType,
              `${norm.contactDate}T12:00:00+06:00`,
              norm.discussionSummary,
              norm.rawStatus ? `Original Sheet Status: ${norm.rawStatus}` : 'Imported record',
            ],
            client
          );
        }

        if (norm.nextFollowupDate) {
          await query(
            `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, status, is_demo)
             VALUES ($1, $2, $3, $4, $5, $6::date, '11:00', $7, $8, 'Scheduled', FALSE)`,
            [
              crypto.randomUUID(),
              user.tenantId,
              leadId,
              companyId,
              assignedId,
              norm.nextFollowupDate,
              norm.whatsappAvailability === 'Available' ? 'WhatsApp' : 'Phone Call',
              'Imported scheduled follow-up',
            ],
            client
          );
        }

        await query(
          `INSERT INTO import_archives (
            id, tenant_id, batch_id, file_name, row_index, raw_data_json, normalized_status,
            whatsapp_availability, needs_review, review_reason, duplicate_warning, imported_lead_id
          ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12)`,
          [
            crypto.randomUUID(),
            user.tenantId,
            batchId,
            fileName,
            i + 1,
            JSON.stringify(rawRow),
            norm.leadStatus,
            norm.whatsappAvailability,
            Boolean(norm.needsReview),
            norm.reviewReason,
            dupWarn,
            leadId,
          ],
          client
        );

        existingLeads.push({
          id: leadId,
          companyName: norm.companyName,
          phoneNumber: norm.phoneNumber,
          services: leadServices,
        });
        importedCount += 1;
      }

      await logAudit(
        user.tenantId,
        user.id,
        user.name,
        'SPREADSHEET_IMPORTED',
        'import_batch',
        batchId,
        `Imported ${importedCount} leads from ${fileName} (${flaggedForReviewCount} flagged for review)`,
        client
      );
    });

    res.status(201).json({
      batchId,
      importedCount,
      skippedCount,
      flaggedForReviewCount,
      duplicateWarningsCount,
    });
  })
);

apiRouter.get(
  '/import/archives',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const rowsRes = await query<Record<string, any>>(
      `SELECT * FROM import_archives WHERE tenant_id = $1 ORDER BY created_at DESC, row_index ASC LIMIT 100`,
      [user.tenantId]
    );

    res.json({
      archives: rowsRes.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        batchId: r.batch_id,
        fileName: r.file_name,
        rowIndex: Number(r.row_index),
        rawDataJson:
          typeof r.raw_data_json === 'string'
            ? r.raw_data_json
            : JSON.stringify(r.raw_data_json || {}),
        normalizedStatus: r.normalized_status,
        whatsappAvailability: r.whatsapp_availability,
        needsReview: Boolean(r.needs_review),
        reviewReason: r.review_reason,
        duplicateWarning: r.duplicate_warning,
        importedLeadId: r.imported_lead_id,
        createdAt: toIsoString(r.created_at),
      })),
    });
  })
);

// ==========================================
// NOTIFICATIONS ROUTES
// ==========================================

apiRouter.get(
  '/notifications',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const rowsRes = await query<Record<string, any>>(
      `SELECT * FROM notifications WHERE tenant_id = $1 AND user_id = $2
       ORDER BY is_read ASC, created_at DESC LIMIT 50`,
      [user.tenantId, user.id]
    );

    res.json({
      notifications: rowsRes.rows.map((n) => ({
        id: n.id,
        tenantId: n.tenant_id,
        userId: n.user_id,
        type: n.type,
        title: n.title,
        message: n.message,
        leadId: n.lead_id,
        taskId: n.task_id || null,
        isRead: Boolean(n.is_read),
        createdAt: toIsoString(n.created_at),
      })),
    });
  })
);

apiRouter.patch(
  '/notifications/:id/read',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    if (!isValidUuid(req.params.id)) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    await query(
      `UPDATE notifications SET is_read = TRUE WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
      [req.params.id, user.id, user.tenantId]
    );
    res.json({ ok: true });
  })
);

apiRouter.post(
  '/notifications/read-all',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    await query(`UPDATE notifications SET is_read = TRUE WHERE user_id = $1 AND tenant_id = $2`, [
      user.id,
      user.tenantId,
    ]);
    res.json({ ok: true });
  })
);

// ==========================================
// SETTINGS, ROLES & AUDIT LOGS
// ==========================================

apiRouter.get(
  '/settings',
  requireAuth,
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const [categoriesRes, servicesRes, sourcesRes, lostReasonsRes, rolesRes, permsRes, tenant] =
      await Promise.all([
        query('SELECT id, name, is_active FROM business_categories WHERE tenant_id = $1 ORDER BY name', [
          user.tenantId,
        ]),
        query(
          'SELECT id, name, description, is_active FROM services WHERE tenant_id = $1 ORDER BY name',
          [user.tenantId]
        ),
        query('SELECT id, name, is_active FROM lead_sources WHERE tenant_id = $1 ORDER BY name', [
          user.tenantId,
        ]),
        query('SELECT id, name, is_active FROM lost_reasons WHERE tenant_id = $1 ORDER BY name', [
          user.tenantId,
        ]),
        query<{ id: string; name: string; description: string }>(
          'SELECT id, name, description FROM roles WHERE tenant_id = $1',
          [user.tenantId]
        ),
        query<{ role_id: string; permission_key: string; allowed: boolean }>(
          'SELECT role_id, permission_key, allowed FROM permissions WHERE tenant_id = $1 ORDER BY permission_key',
          [user.tenantId]
        ),
        getTenantRow(user.tenantId),
      ]);

    res.json({
      tenant,
      categories: categoriesRes.rows,
      services: servicesRes.rows,
      sources: sourcesRes.rows,
      lostReasons: lostReasonsRes.rows,
      roles: rolesRes.rows.map((r) => ({
        ...r,
        permissions: permsRes.rows
          .filter((p) => p.role_id === r.id)
          .map((p) => ({ key: p.permission_key, allowed: Boolean(p.allowed) })),
      })),
    });
  })
);

apiRouter.patch(
  '/settings/organization',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const current = await getTenantRow(user.tenantId);
    if (!current) {
      res.status(404).json({ error: 'Tenant not found.' });
      return;
    }

    const name = String(req.body?.name ?? current.name).trim();
    const tagline = String(req.body?.tagline ?? current.tagline).trim();
    const email = String(req.body?.email ?? current.email).trim();
    const phonePrimary = String(req.body?.phonePrimary ?? current.phonePrimary).trim();
    const phoneSecondary = String(req.body?.phoneSecondary ?? current.phoneSecondary).trim();
    const website = sanitizeExternalUrl(req.body?.website ?? current.website) || current.website;
    const address = String(req.body?.address ?? current.address).trim();
    const notificationPrefs = req.body?.notificationPrefs
      ? JSON.stringify({
          ...current.notificationPrefs,
          ...req.body.notificationPrefs,
          // Never simulate connected external integrations without real credentials
          emailIntegrationConnected: false,
          whatsappApiConnected: false,
          googleCalendarConnected: false,
        })
      : JSON.stringify(current.notificationPrefs);

    await query(
      `UPDATE tenants SET name = $1, tagline = $2, email = $3, phone_primary = $4, phone_secondary = $5,
              website = $6, address = $7, notification_prefs_json = $8::jsonb
       WHERE id = $9`,
      [name, tagline, email, phonePrimary, phoneSecondary, website, address, notificationPrefs, user.tenantId]
    );

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'SETTINGS_UPDATED',
      'tenant',
      user.tenantId,
      'Updated organization settings'
    );
    res.json({ tenant: await getTenantRow(user.tenantId) });
  })
);

apiRouter.post(
  '/settings/master',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const type = String(req.body?.type || '');
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Option name is required.' });
      return;
    }

    const id = crypto.randomUUID();
    if (type === 'category') {
      await query('INSERT INTO business_categories (id, tenant_id, name) VALUES ($1, $2, $3)', [
        id,
        user.tenantId,
        name,
      ]);
    } else if (type === 'service') {
      await query(
        'INSERT INTO services (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)',
        [id, user.tenantId, name, description]
      );
    } else if (type === 'source') {
      await query('INSERT INTO lead_sources (id, tenant_id, name) VALUES ($1, $2, $3)', [
        id,
        user.tenantId,
        name,
      ]);
    } else if (type === 'lostReason') {
      await query('INSERT INTO lost_reasons (id, tenant_id, name) VALUES ($1, $2, $3)', [
        id,
        user.tenantId,
        name,
      ]);
    } else {
      res.status(400).json({ error: 'Invalid master option type.' });
      return;
    }

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'MASTER_OPTION_ADDED',
      type,
      id,
      `Added "${name}"`
    );
    res.status(201).json({ id });
  })
);

apiRouter.get(
  '/audit-logs',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const rowsRes = await query<Record<string, any>>(
      'SELECT * FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100',
      [user.tenantId]
    );

    res.json({
      logs: rowsRes.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        actorId: r.actor_id,
        actorName: r.actor_name,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        details: r.details,
        createdAt: toIsoString(r.created_at),
      })),
    });
  })
);

apiRouter.get(
  '/backup/export',
  requireAuth,
  requireRole('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const [
      tenant,
      companies,
      leads,
      leadServices,
      activities,
      followups,
      importArchives,
      tasks,
      taskAssignments,
      proofSubmissions,
      officeSchedules,
      officeScheduleDays,
      attendanceRecords,
      attendanceCorrections,
    ] = await Promise.all([
      getTenantRow(user.tenantId),
      query('SELECT * FROM companies WHERE tenant_id = $1 AND deleted_at IS NULL', [user.tenantId]),
      query('SELECT * FROM leads WHERE tenant_id = $1 AND deleted_at IS NULL', [user.tenantId]),
      query('SELECT * FROM lead_services WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM activities WHERE tenant_id = $1 AND deleted_at IS NULL', [user.tenantId]),
      query('SELECT * FROM followups WHERE tenant_id = $1 AND deleted_at IS NULL', [user.tenantId]),
      query('SELECT * FROM import_archives WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM tasks WHERE tenant_id = $1 AND deleted_at IS NULL', [user.tenantId]),
      query('SELECT * FROM task_assignments WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM proof_submissions WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM office_schedules WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM office_schedule_days WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM attendance_records WHERE tenant_id = $1', [user.tenantId]),
      query('SELECT * FROM attendance_corrections WHERE tenant_id = $1', [user.tenantId]),
    ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      tenant,
      companies: companies.rows,
      leads: leads.rows,
      leadServices: leadServices.rows,
      activities: activities.rows,
      followups: followups.rows,
      importArchives: importArchives.rows,
      tasks: tasks.rows,
      taskAssignments: taskAssignments.rows,
      proofSubmissions: proofSubmissions.rows,
      officeSchedules: officeSchedules.rows,
      officeScheduleDays: officeScheduleDays.rows,
      attendanceRecords: attendanceRecords.rows,
      attendanceCorrections: attendanceCorrections.rows,
    };

    await logAudit(
      user.tenantId,
      user.id,
      user.name,
      'BACKUP_EXPORTED',
      'tenant',
      user.tenantId,
      'Exported tenant JSON backup'
    );
    res.json(payload);
  })
);

// ==========================================
// PROOFLY MODULE ROUTES
// ==========================================
apiRouter.use('/proofly', prooflyRouter);

// API-scoped error handler (JSON, never leaks stack traces)
apiRouter.use(
  (
    err: any,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    console.error('[API Error]', err);
    if (res.headersSent) return;
    if (err?.code === '22P02') {
      res.status(400).json({ error: 'Invalid identifier or parameter format.' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
);
