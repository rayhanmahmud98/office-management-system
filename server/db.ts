import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDhakaDateString } from '../src/shared/crmRules';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'leadflow.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
`);

export const DEFAULT_TENANT_ID = '11111111-1111-4111-8111-111111111111';

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      founder_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone_primary TEXT NOT NULL,
      phone_secondary TEXT NOT NULL,
      website TEXT NOT NULL,
      address TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'BDT',
      currency_symbol TEXT NOT NULL DEFAULT '৳',
      timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
      date_format TEXT NOT NULL DEFAULT 'DD MMM YYYY',
      logo_path TEXT NOT NULL,
      notification_prefs_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(tenant_id, name)
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      role_id TEXT NOT NULL REFERENCES roles(id),
      permission_key TEXT NOT NULL,
      allowed INTEGER NOT NULL DEFAULT 1,
      UNIQUE(role_id, permission_key)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      role_id TEXT REFERENCES roles(id),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'MANAGER', 'EMPLOYEE')),
      designation TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      avatar_color TEXT NOT NULL DEFAULT '#079FE0',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT,
      UNIQUE(tenant_id, email)
    );

    CREATE TABLE IF NOT EXISTS business_categories (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lead_sources (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lost_reasons (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      name TEXT NOT NULL,
      business_category TEXT NOT NULL DEFAULT 'General Business',
      general_phone TEXT NOT NULL DEFAULT '',
      general_email TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      company_id TEXT NOT NULL REFERENCES companies(id),
      title TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      whatsapp_number TEXT NOT NULL DEFAULT '',
      whatsapp_availability TEXT NOT NULL DEFAULT 'Not Checked'
        CHECK(whatsapp_availability IN ('Available', 'Not Available', 'Not Checked')),
      email TEXT NOT NULL DEFAULT '',
      lead_source TEXT NOT NULL DEFAULT 'Direct',
      priority TEXT NOT NULL DEFAULT 'Medium'
        CHECK(priority IN ('Low', 'Medium', 'High', 'Urgent')),
      status TEXT NOT NULL DEFAULT 'New'
        CHECK(status IN ('New', 'Contacted', 'Interested', 'Meeting Scheduled', 'Proposal Sent', 'Negotiation', 'Won', 'Lost')),
      assigned_to TEXT REFERENCES users(id),
      created_by TEXT NOT NULL REFERENCES users(id),
      contact_date TEXT NOT NULL,
      last_followup_at TEXT,
      next_followup_date TEXT,
      next_followup_time TEXT,
      deal_value REAL,
      conversion_date TEXT,
      lost_reason TEXT,
      closure_date TEXT,
      needs_review INTEGER NOT NULL DEFAULT 0,
      review_note TEXT,
      notes TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS lead_services (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      lead_id TEXT NOT NULL REFERENCES leads(id),
      service_id TEXT REFERENCES services(id),
      service_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      lead_id TEXT NOT NULL REFERENCES leads(id),
      company_id TEXT NOT NULL REFERENCES companies(id),
      employee_id TEXT NOT NULL REFERENCES users(id),
      activity_type TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      summary TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT '',
      attachment_name TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS followups (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      lead_id TEXT NOT NULL REFERENCES leads(id),
      company_id TEXT NOT NULL REFERENCES companies(id),
      assigned_to TEXT NOT NULL REFERENCES users(id),
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL DEFAULT '11:00',
      method TEXT NOT NULL DEFAULT 'Phone Call',
      purpose TEXT NOT NULL DEFAULT '',
      reminder_minutes INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'Scheduled'
        CHECK(status IN ('Scheduled', 'Completed', 'Rescheduled', 'Cancelled')),
      outcome_notes TEXT,
      completed_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      lead_id TEXT REFERENCES leads(id),
      assigned_to TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      lead_id TEXT REFERENCES leads(id),
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS import_archives (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      batch_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      row_index INTEGER NOT NULL,
      raw_data_json TEXT NOT NULL,
      normalized_status TEXT NOT NULL,
      whatsapp_availability TEXT NOT NULL,
      needs_review INTEGER NOT NULL DEFAULT 0,
      review_reason TEXT,
      duplicate_warning TEXT,
      imported_lead_id TEXT REFERENCES leads(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_companies_tenant ON companies(tenant_id);
    CREATE INDEX IF NOT EXISTS idx_leads_tenant_assigned ON leads(tenant_id, assigned_to);
    CREATE INDEX IF NOT EXISTS idx_leads_tenant_status ON leads(tenant_id, status);
    CREATE INDEX IF NOT EXISTS idx_leads_company ON leads(company_id);
    CREATE INDEX IF NOT EXISTS idx_lead_services_lead ON lead_services(lead_id);
    CREATE INDEX IF NOT EXISTS idx_activities_lead ON activities(lead_id);
    CREATE INDEX IF NOT EXISTS idx_followups_tenant_date ON followups(tenant_id, scheduled_date, status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(tenant_id, user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant ON audit_logs(tenant_id, created_at);
  `);
}

