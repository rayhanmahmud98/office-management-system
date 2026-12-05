import crypto from 'node:crypto';
import { DEFAULT_TENANT_ID, queryOne, withTransaction } from './db.ts';
import { getDhakaDateString } from '../src/shared/crmRules.ts';

function addDays(baseDateStr: string, offsetDays: number): string {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

export async function seedInitialData(): Promise<void> {
  const existingTenant = await queryOne<{ id: string }>(
    'SELECT id FROM tenants WHERE id = $1',
    [DEFAULT_TENANT_ID]
  );
  if (existingTenant) return;

  const today = getDhakaDateString();

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO tenants (
        id, name, tagline, founder_name, email, phone_primary, phone_secondary,
        website, address, currency, currency_symbol, timezone, date_format, logo_path,
        notification_prefs_json
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)`,
      [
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
        }),
      ]
    );

    const roleAdminId = crypto.randomUUID();
    const roleManagerId = crypto.randomUUID();
    const roleEmployeeId = crypto.randomUUID();

    await client.query(
      'INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)',
      [
        roleAdminId,
        DEFAULT_TENANT_ID,
        'ADMIN',
        'Full access to all leads, Proofly tasks, reviews, attendance corrections, office schedule config, team accounts, settings, and audit logs.',
      ]
    );
    await client.query(
      'INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)',
      [
        roleManagerId,
        DEFAULT_TENANT_ID,
        'MANAGER',
        'Tenant-wide access to CRM leads, Proofly task assignments, proof reviews, team attendance visibility, and reports.',
      ]
    );
    await client.query(
      'INSERT INTO roles (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)',
      [
        roleEmployeeId,
        DEFAULT_TENANT_ID,
        'EMPLOYEE',
        'Manage assigned CRM leads, execute assigned Proofly tasks, submit proof URLs/completion requests, and mark own daily attendance.',
      ]
    );

    const crmPermissions: Array<[string, string, boolean]> = [
      [roleAdminId, 'leads.view_all', true],
      [roleAdminId, 'leads.assign', true],
      [roleAdminId, 'team.manage', true],
      [roleAdminId, 'settings.manage', true],
      [roleAdminId, 'audit.view', true],
      [roleManagerId, 'leads.view_all', true],
      [roleManagerId, 'leads.assign', true],
      [roleManagerId, 'team.manage', false],
      [roleManagerId, 'settings.manage', false],
      [roleManagerId, 'audit.view', false],
      [roleEmployeeId, 'leads.view_all', false],
      [roleEmployeeId, 'leads.assign', false],
      [roleEmployeeId, 'team.manage', false],
      [roleEmployeeId, 'settings.manage', false],
      [roleEmployeeId, 'audit.view', false],
    ];

    const prooflyPermissionsByRole: Array<[string, Record<string, boolean>]> = [
      [
        roleAdminId,
        {
          'proofly.tasks.view_all': true,
          'proofly.tasks.view_own': true,
          'proofly.tasks.create': true,
          'proofly.tasks.manage': true,
          'proofly.tasks.progress_own': true,
          'proofly.proofs.submit_own': true,
          'proofly.proofs.view_all': true,
          'proofly.proofs.view_own': true,
          'proofly.proofs.review': true,
          'proofly.attendance.mark_own': true,
          'proofly.attendance.view_all': true,
          'proofly.attendance.view_own': true,
          'proofly.attendance.correct': true,
          'proofly.schedule.view': true,
          'proofly.schedule.manage': true,
          'proofly.reports.view_all': true,
          'proofly.reports.view_own': true,
          'proofly.settings.manage': true,
        },
      ],
      [
        roleManagerId,
        {
          'proofly.tasks.view_all': true,
          'proofly.tasks.view_own': true,
          'proofly.tasks.create': true,
          'proofly.tasks.manage': true,
          'proofly.tasks.progress_own': true,
          'proofly.proofs.submit_own': true,
          'proofly.proofs.view_all': true,
          'proofly.proofs.view_own': true,
          'proofly.proofs.review': true,
          'proofly.attendance.mark_own': true,
          'proofly.attendance.view_all': true,
          'proofly.attendance.view_own': true,
          'proofly.attendance.correct': false,
          'proofly.schedule.view': true,
          'proofly.schedule.manage': false,
          'proofly.reports.view_all': true,
          'proofly.reports.view_own': true,
          'proofly.settings.manage': false,
        },
      ],
      [
        roleEmployeeId,
        {
          'proofly.tasks.view_all': false,
          'proofly.tasks.view_own': true,
          'proofly.tasks.create': false,
          'proofly.tasks.manage': false,
          'proofly.tasks.progress_own': true,
          'proofly.proofs.submit_own': true,
          'proofly.proofs.view_all': false,
          'proofly.proofs.view_own': true,
          'proofly.proofs.review': false,
          'proofly.attendance.mark_own': true,
          'proofly.attendance.view_all': false,
          'proofly.attendance.view_own': true,
          'proofly.attendance.correct': false,
          'proofly.schedule.view': true,
          'proofly.schedule.manage': false,
          'proofly.reports.view_all': false,
          'proofly.reports.view_own': true,
          'proofly.settings.manage': false,
        },
      ],
    ];

    for (const [rId, key, allowed] of crmPermissions) {
      await client.query(
        'INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (role_id, permission_key) DO NOTHING',
        [crypto.randomUUID(), DEFAULT_TENANT_ID, rId, key, allowed]
      );
    }
    for (const [rId, perms] of prooflyPermissionsByRole) {
      for (const [key, allowed] of Object.entries(perms)) {
        await client.query(
          'INSERT INTO permissions (id, tenant_id, role_id, permission_key, allowed) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (role_id, permission_key) DO NOTHING',
          [crypto.randomUUID(), DEFAULT_TENANT_ID, rId, key, allowed]
        );
      }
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
    for (const c of categories) {
      await client.query(
        'INSERT INTO business_categories (id, tenant_id, name) VALUES ($1, $2, $3)',
        [crypto.randomUUID(), DEFAULT_TENANT_ID, c]
      );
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
    for (const [sName, sDesc] of servicesList) {
      const sid = crypto.randomUUID();
      serviceIds.set(sName, sid);
      await client.query(
        'INSERT INTO services (id, tenant_id, name, description) VALUES ($1, $2, $3, $4)',
        [sid, DEFAULT_TENANT_ID, sName, sDesc]
      );
    }

    for (const src of [
      'Facebook Ad',
      'WhatsApp Inquiry',
      'Cold Call',
      'Website Form',
      'Referral',
      'Google Maps',
      'LinkedIn',
      'Walk-in',
    ]) {
      await client.query(
        'INSERT INTO lead_sources (id, tenant_id, name) VALUES ($1, $2, $3)',
        [crypto.randomUUID(), DEFAULT_TENANT_ID, src]
      );
    }

    for (const r of ['Price', 'No Response', 'Competitor', 'No Requirement', 'Not Interested', 'Other']) {
      await client.query(
        'INSERT INTO lost_reasons (id, tenant_id, name) VALUES ($1, $2, $3)',
        [crypto.randomUUID(), DEFAULT_TENANT_ID, r]
      );
    }

    const adminId = '22222222-2222-4222-8222-222222222201';
    const managerId = '22222222-2222-4222-8222-222222222202';
    const asifId = '22222222-2222-4222-8222-222222222203';
    const rahimId = '22222222-2222-4222-8222-222222222204';

    const usersSeed = [
      [adminId, roleAdminId, 'Admin User', 'admin@itsolutionandservice.com', '+880 1869-183702', 'ADMIN', 'Founder & Managing Admin', '#111827'],
      [managerId, roleManagerId, 'Manager User', 'manager@itsolutionandservice.com', '+880 1888-022808', 'MANAGER', 'Sales Operations Manager', '#079FE0'],
      [asifId, roleEmployeeId, 'Asif', 'asif@itsolutionandservice.com', '+880 1711-234567', 'EMPLOYEE', 'Senior Business Development Executive', '#0F766E'],
      [rahimId, roleEmployeeId, 'Rahim', 'rahim@itsolutionandservice.com', '+880 1912-345678', 'EMPLOYEE', 'Client Solutions Executive', '#B45309'],
    ];

    for (const [id, rId, name, email, phone, role, designation, color] of usersSeed) {
      await client.query(
        `INSERT INTO users (id, tenant_id, role_id, name, email, phone, role, designation, is_active, is_demo, avatar_color)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, TRUE, $9)`,
        [id, DEFAULT_TENANT_ID, rId, name, email, phone, role, designation, color]
      );
    }

    const compAbc = '33333333-3333-4333-8333-333333333301';
    const compGlobal = '33333333-3333-4333-8333-333333333302';
    const compSmart = '33333333-3333-4333-8333-333333333303';
    const compCreative = '33333333-3333-4333-8333-333333333304';
    const compPrime = '33333333-3333-4333-8333-333333333305';

    const companiesSeed = [
      [compAbc, 'ABC Education', 'Education & Training', '+880 1811-445566', 'info@abceducation.example', 'https://abceducation.example', 'G.E.C. Circle, Chattogram', 'Sample data: Multi-service coaching & admission institute with separate department leads.'],
      [compGlobal, 'Global Consultancy', 'Consultancy & Immigration', '+880 1715-889900', 'hello@globalconsultancy.example', 'https://globalconsultancy.example', 'Agrabad C/A, Chattogram', 'Sample data: Student visa & corporate advisory agency.'],
      [compSmart, 'Smart Driving School', 'Driving & Vocational', '+880 1911-223344', 'contact@smartdriving.example', '', 'Nasirabad, Chattogram', 'Sample data: Driving training academy; primary desk number has no WhatsApp (WP Nai).'],
      [compCreative, 'Creative Academy', 'Creative & Media', '+880 1612-778899', 'studio@creativeacademy.example', 'https://creativeacademy.example', 'Mehedibag, Chattogram', 'Sample data: Design & multimedia skill institute.'],
      [compPrime, 'Prime Business Solutions', 'Corporate & B2B', '+880 1844-556677', 'ops@primebiz.example', 'https://primebiz.example', 'Khulshi, Chattogram', 'Sample data: Enterprise B2B consultancy & software buyer.'],
    ];

    for (const [id, name, cat, phone, email, web, addr, notes] of companiesSeed) {
      await client.query(
        `INSERT INTO companies (id, tenant_id, name, business_category, general_phone, general_email, website, address, notes, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
        [id, DEFAULT_TENANT_ID, name, cat, phone, email, web, addr, notes]
      );
    }

    const leadsSeed = [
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
        id: '44444444-4444-4444-8444-444444444403',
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
        assignedTo: rahimId,
        createdBy: rahimId,
        contactDate: addDays(today, -8),
        lastFollowup: addDays(today, -3),
        nextDate: addDays(today, -1),
        nextTime: '10:30',
        dealValue: 22000,
        conversionDate: null,
        lostReason: null,
        closureDate: null,
        notes: 'Sample record: WP Nai on primary number — follow up via direct phone call.',
      },
    ];

    for (const l of leadsSeed) {
      const createdIso = `${l.contactDate}T10:00:00.000Z`;
      await client.query(
        `INSERT INTO leads (
          id, tenant_id, company_id, title, contact_person, phone_number, whatsapp_number,
          whatsapp_availability, email, lead_source, priority, status, assigned_to, created_by,
          contact_date, last_followup_at, next_followup_date, next_followup_time, deal_value,
          conversion_date, lost_reason, closure_date, needs_review, review_note, notes, is_demo,
          created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, FALSE, NULL, $23, TRUE, $24, $25)`,
        [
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
          createdIso,
        ]
      );
      for (const sName of l.services) {
        await client.query(
          `INSERT INTO lead_services (id, tenant_id, lead_id, service_id, service_name)
           VALUES ($1, $2, $3, $4, $5)`,
          [crypto.randomUUID(), DEFAULT_TENANT_ID, l.id, serviceIds.get(sName) ?? null, sName]
        );
      }
    }

    await client.query(
      `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_name, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        crypto.randomUUID(),
        DEFAULT_TENANT_ID,
        adminId,
        'Admin User',
        'WORKSPACE_SEEDED',
        'tenant',
        DEFAULT_TENANT_ID,
        'Initialized PostgreSQL LeadFlow CRM & Proofly workspace.',
      ]
    );
  });
}
