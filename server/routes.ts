import crypto from 'node:crypto';
import express, { type Response } from 'express';
import { db, DEFAULT_TENANT_ID } from './db';
import {
  clearSessionCookie,
  createSessionToken,
  csrfGuard,
  hashPassword,
  isWorkspaceInitialized,
  logAudit,
  rateLimit,
  requireAuth,
  requireRole,
  resolveSessionUser,
  setSessionCookie,
  verifyEnvPasscode,
  verifyPassword,
  type AuthRequest,
} from './auth';
import {
  calculateConversionRates,
  detectDuplicateLead,
  getDhakaDateString,
  isFollowupOverdue,
  normalizeImportRow,
  sanitizeExternalUrl,
  validateStageTransition,
} from '../src/shared/crmRules';
import type {
  ActivityType,
  FollowupStatus,
  LeadPriority,
  LeadStatus,
  UserRole,
  WhatsAppAvailability,
} from '../src/shared/types';

export const apiRouter = express.Router();

apiRouter.use(csrfGuard);

function getTenantRow(tenantId: string = DEFAULT_TENANT_ID) {
  const row = db
    .prepare('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL')
    .get(tenantId) as Record<string, any> | undefined;
  if (!row) return null;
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
    notificationPrefs: JSON.parse(row.notification_prefs_json || '{}'),
    isDemoMode: true,
  };
}

function getLeadServicesMap(tenantId: string): Map<string, string[]> {
  const rows = db
    .prepare('SELECT lead_id, service_name FROM lead_services WHERE tenant_id = ?')
    .all(tenantId) as Array<{ lead_id: string; service_name: string }>;
  const map = new Map<string, string[]>();
  for (const r of rows) {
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
    contactDate: row.contact_date,
    lastFollowupAt: row.last_followup_at,
    nextFollowupDate: row.next_followup_date,
    nextFollowupTime: row.next_followup_time,
    dealValue: row.deal_value !== null && row.deal_value !== undefined ? Number(row.deal_value) : null,
    conversionDate: row.conversion_date,
    lostReason: row.lost_reason,
    closureDate: row.closure_date,
    needsReview: Boolean(row.needs_review),
    reviewNote: row.review_note,
    notes: row.notes,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getScopedLeadRow(leadId: string, user: NonNullable<AuthRequest['user']>) {
  const row = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
              c.website AS company_website, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.id = ? AND l.tenant_id = ? AND l.deleted_at IS NULL`
    )
    .get(leadId, user.tenantId) as Record<string, any> | undefined;
  return row;
}

function canUserAccessLead(user: NonNullable<AuthRequest['user']>, leadRow: Record<string, any>): boolean {
  if (leadRow.tenant_id !== user.tenantId) return false;
  if (user.role === 'ADMIN' || user.role === 'MANAGER') return true;
  return leadRow.assigned_to === user.id;
}

function createNotification(
  tenantId: string,
  userId: string | null | undefined,
  type: string,
  title: string,
  message: string,
  leadId: string | null = null
): void {
  if (!userId) return;
  db.prepare(
    `INSERT INTO notifications (id, tenant_id, user_id, type, title, message, lead_id, is_read)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(crypto.randomUUID(), tenantId, userId, type, title, message, leadId);
}

// ==========================================
// AUTHENTICATION ROUTES
// ==========================================

apiRouter.get('/auth/status', (req, res: Response) => {
  res.json({
    initialized: isWorkspaceInitialized(),
    authenticated: Boolean(resolveSessionUser(req)),
    envPasscodeConfigured: Boolean(process.env.ADMIN_DEMO_PASSCODE?.trim()),
    tenant: getTenantRow(),
    sandboxNotice:
      'Local Sandbox Mode (SQLite + Express API). Sample records are clearly labelled for evaluation.',
  });
});

apiRouter.post('/auth/setup', rateLimit(20, 60_000), (req, res: Response) => {
  if (isWorkspaceInitialized()) {
    res.status(409).json({ error: 'Workspace is already initialized. Please sign in.' });
    return;
  }

  const password = String(req.body?.password || '').trim();
  if (password.length < 8) {
    res.status(400).json({ error: 'Workspace password must be at least 8 characters long.' });
    return;
  }

  const hashed = hashPassword(password);
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE users SET password_hash = ? WHERE tenant_id = ? AND password_hash IS NULL AND deleted_at IS NULL`
    ).run(hashed, DEFAULT_TENANT_ID);

    const admin = db
      .prepare(
        `SELECT id, tenant_id, name, email, role, designation, avatar_color
         FROM users WHERE tenant_id = ? AND role = 'ADMIN' AND deleted_at IS NULL LIMIT 1`
      )
      .get(DEFAULT_TENANT_ID) as Record<string, any> | undefined;

    if (!admin) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: 'Admin account not found.' });
      return;
    }

    logAudit(
      admin.tenant_id,
      admin.id,
      admin.name,
      'WORKSPACE_CLAIMED',
      'user',
      admin.id,
      'Initial workspace admin password configured and demo sandbox accounts initialized.'
    );

    db.exec('COMMIT');

    const token = createSessionToken({
      id: admin.id,
      tenantId: admin.tenant_id,
      role: admin.role,
    });
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      user: {
        id: admin.id,
        tenantId: admin.tenant_id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        designation: admin.designation,
        avatarColor: admin.avatar_color,
      },
      tenant: getTenantRow(admin.tenant_id),
    });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to initialize workspace.' });
  }
});

apiRouter.post('/auth/login', rateLimit(30, 60_000), (req, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  if (!isWorkspaceInitialized()) {
    res.status(403).json({
      error: 'Workspace has not been claimed yet. Please complete first-run setup first.',
    });
    return;
  }

  const user = db
    .prepare(
      `SELECT id, tenant_id, name, email, role, designation, avatar_color, password_hash, is_active
       FROM users WHERE tenant_id = ? AND lower(email) = ? AND deleted_at IS NULL`
    )
    .get(DEFAULT_TENANT_ID, email) as Record<string, any> | undefined;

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

  logAudit(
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
    tenant: getTenantRow(user.tenant_id),
  });
});

apiRouter.post('/auth/logout', (req: AuthRequest, res: Response) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const unreadCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM notifications WHERE tenant_id = ? AND user_id = ? AND is_read = 0`
    )
    .get(user.tenantId, user.id) as { cnt: number };

  const today = getDhakaDateString();
  const followupFilter = user.role === 'EMPLOYEE' ? 'AND assigned_to = ?' : '';
  const followupArgs = user.role === 'EMPLOYEE' ? [user.tenantId, today, user.id] : [user.tenantId, today];
  const pendingFollowupsRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM followups
       WHERE tenant_id = ? AND deleted_at IS NULL AND status != 'Completed' AND status != 'Cancelled'
         AND scheduled_date <= ? ${followupFilter}`
    )
    .get(...followupArgs) as { cnt: number };

  res.json({
    user,
    tenant: getTenantRow(user.tenantId),
    counters: {
      unreadNotifications: unreadCountRow.cnt,
      actionableFollowups: pendingFollowupsRow.cnt,
    },
  });
});

apiRouter.patch('/auth/profile', requireAuth, (req: AuthRequest, res: Response) => {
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
    const existing = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string | null };
    if (!verifyPassword(currentPassword, existing?.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare(
      `UPDATE users SET name = ?, phone = ?, designation = ?, password_hash = ? WHERE id = ? AND tenant_id = ?`
    ).run(name, phone, designation, hashPassword(newPassword), user.id, user.tenantId);
  } else {
    db.prepare(
      `UPDATE users SET name = ?, phone = ?, designation = ? WHERE id = ? AND tenant_id = ?`
    ).run(name, phone, designation, user.id, user.tenantId);
  }

  logAudit(user.tenantId, user.id, name, 'PROFILE_UPDATED', 'user', user.id, 'Updated user profile');
  res.json({
    user: {
      ...user,
      name,
      designation,
    },
  });
});

// ==========================================
// DASHBOARD ANALYTICS ROUTE
// ==========================================

apiRouter.get('/dashboard', requireAuth, (req: AuthRequest, res: Response) => {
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

  const servicesMap = getLeadServicesMap(user.tenantId);
  const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const baseArgs: any[] = user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

  const allLeadRows = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.tenant_id = ? AND l.deleted_at IS NULL ${scopeClause}
       ORDER BY l.created_at DESC`
    )
    .all(...baseArgs) as Record<string, any>[];

  const filteredLeads = allLeadRows.filter((l) => {
    if (!dateFrom && !dateTo) return true;
    const d = (l.contact_date || l.created_at.slice(0, 10)).slice(0, 10);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  });

  // Follow-ups scoped to employee if EMPLOYEE
  const fScope = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = ?' : '';
  const followupRows = db
    .prepare(
      `SELECT f.*, c.name AS company_name, l.title AS lead_title, l.contact_person,
              l.phone_number, l.whatsapp_number, l.whatsapp_availability, u.name AS assigned_employee_name
       FROM followups f
       JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = f.company_id
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.tenant_id = ? AND f.deleted_at IS NULL ${fScope}
       ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`
    )
    .all(...baseArgs) as Record<string, any>[];

  const now = new Date();
  const todaysFollowups = followupRows
    .filter((f) => f.scheduled_date === today && f.status !== 'Completed' && f.status !== 'Cancelled')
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
      scheduledDate: f.scheduled_date,
      scheduledTime: f.scheduled_time,
      method: f.method,
      purpose: f.purpose,
      status: f.status,
    }));

  const overdueFollowupsCount = followupRows.filter((f) =>
    isFollowupOverdue(f.scheduled_date, f.scheduled_time, f.status as FollowupStatus, now)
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

  // Lead Generation Trend (group by contact_date)
  const trendMap = new Map<string, { date: string; newLeads: number; wonLeads: number }>();
  for (let i = 13; i >= 0; i--) {
    const dt = new Date(`${today}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - i);
    const key = dt.toISOString().slice(0, 10);
    trendMap.set(key, { date: key, newLeads: 0, wonLeads: 0 });
  }
  for (const l of filteredLeads) {
    const cDate = (l.contact_date || '').slice(0, 10);
    if (cDate) {
      const existing = trendMap.get(cDate) || { date: cDate, newLeads: 0, wonLeads: 0 };
      existing.newLeads += 1;
      trendMap.set(cDate, existing);
    }
    if (l.status === 'Won' && l.conversion_date) {
      const wDate = l.conversion_date.slice(0, 10);
      const existing = trendMap.get(wDate) || { date: wDate, newLeads: 0, wonLeads: 0 };
      existing.wonLeads += 1;
      trendMap.set(wDate, existing);
    }
  }
  const leadGenerationTrend = Array.from(trendMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  // Sales Pipeline Funnel (7 active+won stages)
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

  // Service-wise Leads Donut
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
      primaryServiceBuckets.set('Other Services', (primaryServiceBuckets.get('Other Services') || 0) + 1);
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

  // Recent Activities
  const aScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const recentActivities = db
    .prepare(
      `SELECT a.*, c.name AS company_name, l.title AS lead_title, u.name AS employee_name
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = a.company_id
       JOIN users u ON u.id = a.employee_id
       WHERE a.tenant_id = ? AND a.deleted_at IS NULL ${aScope}
       ORDER BY a.occurred_at DESC, a.created_at DESC
       LIMIT 6`
    )
    .all(...baseArgs) as Record<string, any>[];

  // Top Performing Employees (computed strictly from DB)
  const employeeScope = user.role === 'EMPLOYEE' ? 'AND u.id = ?' : '';
  const employees = db
    .prepare(
      `SELECT u.id, u.name, u.avatar_color, u.role, u.designation
       FROM users u
       WHERE u.tenant_id = ? AND u.deleted_at IS NULL AND u.is_active = 1 ${employeeScope}`
    )
    .all(...baseArgs) as Record<string, any>[];

  const topPerformers = employees
    .map((emp) => {
      const empLeads = allLeadRows.filter((l) => l.assigned_to === emp.id);
      const metrics = calculateConversionRates(empLeads.map((l) => ({ status: l.status as LeadStatus })));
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
    recentActivities: recentActivities.map((a) => ({
      id: a.id,
      leadId: a.lead_id,
      companyId: a.company_id,
      companyName: a.company_name,
      leadTitle: a.lead_title,
      employeeId: a.employee_id,
      employeeName: a.employee_name,
      activityType: a.activity_type,
      occurredAt: a.occurred_at,
      summary: a.summary,
      outcome: a.outcome,
    })),
    topPerformers,
  });
});

// ==========================================
// COMPANIES ROUTES
// ==========================================

apiRouter.get('/companies', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const q = String(req.query.q || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();

  const leadFilter = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const args: any[] = user.role === 'EMPLOYEE' ? [user.id, user.tenantId] : [user.tenantId];

  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.id AND l.deleted_at IS NULL ${leadFilter}) AS lead_count,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.id AND l.status = 'Won' AND l.deleted_at IS NULL ${leadFilter}) AS won_count
       FROM companies c
       WHERE c.tenant_id = ? AND c.deleted_at IS NULL
       ORDER BY c.created_at DESC`
    )
    .all(...(user.role === 'EMPLOYEE' ? [user.id, user.id, user.tenantId] : [user.tenantId])) as Record<
    string,
    any
  >[];

  const filtered = rows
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
      createdAt: r.created_at,
      leadCount: Number(r.lead_count || 0),
      wonCount: Number(r.won_count || 0),
    }));

  res.json({ companies: filtered });
});