function addDays(baseDateStr: string, offsetDays: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

export function seedInitialData(): void {
  const existingTenant = db
    .prepare('SELECT id FROM tenants WHERE id = ?')
    .get(DEFAULT_TENANT_ID) as { id: string } | undefined;

  if (existingTenant) return;

  const today = getDhakaDateString();

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO tenants (
        id, name, tagline, founder_name, email, phone_primary, phone_secondary,
        website, address, currency, currency_symbol, timezone, date_format, logo_path,
        notification_prefs_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      DEFAULT_TENANT_ID,
      'IT Solution & Service',
      'YOUR GROWTH, OUR MISSION',
      'Saiful Islam',
      'itssinfobd@gmail.com',
      '+880 1869-183702',
      '+880 1888-022808',
      'https://itsolutionandservice.com/',
      'Shah Niketan, 2nd Floor, Opposite Hotel Peninsula, G.E.C. Circle, Chattogram 4000, Bangladesh.',
      'BDT',
      '৳',
      'Asia/Dhaka',
      'DD MMM YYYY',
      '/assets/aistudio/WhatsApp_Image_2026-12-02_at_12.57.57_f07b4e84.jpeg',
      JSON.stringify({
        inAppFollowupDue: true,
        inAppOverdue: true,
        inAppAssignment: true,
        emailIntegrationConnected: false,
        whatsappApiConnected: false,
        googleCalendarConnected: false,
      })
    );

    const roleAdminId = crypto.randomUUID();
    const roleManagerId = crypto.randomUUID();
    const roleEmployeeId = crypto.randomUUID();

    db.prepare('INSERT INTO roles (id, tenant_id, name, description) VALUES (?, ?, ?, ?)').run(
      roleAdminId,
      DEFAULT_TENANT_ID,
      'ADMIN',
      'Full access to all leads, team accounts, settings, reports, and audit logs.'
    );
    db.prepare('INSERT INTO roles (id, tenant_id, name, description) VALUES (?, ?, ?, ?)').run(
      roleManagerId,
      DEFAULT_TENANT_ID,
      'MANAGER',
      'View all company leads, assign leads, manage follow-ups, and access team reports.'
    );
    db.prepare('INSERT INTO roles (id, tenant_id, name, description) VALUES (?, ?, ?, ?)').run(
      roleEmployeeId,
      DEFAULT_TENANT_ID,
      'EMPLOYEE',
      'View and manage assigned leads, log activities, schedule and complete follow-ups.'
    );

    const permissionsMatrix: Array<[string, string, number]> = [
      [roleAdminId, 'leads.view_all', 1],
      [roleAdminId, 'leads.assign', 1],
      [roleAdminId, 'team.manage', 1],
      [roleAdminId, 'settings.manage', 1],
      [roleAdminId, 'audit.view', 1],
      [roleManagerId, 'leads.view_all', 1],
      [roleManagerId, 'leads.assign', 1],
      [roleManagerId, 'team.manage', 0],
      [roleManagerId, 'settings.manage', 0],
      [roleManagerId, 'audit.view', 0],
      [roleEmployeeId, 'leads.view_all', 0],
      [roleEmployeeId, 'leads.assign', 0],
      [roleEmployeeId, 'team.manage', 0],
      [roleEmployeeId, 'settings.manage', 0],
      [roleEmployeeId, 'audit.view', 0],
    ];
    const insertPerm = db.prepare(
      'INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [rId, key, allowed] of permissionsMatrix) {
      insertPerm.run(crypto.randomUUID(), DEFAULT_TENANT_ID, rId, key, allowed);
    }

    const categories = [
      'Education & Training',
      'Consultancy & Immigration',
      'Driving & Vocational',
      'Creative & Media',
      'Corporate & B2B',
      'E-Commerce & Retail',
      'Healthcare',
      'Real Estate',
    ];
    const insertCat = db.prepare(
      'INSERT INTO business_categories (id, tenant_id, name) VALUES (?, ?, ?)'
    );
    for (const c of categories) {
      insertCat.run(crypto.randomUUID(), DEFAULT_TENANT_ID, c);
    }

    const servicesList = [
      ['Website Development', 'Custom business websites, portals, and e-commerce builds'],
      ['SEO', 'Search engine optimization and local visibility growth'],
      ['Digital Marketing', 'Meta, Google Ads, and performance lead campaigns'],
      ['Video Editing', 'Reels, promos, corporate videos, and motion graphics'],
      ['Graphic Design', 'Brand identity, social creatives, and print collateral'],
      ['Software Development', 'Custom web applications, ERP, and automation tools'],
      ['Branding', 'Complete corporate branding and positioning'],
      ['Training', 'Corporate IT, freelancing, and digital skills training'],
      ['Freelancing & Growth', 'Consultative business scaling and mentorship'],
    ];
    const serviceIds = new Map<string, string>();
    const insertService = db.prepare(
      'INSERT INTO services (id, tenant_id, name, description) VALUES (?, ?, ?, ?)'
    );
    for (const [sName, sDesc] of servicesList) {
      const sid = crypto.randomUUID();
      serviceIds.set(sName, sid);
      insertService.run(sid, DEFAULT_TENANT_ID, sName, sDesc);
    }

    const sources = [
      'Facebook Ad',
      'WhatsApp Inquiry',
      'Cold Call',
      'Website Form',
      'Referral',
      'Google Maps',
      'LinkedIn',
      'Walk-in',
    ];
    const insertSource = db.prepare(
      'INSERT INTO lead_sources (id, tenant_id, name) VALUES (?, ?, ?)'
    );
    for (const src of sources) {
      insertSource.run(crypto.randomUUID(), DEFAULT_TENANT_ID, src);
    }

    const lostReasons = [
      'Price',
      'No Response',
      'Competitor',
      'No Requirement',
      'Not Interested',
      'Other',
    ];
    const insertReason = db.prepare(
      'INSERT INTO lost_reasons (id, tenant_id, name) VALUES (?, ?, ?)'
    );
    for (const r of lostReasons) {
      insertReason.run(crypto.randomUUID(), DEFAULT_TENANT_ID, r);
    }

    // Seed sample employees (password_hash left null until workspace claim or env setup)
    const adminId = '22222222-2222-4222-8222-222222222201';
    const managerId = '22222222-2222-4222-8222-222222222202';
    const asifId = '22222222-2222-4222-8222-222222222203';
    const rahimId = '22222222-2222-4222-8222-222222222204';

    const insertUser = db.prepare(`
      INSERT INTO users (id, tenant_id, role_id, name, email, phone, role, designation, is_active, is_demo, avatar_color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
    `);
    insertUser.run(
      adminId,
      DEFAULT_TENANT_ID,
      roleAdminId,
      'Admin User',
      'admin@itsolutionandservice.com',
      '+880 1869-183702',
      'ADMIN',
      'Founder & Managing Admin',
      '#111827'
    );
    insertUser.run(
      managerId,
      DEFAULT_TENANT_ID,
      roleManagerId,
      'Manager User',
      'manager@itsolutionandservice.com',
      '+880 1888-022808',
      'MANAGER',
      'Sales Operations Manager',
      '#079FE0'
    );
    insertUser.run(
      asifId,
      DEFAULT_TENANT_ID,
      roleEmployeeId,
      'Asif',
      'asif@itsolutionandservice.com',
      '+880 1711-234567',
      'EMPLOYEE',
      'Senior Business Development Executive',
      '#0F766E'
    );
    insertUser.run(
      rahimId,
      DEFAULT_TENANT_ID,
      roleEmployeeId,
      'Rahim',
      'rahim@itsolutionandservice.com',
      '+880 1912-345678',
      'EMPLOYEE',
      'Client Solutions Executive',
      '#B45309'
    );

    // Seed sample companies
    const compAbc = '33333333-3333-4333-8333-333333333301';
    const compGlobal = '33333333-3333-4333-8333-333333333302';
    const compSmart = '33333333-3333-4333-8333-333333333303';
    const compCreative = '33333333-3333-4333-8333-333333333304';
    const compPrime = '33333333-3333-4333-8333-333333333305';

    const insertCompany = db.prepare(`
      INSERT INTO companies (id, tenant_id, name, business_category, general_phone, general_email, website, address, notes, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertCompany.run(
      compAbc,
      DEFAULT_TENANT_ID,
      'ABC Education',
      'Education & Training',
      '+880 1811-445566',
      'info@abceducation.example',
      'https://abceducation.example',
      'G.E.C. Circle, Chattogram',
      'Sample data: Multi-service coaching & admission institute with separate department leads.'
    );
    insertCompany.run(
      compGlobal,
      DEFAULT_TENANT_ID,
      'Global Consultancy',
      'Consultancy & Immigration',
      '+880 1715-889900',
      'hello@globalconsultancy.example',
      'https://globalconsultancy.example',
      'Agrabad C/A, Chattogram',
      'Sample data: Student visa & corporate advisory agency.'
    );
    insertCompany.run(
      compSmart,
      DEFAULT_TENANT_ID,
      'Smart Driving School',
      'Driving & Vocational',
      '+880 1911-223344',
      'contact@smartdriving.example',
      '',
      'Nasirabad, Chattogram',
      'Sample data: Driving training academy; primary desk number has no WhatsApp (WP Nai).'
    );
    insertCompany.run(
      compCreative,
      DEFAULT_TENANT_ID,
      'Creative Academy',
      'Creative & Media',
      '+880 1612-778899',
      'studio@creativeacademy.example',
      'https://creativeacademy.example',
      'Mehedibag, Chattogram',
      'Sample data: Design & multimedia skill institute.'
    );
    insertCompany.run(
      compPrime,
      DEFAULT_TENANT_ID,
      'Prime Business Solutions',
      'Corporate & B2B',
      '+880 1844-556677',
      'ops@primebiz.example',
      'https://primebiz.example',
      'Khulshi, Chattogram',
      'Sample data: Enterprise B2B consultancy & software buyer.'
    );

    // Seed sample leads (demonstrating multi-lead per company, multi-service, WP Nai independence, various stages)
    const leadsSeed: Array<{
      id: string;
      companyId: string;
      title: string;
      contactPerson: string;
      phone: string;
      waPhone: string;
      waAvail: 'Available' | 'Not Available' | 'Not Checked';
      email: string;
      services: string[];
      source: string;
      priority: 'Low' | 'Medium' | 'High' | 'Urgent';
      status: string;
      assignedTo: string;
      createdBy: string;
      contactDate: string;
      lastFollowup: string | null;
      nextDate: string | null;
      nextTime: string | null;
      dealValue: number | null;
      conversionDate: string | null;
      lostReason: string | null;
      closureDate: string | null;
      notes: string;
    }> = [
      {
        id: '44444444-4444-4444-8444-444444444401',
        companyId: compAbc,
        title: 'ABC Education — Institutional Website Revamp',
        contactPerson: 'Tariqul Hasan',
        phone: '+880 1811-445566',
        waPhone: '+880 1811-445566',
        waAvail: 'Available',
        email: 'tariq@abceducation.example',
        services: ['Website Development', 'Graphic Design'],
        source: 'Facebook Ad',
        priority: 'High',
        status: 'Proposal Sent',
        assignedTo: asifId,
        createdBy: managerId,
        contactDate: addDays(today, -12),
        lastFollowup: addDays(today, -2),
        nextDate: today,
        nextTime: '11:30',
        dealValue: 45000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Sent full admission portal proposal with BDT pricing.',
      },
      {
        id: '44444444-4444-4444-8444-444444444402',
        companyId: compAbc,
        title: 'ABC Education — Local & Organic SEO Retainer',
        contactPerson: 'Tariqul Hasan',
        phone: '+880 1811-445566',
        waPhone: '+880 1811-445566',
        waAvail: 'Available',
        email: 'tariq@abceducation.example',
        services: ['SEO'],
        source: 'Referral',
        priority: 'Medium',
        status: 'Interested',
        assignedTo: asifId,
        createdBy: asifId,
        contactDate: addDays(today, -6),
        lastFollowup: addDays(today, -1),
        nextDate: addDays(today, 2),
        nextTime: '15:00',
        dealValue: 18000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Separate SEO opportunity under ABC Education.',
      },
      {
        id: '44444444-4444-4444-8444-444444444403',
        companyId: compAbc,
        title: 'ABC Education — Admission Season Ad Campaign',
        contactPerson: 'Nadia Rahman',
        phone: '+880 1811-445577',
        waPhone: '+880 1811-445577',
        waAvail: 'Available',
        email: 'nadia@abceducation.example',
        services: ['Digital Marketing', 'Video Editing'],
        source: 'WhatsApp Inquiry',
        priority: 'High',
        status: 'Contacted',
        assignedTo: rahimId,
        createdBy: managerId,
        contactDate: addDays(today, -4),
        lastFollowup: addDays(today, -1),
        nextDate: today,
        nextTime: '16:00',
        dealValue: 30000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Separate Digital Marketing lead under ABC Education.',
      },
      {
        id: '44444444-4444-4444-8444-444444444404',
        companyId: compGlobal,
        title: 'Global Consultancy — Student CRM & Web Portal',
        contactPerson: 'Mahmudul Karim',
        phone: '+880 1715-889900',
        waPhone: '+880 1715-889900',
        waAvail: 'Available',
        email: 'karim@globalconsultancy.example',
        services: ['Software Development', 'Website Development'],
        source: 'Referral',
        priority: 'Urgent',
        status: 'Won',
        assignedTo: asifId,
        createdBy: adminId,
        contactDate: addDays(today, -20),
        lastFollowup: addDays(today, -5),
        nextDate: null,
        nextTime: null,
        dealValue: 150000,
        conversionDate: addDays(today, -5),
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Closed Won deal for custom student portal.',
      },
      {
        id: '44444444-4444-4444-8444-444444444405',
        companyId: compGlobal,
        title: 'Global Consultancy — Brand Identity & Print Kit',
        contactPerson: 'Farhana Akter',
        phone: '+880 1715-889911',
        waPhone: '',
        waAvail: 'Not Checked',
        email: 'farhana@globalconsultancy.example',
        services: ['Branding', 'Graphic Design'],
        source: 'Website Form',
        priority: 'Medium',
        status: 'Meeting Scheduled',
        assignedTo: rahimId,
        createdBy: managerId,
        contactDate: addDays(today, -7),
        lastFollowup: addDays(today, -2),
        nextDate: addDays(today, 1),
        nextTime: '12:00',
        dealValue: 25000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Office presentation scheduled at G.E.C. Circle.',
      },
      {
        id: '44444444-4444-4444-8444-444444444406',
        companyId: compSmart,
        title: 'Smart Driving School — Lead Gen & Promo Videos',
        contactPerson: 'Kamrul Islam',
        phone: '+880 1911-223344',
        waPhone: '',
        waAvail: 'Not Available',
        email: '',
        services: ['Digital Marketing', 'Video Editing'],
        source: 'Cold Call',
        priority: 'High',
        status: 'Interested',
        assignedTo: asifId,
        createdBy: asifId,
        contactDate: addDays(today, -8),
        lastFollowup: addDays(today, -3),
        nextDate: addDays(today, -1), // Overdue!
        nextTime: '10:30',
        dealValue: 22000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: WP Nai on primary number — follow up via direct phone call.',
      },
      {
        id: '44444444-4444-4444-8444-444444444407',
        companyId: compCreative,
        title: 'Creative Academy — Video Course Production & Social',
        contactPerson: 'Sadia Chowdhury',
        phone: '+880 1612-778899',
        waPhone: '+880 1612-778899',
        waAvail: 'Available',
        email: 'sadia@creativeacademy.example',
        services: ['Video Editing', 'Graphic Design', 'Digital Marketing'],
        source: 'Google Maps',
        priority: 'High',
        status: 'Negotiation',
        assignedTo: rahimId,
        createdBy: rahimId,
        contactDate: addDays(today, -14),
        lastFollowup: addDays(today, -2),
        nextDate: today,
        nextTime: '17:15',
        dealValue: 55000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Negotiating 3-month creative retainer.',
      },
      {
        id: '44444444-4444-4444-8444-444444444408',
        companyId: compPrime,
        title: 'Prime Business Solutions — Custom ERP Module',
        contactPerson: 'Ashraful Alam',
        phone: '+880 1844-556677',
        waPhone: '+880 1844-556677',
        waAvail: 'Available',
        email: 'ashraf@primebiz.example',
        services: ['Software Development'],
        source: 'LinkedIn',
        priority: 'Urgent',
        status: 'Won',
        assignedTo: managerId,
        createdBy: adminId,
        contactDate: addDays(today, -25),
        lastFollowup: addDays(today, -10),
        nextDate: null,
        nextTime: null,
        dealValue: 85000,
        conversionDate: addDays(today, -10),
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: Signed annual software license & implementation.',
      },
      {
        id: '44444444-4444-4444-8444-444444444409',
        companyId: compPrime,
        title: 'Prime Business Solutions — Corporate SEO Audit',
        contactPerson: 'Ashraful Alam',
        phone: '+880 1844-556677',
        waPhone: '+880 1844-556677',
        waAvail: 'Available',
        email: 'ashraf@primebiz.example',
        services: ['SEO'],
        source: 'Cold Call',
        priority: 'Low',
        status: 'Lost',
        assignedTo: rahimId,
        createdBy: rahimId,
        contactDate: addDays(today, -18),
        lastFollowup: addDays(today, -9),
        nextDate: null,
        nextTime: null,
        dealValue: 15000,
        conversionDate: null,
        lostReason: 'Price',
        closureDate: addDays(today, -9),
        notes: 'Sample record: Budget deferred for Q2.',
      },
      {
        id: '44444444-4444-4444-8444-444444444410',
        companyId: compPrime,
        title: 'Prime Business Solutions — Landing Page & Training',
        contactPerson: 'Nusrat Jahan',
        phone: '+880 1844-556688',
        waPhone: '',
        waAvail: 'Not Available',
        email: 'nusrat@primebiz.example',
        services: ['Website Development', 'Training'],
        source: 'Walk-in',
        priority: 'Medium',
        status: 'New',
        assignedTo: asifId,
        createdBy: managerId,
        contactDate: today,
        lastFollowup: null,
        nextDate: addDays(today, 1),
        nextTime: '11:00',
        dealValue: null,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: New inquiry from corporate walk-in; phone-only contact.',
      },
    ];

    const insertLead = db.prepare(`
      INSERT INTO leads (
        id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
        whatsapp_availability, email, lead_source, priority, status, assigned_to, created_by,
        contact_date, last_followup_at, next_followup_date, next_followup_time, deal_value,
        conversion_date, lost_reason, closure_date, needs_review, review_note, notes, is_demo,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, 1, ?, ?)
    `);

    const insertLeadService = db.prepare(`
      INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const l of leadsSeed) {
      const createdIso = `${l.contactDate}T10:00:00.000Z`;
      insertLead.run(
        l.id,
        DEFAULT_TENANT_ID,
        l.companyId,
        l.title,
        l.contactPerson,
        l.phone,
        l.waPhone,
        l.waAvail,
        l.email,
        l.source,
        l.priority,
        l.status,
        l.assignedTo,
        l.createdBy,
        l.contactDate,
        l.lastFollowup,
        l.nextDate,
        l.nextTime,
        l.dealValue,
        l.conversionDate,
        l.lostReason,
        l.closureDate,
        l.notes,
        createdIso,
        createdIso
      );
      for (const sName of l.services) {
        insertLeadService.run(
          crypto.randomUUID(),
          DEFAULT_TENANT_ID,
          l.id,
          serviceIds.get(sName) ?? null,
          sName
        );
      }
    }

    // Seed chronological activities
    const insertActivity = db.prepare(`
      INSERT INTO activities (id, tenant_id, lead_id, company_id, employee_id, activity_type, occurred_at, summary, outcome, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[0].id,
      compAbc,
      asifId,
      'Proposal Sent',
      `${addDays(today, -2)}T14:30:00`,
      'Shared institutional website & admission portal proposal (৳45,000) via WhatsApp.',
      'Client reviewing scope with principal',
    );
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[0].id,
      compAbc,
      asifId,
      'WhatsApp',
      `${addDays(today, -5)}T11:15:00`,
      'Discussed admission form workflow and student notice board.',
      'Requested quotation PDF',
    );
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[5].id,
      compSmart,
      asifId,
      'Phone Call',
      `${addDays(today, -3)}T12:00:00`,
      'Called Mr. Kamrul regarding driving school promo video & Meta ad package. Verified WP Nai on this number.',
      'Asked to call back for schedule confirmation',
    );
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[6].id,
      compCreative,
      rahimId,
      'Meeting',
      `${addDays(today, -2)}T16:00:00`,
      'In-person studio visit to review course recording & video editing SLA.',
      'Positive feedback, final pricing review today',
    );
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[2].id,
      compAbc,
      rahimId,
      'PDF Sent',
      `${addDays(today, -1)}T15:20:00`,
      'Sent Digital Marketing case study & admission funnel PDF deck.',
      'Scheduled follow-up call',
    );
    insertActivity.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[3].id,
      compGlobal,
      asifId,
      'Proposal Sent',
      `${addDays(today, -6)}T13:10:00`,
      'Finalized student CRM contract at ৳1,50,000.00.',
      'Approved & Converted to Won',
    );

    // Seed followups (Today, Upcoming, Overdue, Completed)
    const insertFollowup = db.prepare(`
      INSERT INTO followups (
        id, tenant_id, lead_id, company_id, assigned_to, scheduled_date, scheduled_time,
        method, purpose, reminder_minutes, status, outcome_notes, completed_at, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 30, ?, ?, ?, 1)
    `);
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[0].id,
      compAbc,
      asifId,
      today,
      '11:30',
      'WhatsApp',
      'Follow up on website proposal feedback',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[2].id,
      compAbc,
      rahimId,
      today,
      '16:00',
      'WhatsApp',
      'Confirm admission ad budget & campaign start date',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[6].id,
      compCreative,
      rahimId,
      today,
      '17:15',
      'Phone Call',
      'Finalize monthly video editing retainer agreement',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[5].id,
      compSmart,
      asifId,
      addDays(today, -1),
      '10:30',
      'Phone Call',
      'Direct phone call for Smart Driving School shoot schedule (WP Nai)',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[4].id,
      compGlobal,
      rahimId,
      addDays(today, 1),
      '12:00',
      'Meeting',
      'Present branding & print mockup samples',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[1].id,
      compAbc,
      asifId,
      addDays(today, 2),
      '15:00',
      'WhatsApp',
      'Share keyword audit report for SEO retainer',
      'Scheduled',
      null,
      null
    );
    insertFollowup.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      leadsSeed[3].id,
      compGlobal,
      asifId,
      addDays(today, -5),
      '14:00',
      'Meeting',
      'Contract signing and advance collection',
      'Completed',
      'Signed agreement and received advance invoice approval.',
      `${addDays(today, -5)}T15:00:00`
    );

    // Seed notifications
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, tenant_id, user_id, type, title, message, lead_id, is_read)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `);
    insertNotif.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      asifId,
      'Overdue Follow-up',
      'Overdue Follow-up: Smart Driving School',
      'Phone call scheduled for yesterday at 10:30 AM is overdue.',
      leadsSeed[5].id
    );
    insertNotif.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      asifId,
      'Follow-up Due',
      'Follow-up Today: ABC Education',
      'Proposal follow-up via WhatsApp scheduled at 11:30 AM.',
      leadsSeed[0].id
    );
    insertNotif.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      adminId,
      'Status Changed',
      'Deal Won: Global Consultancy',
      'Asif closed Global Consultancy — Student CRM & Web Portal (৳1,50,000.00).',
      leadsSeed[3].id
    );
    insertNotif.run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      managerId,
      'Overdue Follow-up',
      'Team Overdue Follow-up Alert',
      'Smart Driving School follow-up assigned to Asif is past due.',
      leadsSeed[5].id
    );

    db.prepare(`
      INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, entity_type, entity_id, details)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      DEFAULT_TENANT_ID,
      adminId,
      'Admin User',
      'WORKSPACE_SEEDED',
      'tenant',
      DEFAULT_TENANT_ID,
      'Initialized IT Solution & Service LeadFlow CRM sandbox with clearly labelled sample records.'
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function initializeDatabase(): void {
  initSchema();
  seedInitialData();
  db.prepare(
    `UPDATE tenants SET logo_path = ? WHERE id = ? AND (logo_path LIKE '%8ac32850%' OR logo_path LIKE '%fab5ff22%')`
  ).run(
    '/assets/aistudio/WhatsApp_Image_2026-12-02_at_12.57.57_f07b4e84.jpeg',
    DEFAULT_TENANT_ID
  );
}