apiRouter.get('/companies/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const company = db
    .prepare('SELECT * FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL')
    .get(req.params.id, user.tenantId) as Record<string, any> | undefined;

  if (!company) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }

  const servicesMap = getLeadServicesMap(user.tenantId);
  const leadScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const leadArgs =
    user.role === 'EMPLOYEE' ? [company.id, user.tenantId, user.id] : [company.id, user.tenantId];

  const leadRows = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
              c.website AS company_website, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.company_id = ? AND l.tenant_id = ? AND l.deleted_at IS NULL ${leadScope}
       ORDER BY l.created_at DESC`
    )
    .all(...leadArgs) as Record<string, any>[];

  const activityScope = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const activityRows = db
    .prepare(
      `SELECT a.*, u.name AS employee_name, l.title AS lead_title
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN users u ON u.id = a.employee_id
       WHERE a.company_id = ? AND a.tenant_id = ? AND a.deleted_at IS NULL ${activityScope}
       ORDER BY a.occurred_at DESC, a.created_at DESC`
    )
    .all(...leadArgs) as Record<string, any>[];

  const contactsMap = new Map<
    string,
    { contactPerson: string; phoneNumber: string; whatsappAvailability: string; email: string }
  >();
  for (const l of leadRows) {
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
      createdAt: company.created_at,
    },
    leads: leadRows.map((r) => mapLeadRow(r, servicesMap)),
    contacts: Array.from(contactsMap.values()),
    activities: activityRows.map((a) => ({
      id: a.id,
      leadId: a.lead_id,
      companyId: a.company_id,
      leadTitle: a.lead_title,
      employeeId: a.employee_id,
      employeeName: a.employee_name,
      activityType: a.activity_type,
      occurredAt: a.occurred_at,
      summary: a.summary,
      outcome: a.outcome,
      attachmentName: a.attachment_name,
      createdAt: a.created_at,
    })),
  });
});

apiRouter.post('/companies', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Company name is required.' });
    return;
  }

  const existing = db
    .prepare(
      `SELECT id FROM companies WHERE tenant_id = ? AND lower(name) = ? AND deleted_at IS NULL`
    )
    .get(user.tenantId, name.toLowerCase()) as { id: string } | undefined;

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

  db.prepare(
    `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, general_email, website, address, notes, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(id, user.tenantId, name, businessCategory, generalPhone, generalEmail, website, address, notes);

  logAudit(user.tenantId, user.id, user.name, 'COMPANY_CREATED', 'company', id, `Created company "${name}"`);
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
});

apiRouter.patch('/companies/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const existing = db
    .prepare('SELECT * FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL')
    .get(req.params.id, user.tenantId) as Record<string, any> | undefined;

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

  db.prepare(
    `UPDATE companies SET name = ?, business_category = ?, general_phone = ?, general_email = ?,
            website = ?, address = ?, notes = ?
     WHERE id = ? AND tenant_id = ?`
  ).run(name, businessCategory, generalPhone, generalEmail, website, address, notes, existing.id, user.tenantId);

  logAudit(user.tenantId, user.id, user.name, 'COMPANY_UPDATED', 'company', existing.id, `Updated "${name}"`);
  res.json({ ok: true });
});

// ==========================================
// LEADS ROUTES
// ==========================================

apiRouter.get('/leads', requireAuth, (req: AuthRequest, res: Response) => {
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

  const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const args: any[] = user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

  const rows = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, c.address AS company_address,
              c.website AS company_website, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.tenant_id = ? AND l.deleted_at IS NULL ${scopeClause}
       ORDER BY l.updated_at DESC, l.created_at DESC`
    )
    .all(...args) as Record<string, any>[];

  const servicesMap = getLeadServicesMap(user.tenantId);
  let leads = rows.map((r) => mapLeadRow(r, servicesMap));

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
});

apiRouter.get('/leads/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const row = getScopedLeadRow(req.params.id, user);
  if (!row) {
    res.status(404).json({ error: 'Lead not found.' });
    return;
  }
  if (!canUserAccessLead(user, row)) {
    res.status(403).json({ error: 'Forbidden: you can only view leads assigned to you.' });
    return;
  }

  const servicesMap = getLeadServicesMap(user.tenantId);
  const lead = mapLeadRow(row, servicesMap);

  const activities = db
    .prepare(
      `SELECT a.*, u.name AS employee_name
       FROM activities a
       JOIN users u ON u.id = a.employee_id
       WHERE a.lead_id = ? AND a.tenant_id = ? AND a.deleted_at IS NULL
       ORDER BY a.occurred_at DESC, a.created_at DESC`
    )
    .all(lead.id, user.tenantId) as Record<string, any>[];

  const followups = db
    .prepare(
      `SELECT f.*, u.name AS assigned_employee_name
       FROM followups f
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.lead_id = ? AND f.tenant_id = ? AND f.deleted_at IS NULL
       ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`
    )
    .all(lead.id, user.tenantId) as Record<string, any>[];

  const now = new Date();
  res.json({
    lead,
    activities: activities.map((a) => ({
      id: a.id,
      tenantId: a.tenant_id,
      leadId: a.lead_id,
      companyId: a.company_id,
      employeeId: a.employee_id,
      employeeName: a.employee_name,
      activityType: a.activity_type,
      occurredAt: a.occurred_at,
      summary: a.summary,
      outcome: a.outcome,
      attachmentName: a.attachment_name,
      isDemo: Boolean(a.is_demo),
      createdAt: a.created_at,
    })),
    followups: followups.map((f) => ({
      id: f.id,
      tenantId: f.tenant_id,
      leadId: f.lead_id,
      companyId: f.company_id,
      assignedTo: f.assigned_to,
      assignedEmployeeName: f.assigned_employee_name,
      scheduledDate: f.scheduled_date,
      scheduledTime: f.scheduled_time,
      method: f.method,
      purpose: f.purpose,
      reminderMinutes: f.reminder_minutes,
      status: f.status,
      outcomeNotes: f.outcome_notes,
      completedAt: f.completed_at,
      isOverdue: isFollowupOverdue(f.scheduled_date, f.scheduled_time, f.status as FollowupStatus, now),
      isDemo: Boolean(f.is_demo),
      createdAt: f.created_at,
    })),
  });
});

apiRouter.post('/leads', requireAuth, (req: AuthRequest, res: Response) => {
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

  // Employees default assignment to themselves unless Admin/Manager assigns explicitly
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

  db.exec('BEGIN');
  try {
    let companyId = String(body.companyId || '').trim();
    let companyName = String(body.companyName || '').trim();

    if (!companyId) {
      if (!companyName) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'Select an existing company or enter a new company name.' });
        return;
      }
      const existingCompany = db
        .prepare(
          `SELECT id, name FROM companies WHERE tenant_id = ? AND lower(name) = ? AND deleted_at IS NULL`
        )
        .get(user.tenantId, companyName.toLowerCase()) as { id: string; name: string } | undefined;

      if (existingCompany) {
        companyId = existingCompany.id;
        companyName = existingCompany.name;
      } else {
        companyId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, website, address, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          companyId,
          user.tenantId,
          companyName,
          String(body.businessCategory || 'General Business').trim(),
          phoneNumber,
          sanitizeExternalUrl(body.website) || '',
          String(body.address || '').trim()
        );
      }
    } else {
      const compRow = db
        .prepare('SELECT id, name FROM companies WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL')
        .get(companyId, user.tenantId) as { id: string; name: string } | undefined;
      if (!compRow) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'Selected company does not exist.' });
        return;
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

    db.prepare(
      `INSERT INTO leads (
        id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
        whatsapp_availability, email, lead_source, priority, status, assigned_to, created_by,
        contact_date, last_followup_at, next_followup_date, next_followup_time, deal_value,
        conversion_date, lost_reason, closure_date, notes, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(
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
      String(body.notes || '').trim()
    );

    const serviceLookup = db
      .prepare('SELECT id, name FROM services WHERE tenant_id = ?')
      .all(user.tenantId) as Array<{ id: string; name: string }>;
    const serviceMap = new Map(serviceLookup.map((s) => [s.name.toLowerCase(), s.id]));

    const insertLs = db.prepare(
      `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name) VALUES (?, ?, ?, ?, ?)`
    );
    for (const sName of services) {
      insertLs.run(
        crypto.randomUUID(),
        user.tenantId,
        leadId,
        serviceMap.get(sName.toLowerCase()) ?? null,
        sName
      );
    }

    if (interactionSummary) {
      db.prepare(
        `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
        crypto.randomUUID(),
        user.tenantId,
        leadId,
        companyId,
        user.id,
        interactionType,
        new Date().toISOString(),
        interactionSummary,
        'Initial discussion logged'
      );
    }

    if (nextFollowupDate) {
      db.prepare(
        `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, status, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', 0)`
      ).run(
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
        `Initial follow-up for ${title}`
      );
    }

    if (assignedTo !== user.id) {
      createNotification(
        user.tenantId,
        assignedTo,
        'New Lead Assigned',
        `New Lead Assigned: ${companyName}`,
        `${user.name} assigned "${title}" to you.`,
        leadId
      );
    }

    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'LEAD_CREATED',
      'lead',
      leadId,
      `Created lead "${title}" under ${companyName}`
    );

    db.exec('COMMIT');
    res.status(201).json({ id: leadId, companyId });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to create lead.' });
  }
});

apiRouter.patch('/leads/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const existing = getScopedLeadRow(req.params.id, user);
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

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE leads SET
        title = ?, contact_person = ?, phone_number = ?, whatsapp_number = ?,
        whatsapp_availability = ?, email = ?, lead_source = ?, priority = ?,
        status = ?, assigned_to = ?, contact_date = ?, next_followup_date = ?,
        next_followup_time = ?, deal_value = ?, conversion_date = ?, lost_reason = ?,
        closure_date = ?, needs_review = ?, review_note = ?, notes = ?,
        updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).run(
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
      body.needsReview !== undefined ? (body.needsReview ? 1 : 0) : existing.needs_review,
      body.reviewNote !== undefined ? body.reviewNote : existing.review_note,
      String(body.notes ?? existing.notes).trim(),
      existing.id,
      user.tenantId
    );

    if (Array.isArray(body.services) && body.services.length > 0) {
      db.prepare('DELETE FROM lead_services WHERE lead_id = ? AND tenant_id = ?').run(
        existing.id,
        user.tenantId
      );
      const serviceLookup = db
        .prepare('SELECT id, name FROM services WHERE tenant_id = ?')
        .all(user.tenantId) as Array<{ id: string; name: string }>;
      const serviceMap = new Map(serviceLookup.map((s) => [s.name.toLowerCase(), s.id]));
      const insertLs = db.prepare(
        `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name) VALUES (?, ?, ?, ?, ?)`
      );
      for (const sName of body.services) {
        const clean = String(sName).trim();
        if (clean) {
          insertLs.run(
            crypto.randomUUID(),
            user.tenantId,
            existing.id,
            serviceMap.get(clean.toLowerCase()) ?? null,
            clean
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

      db.prepare(
        `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
         VALUES (?, ?, ?, ?, ?, 'Note', ?, ?, ?, 0)`
      ).run(
        crypto.randomUUID(),
        user.tenantId,
        existing.id,
        existing.company_id,
        user.id,
        new Date().toISOString(),
        stageNote,
        `Pipeline stage: ${nextStatus}`
      );

      logAudit(
        user.tenantId,
        user.id,
        user.name,
        'LEAD_STAGE_CHANGED',
        'lead',
        existing.id,
        `${existing.title}: ${existing.status} -> ${nextStatus}`
      );
    }

    if (nextAssignedTo && nextAssignedTo !== existing.assigned_to && nextAssignedTo !== user.id) {
      createNotification(
        user.tenantId,
        nextAssignedTo,
        'Lead Reassigned',
        `Lead Assigned: ${existing.company_name}`,
        `${user.name} assigned "${existing.title}" to you.`,
        existing.id
      );
      logAudit(
        user.tenantId,
        user.id,
        user.name,
        'LEAD_REASSIGNED',
        'lead',
        existing.id,
        `Reassigned "${existing.title}" to user ${nextAssignedTo}`
      );
    }

    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to update lead.' });
  }
});

apiRouter.post('/leads/bulk', requireAuth, requireRole('ADMIN', 'MANAGER'), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const leadIds: string[] = Array.isArray(req.body?.leadIds) ? req.body.leadIds : [];
  const action = String(req.body?.action || '');

  if (leadIds.length === 0) {
    res.status(400).json({ error: 'Select at least one lead.' });
    return;
  }

  if (action === 'assign') {
    const assignedTo = String(req.body?.assignedTo || '').trim();
    if (!assignedTo) {
      res.status(400).json({ error: 'Target employee is required.' });
      return;
    }
    const stmt = db.prepare(
      `UPDATE leads SET assigned_to = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    );
    for (const id of leadIds) {
      stmt.run(assignedTo, id, user.tenantId);
    }
    createNotification(
      user.tenantId,
      assignedTo,
      'Lead Reassigned',
      `${leadIds.length} Lead(s) Assigned`,
      `${user.name} bulk-assigned ${leadIds.length} lead(s) to you.`,
      leadIds[0]
    );
    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'BULK_REASSIGN',
      'lead',
      leadIds.join(','),
      `Bulk assigned ${leadIds.length} leads to ${assignedTo}`
    );
    res.json({ ok: true, count: leadIds.length });
    return;
  }

  if (action === 'status') {
    const status = String(req.body?.status || '') as LeadStatus;
    if (status === 'Won' || status === 'Lost') {
      res.status(400).json({
        error: 'Bulk update cannot move leads directly to Won or Lost because conversion/lost details are required per lead.',
      });
      return;
    }
    const stmt = db.prepare(
      `UPDATE leads SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    );
    for (const id of leadIds) {
      stmt.run(status, id, user.tenantId);
    }
    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'BULK_STATUS_UPDATE',
      'lead',
      leadIds.join(','),
      `Bulk updated ${leadIds.length} leads to ${status}`
    );
    res.json({ ok: true, count: leadIds.length });
    return;
  }

  res.status(400).json({ error: 'Unsupported bulk action.' });
});

apiRouter.delete('/leads/:id', requireAuth, requireRole('ADMIN', 'MANAGER'), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const existing = getScopedLeadRow(req.params.id, user);
  if (!existing) {
    res.status(404).json({ error: 'Lead not found.' });
    return;
  }
  db.prepare(`UPDATE leads SET deleted_at = datetime('now') WHERE id = ? AND tenant_id = ?`).run(
    existing.id,
    user.tenantId
  );
  logAudit(user.tenantId, user.id, user.name, 'LEAD_SOFT_DELETED', 'lead', existing.id, existing.title);
  res.json({ ok: true });
});

// ==========================================
// ACTIVITIES ROUTES (APPEND-ONLY)
// ==========================================

apiRouter.get('/activities', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const activityType = String(req.query.type || '').trim();
  const employeeId = String(req.query.employeeId || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const args: any[] = user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

  const rows = db
    .prepare(
      `SELECT a.*, c.name AS company_name, l.title AS lead_title, u.name AS employee_name
       FROM activities a
       JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = a.company_id
       JOIN users u ON u.id = a.employee_id
       WHERE a.tenant_id = ? AND a.deleted_at IS NULL ${scopeClause}
       ORDER BY a.occurred_at DESC, a.created_at DESC`
    )
    .all(...args) as Record<string, any>[];

  const activities = rows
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
      occurredAt: a.occurred_at,
      summary: a.summary,
      outcome: a.outcome,
      attachmentName: a.attachment_name,
      isDemo: Boolean(a.is_demo),
      createdAt: a.created_at,
    }));

  res.json({ activities });
});

apiRouter.post('/activities', requireAuth, (req: AuthRequest, res: Response) => {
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

  const lead = getScopedLeadRow(leadId, user);
  if (!lead) {
    res.status(404).json({ error: 'Lead not found.' });
    return;
  }
  if (!canUserAccessLead(user, lead)) {
    res.status(403).json({ error: 'Forbidden: cannot add activity to an unassigned lead.' });
    return;
  }

  const id = crypto.randomUUID();
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, attachment_name, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(
      id,
      user.tenantId,
      lead.id,
      lead.company_id,
      user.id,
      activityType,
      occurredAt,
      summary,
      outcome,
      attachmentName
    );

    db.prepare(
      `UPDATE leads SET last_followup_at = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
    ).run(occurredAt.slice(0, 10), lead.id, user.tenantId);

    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'ACTIVITY_LOGGED',
      'activity',
      id,
      `${activityType} on ${lead.title}`
    );
    db.exec('COMMIT');
    res.status(201).json({ id });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to log activity.' });
  }
});

// ==========================================
// FOLLOW-UPS ROUTES
// ==========================================

apiRouter.get('/followups', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const tab = String(req.query.tab || 'all');
  const today = getDhakaDateString();
  const scopeClause = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = ?' : '';
  const args: any[] = user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

  const rows = db
    .prepare(
      `SELECT f.*, c.name AS company_name, l.title AS lead_title, l.contact_person,
              l.phone_number, l.whatsapp_number, l.whatsapp_availability, l.status AS lead_status,
              u.name AS assigned_employee_name
       FROM followups f
       JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
       JOIN companies c ON c.id = f.company_id
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.tenant_id = ? AND f.deleted_at IS NULL ${scopeClause}
       ORDER BY f.scheduled_date ASC, f.scheduled_time ASC`
    )
    .all(...args) as Record<string, any>[];

  const servicesMap = getLeadServicesMap(user.tenantId);
  const now = new Date();

  const enriched = rows.map((f) => {
    const overdue = isFollowupOverdue(
      f.scheduled_date,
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
      scheduledDate: f.scheduled_date,
      scheduledTime: f.scheduled_time,
      method: f.method,
      purpose: f.purpose,
      reminderMinutes: f.reminder_minutes,
      status: f.status,
      outcomeNotes: f.outcome_notes,
      completedAt: f.completed_at,
      isOverdue: overdue,
      isDemo: Boolean(f.is_demo),
      createdAt: f.created_at,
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
    today: enriched.filter((f) => f.scheduledDate === today && f.status !== 'Completed' && f.status !== 'Cancelled').length,
    upcoming: enriched.filter((f) => f.scheduledDate > today && f.status !== 'Completed' && f.status !== 'Cancelled').length,
    overdue: enriched.filter((f) => f.isOverdue).length,
    completed: enriched.filter((f) => f.status === 'Completed').length,
  };

  res.json({ followups: filtered, counts });
});

apiRouter.post('/followups', requireAuth, (req: AuthRequest, res: Response) => {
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

  const lead = getScopedLeadRow(leadId, user);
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
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, reminder_minutes, status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Scheduled', 0)`
    ).run(
      id,
      user.tenantId,
      lead.id,
      lead.company_id,
      assignedTo,
      scheduledDate,
      scheduledTime,
      method,
      purpose,
      reminderMinutes
    );

    db.prepare(
      `UPDATE leads SET next_followup_date = ?, next_followup_time = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    ).run(scheduledDate, scheduledTime, lead.id, user.tenantId);

    if (method === 'Meeting') {
      createNotification(
        user.tenantId,
        assignedTo,
        'Meeting Scheduled',
        `Meeting Scheduled: ${lead.company_name}`,
        `Scheduled on ${scheduledDate} at ${scheduledTime}.`,
        lead.id
      );
    }

    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'FOLLOWUP_SCHEDULED',
      'followup',
      id,
      `Scheduled ${method} for ${lead.title} on ${scheduledDate}`
    );
    db.exec('COMMIT');
    res.status(201).json({ id });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to schedule follow-up.' });
  }
});

apiRouter.patch('/followups/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const existing = db
    .prepare(
      `SELECT f.*, l.assigned_to AS lead_assigned_to, l.title AS lead_title, l.company_id
       FROM followups f
       JOIN leads l ON l.id = f.lead_id
       WHERE f.id = ? AND f.tenant_id = ? AND f.deleted_at IS NULL`
    )
    .get(req.params.id, user.tenantId) as Record<string, any> | undefined;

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
  db.exec('BEGIN');
  try {
    if (action === 'complete') {
      const outcomeNotes = String(req.body?.outcomeNotes || '').trim();
      if (!outcomeNotes) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'Outcome notes are required when completing a follow-up.' });
        return;
      }
      const nowIso = new Date().toISOString();
      db.prepare(
        `UPDATE followups SET status = 'Completed', outcome_notes = ?, completed_at = ?
         WHERE id = ? AND tenant_id = ?`
      ).run(outcomeNotes, nowIso, existing.id, user.tenantId);

      // Append an immutable activity record — NEVER automatically mark lead as Won or Lost!
      db.prepare(
        `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
        crypto.randomUUID(),
        user.tenantId,
        existing.lead_id,
        existing.company_id,
        user.id,
        existing.method,
        nowIso,
        `Completed scheduled follow-up (${existing.purpose || existing.method}).`,
        outcomeNotes
      );

      db.prepare(
        `UPDATE leads SET last_followup_at = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`
      ).run(getDhakaDateString(), existing.lead_id, user.tenantId);

      logAudit(
        user.tenantId,
        user.id,
        user.name,
        'FOLLOWUP_COMPLETED',
        'followup',
        existing.id,
        `Completed follow-up for ${existing.lead_title} without altering lead Won/Lost status.`
      );
      db.exec('COMMIT');
      res.json({ ok: true });
      return;
    }

    if (action === 'reschedule') {
      const scheduledDate = String(req.body?.scheduledDate || '').trim();
      const scheduledTime = String(req.body?.scheduledTime || existing.scheduled_time).trim();
      if (!scheduledDate) {
        db.exec('ROLLBACK');
        res.status(400).json({ error: 'New scheduled date is required.' });
        return;
      }
      db.prepare(
        `UPDATE followups SET scheduled_date = ?, scheduled_time = ?, status = 'Scheduled'
         WHERE id = ? AND tenant_id = ?`
      ).run(scheduledDate, scheduledTime, existing.id, user.tenantId);

      db.prepare(
        `UPDATE leads SET next_followup_date = ?, next_followup_time = ?, updated_at = datetime('now')
         WHERE id = ? AND tenant_id = ?`
      ).run(scheduledDate, scheduledTime, existing.lead_id, user.tenantId);

      logAudit(
        user.tenantId,
        user.id,
        user.name,
        'FOLLOWUP_RESCHEDULED',
        'followup',
        existing.id,
        `Rescheduled to ${scheduledDate} ${scheduledTime}`
      );
      db.exec('COMMIT');
      res.json({ ok: true });
      return;
    }

    db.exec('ROLLBACK');
    res.status(400).json({ error: 'Unsupported follow-up action.' });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to update follow-up.' });
  }
});

// ==========================================
// TEAM MANAGEMENT ROUTES
// ==========================================

apiRouter.get('/team', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const users = db
    .prepare(
      `SELECT id, tenant_id, name, email, phone, role, designation, is_active, is_demo, avatar_color, created_at
       FROM users WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`
    )
    .all(user.tenantId) as Record<string, any>[];

  const leads = db
    .prepare('SELECT id, assigned_to, created_by, status FROM leads WHERE tenant_id = ? AND deleted_at IS NULL')
    .all(user.tenantId) as Array<{ id: string; assigned_to: string | null; created_by: string; status: LeadStatus }>;

  const followups = db
    .prepare('SELECT id, assigned_to, scheduled_date, scheduled_time, status FROM followups WHERE tenant_id = ? AND deleted_at IS NULL')
    .all(user.tenantId) as Array<{
    id: string;
    assigned_to: string;
    scheduled_date: string;
    scheduled_time: string;
    status: FollowupStatus;
  }>;

  const now = new Date();
  const team = users.map((u) => {
    const assigned = leads.filter((l) => l.assigned_to === u.id);
    const created = leads.filter((l) => l.created_by === u.id);
    const empFollowups = followups.filter((f) => f.assigned_to === u.id);
    const completedFollowups = empFollowups.filter((f) => f.status === 'Completed').length;
    const overdueFollowups = empFollowups.filter((f) =>
      isFollowupOverdue(f.scheduled_date, f.scheduled_time, f.status, now)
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
      createdAt: u.created_at,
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
});

apiRouter.get('/team/:id', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const target = db
    .prepare(
      `SELECT id, tenant_id, name, email, phone, role, designation, is_active, is_demo, avatar_color, created_at
       FROM users WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`
    )
    .get(req.params.id, user.tenantId) as Record<string, any> | undefined;

  if (!target) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }

  // Employees can view colleague basic profile, but lead list respects visibility rule
  const leadScope = user.role === 'EMPLOYEE' && target.id !== user.id ? 'AND 1 = 0' : '';
  const leadRows = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.assigned_to = ? AND l.tenant_id = ? AND l.deleted_at IS NULL ${leadScope}
       ORDER BY l.updated_at DESC`
    )
    .all(target.id, user.tenantId) as Record<string, any>[];

  const activities = db
    .prepare(
      `SELECT a.*, c.name AS company_name, l.title AS lead_title
       FROM activities a
       JOIN leads l ON l.id = a.lead_id
       JOIN companies c ON c.id = a.company_id
       WHERE a.employee_id = ? AND a.tenant_id = ? AND a.deleted_at IS NULL ${
         user.role === 'EMPLOYEE' && target.id !== user.id ? 'AND 1 = 0' : ''
       }
       ORDER BY a.occurred_at DESC
       LIMIT 30`
    )
    .all(target.id, user.tenantId) as Record<string, any>[];

  const allAssigned = db
    .prepare('SELECT status FROM leads WHERE assigned_to = ? AND tenant_id = ? AND deleted_at IS NULL')
    .all(target.id, user.tenantId) as Array<{ status: LeadStatus }>;
  const conv = calculateConversionRates(allAssigned);
  const servicesMap = getLeadServicesMap(user.tenantId);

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
      createdAt: target.created_at,
    },
    performance: {
      assignedLeads: allAssigned.length,
      wonDeals: conv.wonLeads,
      lostDeals: allAssigned.filter((l) => l.status === 'Lost').length,
      qualifiedConversionRate: conv.qualifiedConversionRate,
      overallConversionRate: conv.overallConversionRate,
    },
    leads: leadRows.map((r) => mapLeadRow(r, servicesMap)),
    activities: activities.map((a) => ({
      id: a.id,
      leadId: a.lead_id,
      companyName: a.company_name,
      leadTitle: a.lead_title,
      activityType: a.activity_type,
      occurredAt: a.occurred_at,
      summary: a.summary,
      outcome: a.outcome,
    })),
  });
});

apiRouter.post('/team', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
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

  const dup = db
    .prepare('SELECT id FROM users WHERE tenant_id = ? AND lower(email) = ? AND deleted_at IS NULL')
    .get(user.tenantId, email);
  if (dup) {
    res.status(409).json({ error: 'An employee with this email already exists.' });
    return;
  }

  const roleRow = db
    .prepare('SELECT id FROM roles WHERE tenant_id = ? AND name = ?')
    .get(user.tenantId, role) as { id: string } | undefined;

  const id = crypto.randomUUID();
  const colors = ['#079FE0', '#111827', '#0F766E', '#B45309', '#4338CA'];
  const avatarColor = colors[Math.floor(Math.random() * colors.length)];

  db.prepare(
    `INSERT INTO users (id, tenant_id, role_id, name, email, phone, role, designation, password_hash, is_active, is_demo, avatar_color)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
  ).run(
    id,
    user.tenantId,
    roleRow?.id ?? null,
    name,
    email,
    phone,
    role,
    designation,
    hashPassword(password),
    avatarColor
  );

  logAudit(user.tenantId, user.id, user.name, 'EMPLOYEE_CREATED', 'user', id, `Added ${name} (${role})`);
  res.status(201).json({ id });
});

apiRouter.patch('/team/:id', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const target = db
    .prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL')
    .get(req.params.id, user.tenantId) as Record<string, any> | undefined;

  if (!target) {
    res.status(404).json({ error: 'Employee not found.' });
    return;
  }

  const name = String(req.body?.name ?? target.name).trim();
  const phone = String(req.body?.phone ?? target.phone).trim();
  const designation = String(req.body?.designation ?? target.designation).trim();
  const role = (req.body?.role ?? target.role) as UserRole;
  const isActive = req.body?.isActive !== undefined ? (req.body.isActive ? 1 : 0) : target.is_active;
  const newPassword = String(req.body?.password || '').trim();

  if (target.id === user.id && !isActive) {
    res.status(400).json({ error: 'You cannot deactivate your own active admin account.' });
    return;
  }

  const roleRow = db
    .prepare('SELECT id FROM roles WHERE tenant_id = ? AND name = ?')
    .get(user.tenantId, role) as { id: string } | undefined;

  if (newPassword) {
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    db.prepare(
      `UPDATE users SET name = ?, phone = ?, designation = ?, role = ?, role_id = ?, is_active = ?, password_hash = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(
      name,
      phone,
      designation,
      role,
      roleRow?.id ?? target.role_id,
      isActive,
      hashPassword(newPassword),
      target.id,
      user.tenantId
    );
  } else {
    db.prepare(
      `UPDATE users SET name = ?, phone = ?, designation = ?, role = ?, role_id = ?, is_active = ?
       WHERE id = ? AND tenant_id = ?`
    ).run(name, phone, designation, role, roleRow?.id ?? target.role_id, isActive, target.id, user.tenantId);
  }

  // Historical activity records remain completely intact when deactivated!
  logAudit(
    user.tenantId,
    user.id,
    user.name,
    isActive ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
    'user',
    target.id,
    `${name} (${role}) active=${Boolean(isActive)}`
  );
  res.json({ ok: true });
});

apiRouter.post(
  '/team/:id/reassign',
  requireAuth,
  requireRole('ADMIN', 'MANAGER'),
  (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const fromId = req.params.id;
    const toId = String(req.body?.toEmployeeId || '').trim();
    if (!toId || toId === fromId) {
      res.status(400).json({ error: 'Select a different active target employee.' });
      return;
    }

    const targetUser = db
      .prepare('SELECT id, name, is_active FROM users WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL')
      .get(toId, user.tenantId) as { id: string; name: string; is_active: number } | undefined;
    if (!targetUser || !targetUser.is_active) {
      res.status(400).json({ error: 'Target employee must be active.' });
      return;
    }

    const result = db
      .prepare(
        `UPDATE leads SET assigned_to = ?, updated_at = datetime('now')
         WHERE tenant_id = ? AND assigned_to = ? AND status NOT IN ('Won', 'Lost') AND deleted_at IS NULL`
      )
      .run(toId, user.tenantId, fromId);

    db.prepare(
      `UPDATE followups SET assigned_to = ?
       WHERE tenant_id = ? AND assigned_to = ? AND status = 'Scheduled' AND deleted_at IS NULL`
    ).run(toId, user.tenantId, fromId);

    createNotification(
      user.tenantId,
      toId,
      'Lead Reassigned',
      'Open Leads Reassigned to You',
      `${user.name} reassigned ${result.changes} open lead(s) to you.`
    );
    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'TEAM_LEADS_REASSIGNED',
      'user',
      fromId,
      `Reassigned ${result.changes} open leads from ${fromId} to ${targetUser.name}`
    );

    res.json({ ok: true, reassignedCount: result.changes });
  }
);

// ==========================================
// REPORTS & ANALYTICS ROUTES
// ==========================================

apiRouter.get('/reports', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const dateFrom = String(req.query.dateFrom || '').trim();
  const dateTo = String(req.query.dateTo || '').trim();
  const employeeId = String(req.query.employeeId || '').trim();
  const serviceFilter = String(req.query.service || '').trim();
  const categoryFilter = String(req.query.category || '').trim();

  const scopeClause = user.role === 'EMPLOYEE' ? 'AND l.assigned_to = ?' : '';
  const args: any[] = user.role === 'EMPLOYEE' ? [user.tenantId, user.id] : [user.tenantId];

  const rows = db
    .prepare(
      `SELECT l.*, c.name AS company_name, c.business_category, u.name AS assigned_employee_name
       FROM leads l
       JOIN companies c ON c.id = l.company_id
       LEFT JOIN users u ON u.id = l.assigned_to
       WHERE l.tenant_id = ? AND l.deleted_at IS NULL ${scopeClause}`
    )
    .all(...args) as Record<string, any>[];

  const servicesMap = getLeadServicesMap(user.tenantId);
  let leads = rows.map((r) => mapLeadRow(r, servicesMap));

  leads = leads.filter((l) => {
    if (dateFrom && l.contactDate < dateFrom) return false;
    if (dateTo && l.contactDate > dateTo) return false;
    if (employeeId && l.assignedTo !== employeeId) return false;
    if (serviceFilter && !l.services.includes(serviceFilter)) return false;
    if (categoryFilter && l.businessCategory !== categoryFilter) return false;
    return true;
  });

  // 1. Monthly Lead Report & 9. Monthly Sales Report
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
    if (['Interested', 'Meeting Scheduled', 'Proposal Sent', 'Negotiation', 'Won'].includes(l.status)) {
      cur.qualified += 1;
    }
    if (l.status === 'Won') {
      cur.won += 1;
      if (l.dealValue !== null) cur.revenueBdt += l.dealValue;
    }
    if (l.status === 'Lost') cur.lost += 1;
    monthlyMap.set(month, cur);
  }

  // 2. Employee Performance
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

  // 3. Service-wise Leads
  const serviceStatsMap = new Map<string, { service: string; total: number; won: number; revenueBdt: number }>();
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

  // 4. Business Category Report
  const catStatsMap = new Map<string, { category: string; total: number; won: number; revenueBdt: number }>();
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

  // 5. Conversion Report (Both formulas)
  const conversionSummary = calculateConversionRates(leads);

  // 6. Follow-up Performance
  const fScope = user.role === 'EMPLOYEE' ? 'AND f.assigned_to = ?' : '';
  const fRows = db
    .prepare(
      `SELECT f.*, u.name AS employee_name FROM followups f
       LEFT JOIN users u ON u.id = f.assigned_to
       WHERE f.tenant_id = ? AND f.deleted_at IS NULL ${fScope}`
    )
    .all(...args) as Record<string, any>[];
  const now = new Date();
  const followupPerformance = {
    totalScheduled: fRows.length,
    completed: fRows.filter((f) => f.status === 'Completed').length,
    overdue: fRows.filter((f) =>
      isFollowupOverdue(f.scheduled_date, f.scheduled_time, f.status as FollowupStatus, now)
    ).length,
    pendingOnTime: fRows.filter(
      (f) =>
        f.status === 'Scheduled' &&
        !isFollowupOverdue(f.scheduled_date, f.scheduled_time, f.status as FollowupStatus, now)
    ).length,
  };

  // 7. Lost Lead Analysis
  const lostMap = new Map<string, number>();
  for (const l of leads.filter((x) => x.status === 'Lost')) {
    const reason = l.lostReason || 'Unspecified';
    lostMap.set(reason, (lostMap.get(reason) || 0) + 1);
  }

  // 8. Lead Source Report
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
});

// ==========================================
// IMPORT / EXPORT ROUTES
// ==========================================

apiRouter.post('/import/preview', requireAuth, rateLimit(20, 60_000), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const rows: Array<Record<string, string>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const columnMap: Record<string, string> = req.body?.columnMap || {};

  if (rows.length === 0) {
    res.status(400).json({ error: 'No spreadsheet rows provided.' });
    return;
  }

  const existingLeadRows = db
    .prepare(
      `SELECT l.id, c.name AS company_name, l.phone_number
       FROM leads l JOIN companies c ON c.id = l.company_id
       WHERE l.tenant_id = ? AND l.deleted_at IS NULL`
    )
    .all(user.tenantId) as Array<{ id: string; company_name: string; phone_number: string }>;
  const servicesMap = getLeadServicesMap(user.tenantId);

  const existingLeads = existingLeadRows.map((r) => ({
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
});

apiRouter.post('/import/confirm', requireAuth, rateLimit(20, 60_000), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const fileName = String(req.body?.fileName || 'spreadsheet-import.csv').trim();
  const rows: Array<Record<string, string>> = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const columnMap: Record<string, string> = req.body?.columnMap || {};

  if (rows.length === 0) {
    res.status(400).json({ error: 'No rows to import.' });
    return;
  }

  const batchId = crypto.randomUUID();
  const teamRows = db
    .prepare('SELECT id, name FROM users WHERE tenant_id = ? AND deleted_at IS NULL')
    .all(user.tenantId) as Array<{ id: string; name: string }>;
  const teamByName = new Map(teamRows.map((u) => [u.name.toLowerCase(), u.id]));

  const existingLeadRows = db
    .prepare(
      `SELECT l.id, c.name AS company_name, l.phone_number
       FROM leads l JOIN companies c ON c.id = l.company_id
       WHERE l.tenant_id = ? AND l.deleted_at IS NULL`
    )
    .all(user.tenantId) as Array<{ id: string; company_name: string; phone_number: string }>;
  const servicesMap = getLeadServicesMap(user.tenantId);
  const existingLeads = existingLeadRows.map((r) => ({
    id: r.id,
    companyName: r.company_name,
    phoneNumber: r.phone_number,
    services: servicesMap.get(r.id) || [],
  }));

  let importedCount = 0;
  let skippedCount = 0;
  let flaggedForReviewCount = 0;
  let duplicateWarningsCount = 0;

  db.exec('BEGIN');
  try {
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

      // Find or create company
      let comp = db
        .prepare('SELECT id FROM companies WHERE tenant_id = ? AND lower(name) = ? AND deleted_at IS NULL')
        .get(user.tenantId, norm.companyName.toLowerCase()) as { id: string } | undefined;

      let companyId = comp?.id;
      if (!companyId) {
        companyId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, address, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, 0)`
        ).run(
          companyId,
          user.tenantId,
          norm.companyName,
          norm.businessCategory,
          norm.phoneNumber,
          norm.address
        );
      }

      const assignedId =
        (norm.contactedBy && teamByName.get(norm.contactedBy.toLowerCase())) || user.id;

      const leadId = crypto.randomUUID();
      const leadServices = norm.services.length > 0 ? norm.services : ['Website Development'];
      const title = `${norm.companyName} — ${leadServices.join(' + ')}`;

      db.prepare(
        `INSERT INTO leads (
          id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
          whatsapp_availability, lead_source, priority, status, assigned_to, created_by,
          contact_date, last_followup_at, next_followup_date, needs_review, review_note, notes, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Spreadsheet Import', 'Medium', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      ).run(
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
        norm.needsReview ? 1 : 0,
        norm.reviewReason,
        norm.discussionSummary ? `Imported note: ${norm.discussionSummary}` : ''
      );

      for (const s of leadServices) {
        db.prepare(
          `INSERT INTO lead_services (id, tenant_id, lead_id, service_name) VALUES (?, ?, ?, ?)`
        ).run(crypto.randomUUID(), user.tenantId, leadId, s);
      }

      if (norm.discussionSummary) {
        db.prepare(
          `INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          crypto.randomUUID(),
          user.tenantId,
          leadId,
          companyId,
          assignedId,
          norm.interactionType,
          `${norm.contactDate}T12:00:00`,
          norm.discussionSummary,
          norm.rawStatus ? `Original Sheet Status: ${norm.rawStatus}` : 'Imported record'
        );
      }

      if (norm.nextFollowupDate) {
        db.prepare(
          `INSERT INTO followups (id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time, method, purpose, status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, '11:00', ?, ?, 'Scheduled', 0)`
        ).run(
          crypto.randomUUID(),
          user.tenantId,
          leadId,
          companyId,
          assignedId,
          norm.nextFollowupDate,
          norm.whatsappAvailability === 'Available' ? 'WhatsApp' : 'Phone Call',
          'Imported scheduled follow-up'
        );
      }

      // Preserve original raw row in import archive
      db.prepare(
        `INSERT INTO import_archives (
          id, tenant_id, batch_id, file_name, row_index, raw_data_json, normalized_status,
          whatsapp_availability, needs_review, review_reason, duplicate_warning, imported_lead_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        user.tenantId,
        batchId,
        fileName,
        i + 1,
        JSON.stringify(rawRow),
        norm.leadStatus,
        norm.whatsappAvailability,
        norm.needsReview ? 1 : 0,
        norm.reviewReason,
        dupWarn,
        leadId
      );

      existingLeads.push({
        id: leadId,
        companyName: norm.companyName,
        phoneNumber: norm.phoneNumber,
        services: leadServices,
      });
      importedCount += 1;
    }

    logAudit(
      user.tenantId,
      user.id,
      user.name,
      'SPREADSHEET_IMPORTED',
      'import_batch',
      batchId,
      `Imported ${importedCount} leads from ${fileName} (${flaggedForReviewCount} flagged for review)`
    );
    db.exec('COMMIT');

    res.status(201).json({
      batchId,
      importedCount,
      skippedCount,
      flaggedForReviewCount,
      duplicateWarningsCount,
    });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to import spreadsheet records.' });
  }
});

apiRouter.get('/import/archives', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT * FROM import_archives WHERE tenant_id = ? ORDER BY created_at DESC, row_index ASC LIMIT 100`
    )
    .all(user.tenantId) as Record<string, any>[];

  res.json({
    archives: rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      batchId: r.batch_id,
      fileName: r.file_name,
      rowIndex: r.row_index,
      rawDataJson: r.raw_data_json,
      normalizedStatus: r.normalized_status,
      whatsappAvailability: r.whatsapp_availability,
      needsReview: Boolean(r.needs_review),
      reviewReason: r.review_reason,
      duplicateWarning: r.duplicate_warning,
      importedLeadId: r.imported_lead_id,
      createdAt: r.created_at,
    })),
  });
});

// ==========================================
// NOTIFICATIONS ROUTES
// ==========================================

apiRouter.get('/notifications', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT * FROM notifications WHERE tenant_id = ? AND user_id = ?
       ORDER BY is_read ASC, created_at DESC LIMIT 50`
    )
    .all(user.tenantId, user.id) as Record<string, any>[];

  res.json({
    notifications: rows.map((n) => ({
      id: n.id,
      tenantId: n.tenant_id,
      userId: n.user_id,
      type: n.type,
      title: n.title,
      message: n.message,
      leadId: n.lead_id,
      isRead: Boolean(n.is_read),
      createdAt: n.created_at,
    })),
  });
});

apiRouter.patch('/notifications/:id/read', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  db.prepare(
    `UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND tenant_id = ?`
  ).run(req.params.id, user.id, user.tenantId);
  res.json({ ok: true });
});

apiRouter.post('/notifications/read-all', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND tenant_id = ?`).run(
    user.id,
    user.tenantId
  );
  res.json({ ok: true });
});

// ==========================================
// SETTINGS, ROLES & AUDIT LOGS
// ==========================================

apiRouter.get('/settings', requireAuth, (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const categories = db
    .prepare('SELECT id, name, is_active FROM business_categories WHERE tenant_id = ? ORDER BY name')
    .all(user.tenantId);
  const services = db
    .prepare('SELECT id, name, description, is_active FROM services WHERE tenant_id = ? ORDER BY name')
    .all(user.tenantId);
  const sources = db
    .prepare('SELECT id, name, is_active FROM lead_sources WHERE tenant_id = ? ORDER BY name')
    .all(user.tenantId);
  const lostReasons = db
    .prepare('SELECT id, name, is_active FROM lost_reasons WHERE tenant_id = ? ORDER BY name')
    .all(user.tenantId);

  const roles = db
    .prepare('SELECT id, name, description FROM roles WHERE tenant_id = ?')
    .all(user.tenantId) as Array<{ id: string; name: string; description: string }>;
  const perms = db
    .prepare('SELECT role_id, permission_key, allowed FROM permissions WHERE tenant_id = ?')
    .all(user.tenantId) as Array<{ role_id: string; permission_key: string; allowed: number }>;

  res.json({
    tenant: getTenantRow(user.tenantId),
    categories,
    services,
    sources,
    lostReasons,
    roles: roles.map((r) => ({
      ...r,
      permissions: perms
        .filter((p) => p.role_id === r.id)
        .map((p) => ({ key: p.permission_key, allowed: Boolean(p.allowed) })),
    })),
  });
});

apiRouter.patch(
  '/settings/organization',
  requireAuth,
  requireRole('ADMIN'),
  (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const current = getTenantRow(user.tenantId);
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

    db.prepare(
      `UPDATE tenants SET name = ?, tagline = ?, email = ?, phone_primary = ?, phone_secondary = ?,
              website = ?, address = ?, notification_prefs_json = ?
       WHERE id = ?`
    ).run(name, tagline, email, phonePrimary, phoneSecondary, website, address, notificationPrefs, user.tenantId);

    logAudit(user.tenantId, user.id, user.name, 'SETTINGS_UPDATED', 'tenant', user.tenantId, 'Updated organization settings');
    res.json({ tenant: getTenantRow(user.tenantId) });
  }
);

apiRouter.post('/settings/master', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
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
    db.prepare('INSERT INTO business_categories (id, tenant_id, name) VALUES (?, ?, ?)').run(
      id,
      user.tenantId,
      name
    );
  } else if (type === 'service') {
    db.prepare('INSERT INTO services (id, tenant_id, name, description) VALUES (?, ?, ?, ?)').run(
      id,
      user.tenantId,
      name,
      description
    );
  } else if (type === 'source') {
    db.prepare('INSERT INTO lead_sources (id, tenant_id, name) VALUES (?, ?, ?)').run(
      id,
      user.tenantId,
      name
    );
  } else if (type === 'lostReason') {
    db.prepare('INSERT INTO lost_reasons (id, tenant_id, name) VALUES (?, ?, ?)').run(
      id,
      user.tenantId,
      name
    );
  } else {
    res.status(400).json({ error: 'Invalid master option type.' });
    return;
  }

  logAudit(user.tenantId, user.id, user.name, 'MASTER_OPTION_ADDED', type, id, `Added "${name}"`);
  res.status(201).json({ id });
});

apiRouter.get('/audit-logs', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const rows = db
    .prepare('SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(user.tenantId) as Record<string, any>[];

  res.json({
    logs: rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      details: r.details,
      createdAt: r.created_at,
    })),
  });
});

apiRouter.get('/backup/export', requireAuth, requireRole('ADMIN'), (req: AuthRequest, res: Response) => {
  const user = req.user!;
  const payload = {
    exportedAt: new Date().toISOString(),
    tenant: getTenantRow(user.tenantId),
    companies: db
      .prepare('SELECT * FROM companies WHERE tenant_id = ? AND deleted_at IS NULL')
      .all(user.tenantId),
    leads: db
      .prepare('SELECT * FROM leads WHERE tenant_id = ? AND deleted_at IS NULL')
      .all(user.tenantId),
    leadServices: db
      .prepare('SELECT * FROM lead_services WHERE tenant_id = ?')
      .all(user.tenantId),
    activities: db
      .prepare('SELECT * FROM activities WHERE tenant_id = ? AND deleted_at IS NULL')
      .all(user.tenantId),
    followups: db
      .prepare('SELECT * FROM followups WHERE tenant_id = ? AND deleted_at IS NULL')
      .all(user.tenantId),
    importArchives: db
      .prepare('SELECT * FROM import_archives WHERE tenant_id = ?')
      .all(user.tenantId),
  };
  logAudit(user.tenantId, user.id, user.name, 'BACKUP_EXPORTED', 'tenant', user.tenantId, 'Exported tenant JSON backup');
  res.json(payload);
});
