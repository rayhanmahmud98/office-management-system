import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppUrl,
  calculateConversionRates,
  detectDuplicateLead,
  formatBDT,
  formatDateBD,
  isFollowupOverdue,
  normalizeImportRow,
  sanitizeExternalUrl,
  validateStageTransition,
} from './crmRules.ts';

test('formatBDT formats Bangladeshi Taka with South Asian grouping and preserves missing values', () => {
  assert.equal(formatBDT(5000), '৳5,000.00');
  assert.equal(formatBDT(25000), '৳25,000.00');
  assert.equal(formatBDT(150000), '৳1,50,000.00');
  assert.equal(formatBDT(null), '—');
  assert.equal(formatBDT(undefined), '—');
});

test('formatDateBD formats dates as DD MMM YYYY', () => {
  assert.equal(formatDateBD('2026-12-01'), '01 Dec 2026');
  assert.equal(formatDateBD('2026-01-09'), '09 Jan 2026');
  assert.equal(formatDateBD(null), '—');
});

test('isFollowupOverdue evaluates scheduled date/time in Asia/Dhaka and ignores completed items', () => {
  // 2026-12-01T12:00:00Z is 2026-12-01 18:00 in Asia/Dhaka (UTC+6)
  const now = new Date('2026-12-01T12:00:00Z');
  assert.equal(isFollowupOverdue('2026-11-30', '10:00', 'Scheduled', now), true);
  assert.equal(isFollowupOverdue('2026-12-01', '17:30', 'Scheduled', now), true);
  assert.equal(isFollowupOverdue('2026-12-01', '18:30', 'Scheduled', now), false);
  assert.equal(isFollowupOverdue('2026-12-02', '09:00', 'Scheduled', now), false);
  assert.equal(isFollowupOverdue('2026-11-30', '10:00', 'Completed', now), false);
});

test('calculateConversionRates computes both Qualified and Overall conversion rates accurately', () => {
  const leads = [
    { status: 'New' as const },
    { status: 'Contacted' as const },
    { status: 'Interested' as const },
    { status: 'Proposal Sent' as const },
    { status: 'Won' as const },
    { status: 'Lost' as const },
  ];
  const metrics = calculateConversionRates(leads);
  assert.equal(metrics.totalLeads, 6);
  assert.equal(metrics.qualifiedLeads, 3); // Interested, Proposal Sent, Won
  assert.equal(metrics.wonLeads, 1);
  assert.equal(metrics.qualifiedConversionRate, 33.3);
  assert.equal(metrics.overallConversionRate, 16.7);
});

test('WP Nai maps to WhatsApp Availability = Not Available and never marks lead Lost or Completed', () => {
  const columnMap = {
    companyName: 'Company Name',
    businessCategory: 'Business Category',
    phoneNumber: 'Phone Number',
    address: 'Address',
    interestedService: 'Interested Service',
    date: 'Date',
    discussionSummary: 'Discussion Summary',
    status: 'Status',
    lastFollowup: 'Last Follow-up',
    nextFollowup: 'Next Follow-up',
    contactedBy: 'Contacted By',
  };

  const wpNaiRow = normalizeImportRow(
    {
      'Company Name': 'Beacon Academy',
      'Business Category': 'Education',
      'Phone Number': '01869183702',
      Address: 'Chattogram',
      'Interested Service': 'Website Development, SEO',
      Date: '2026-11-28',
      'Discussion Summary': 'Called client, WP Nai on this number',
      Status: 'WP Nai',
      'Last Follow-up': '2026-11-29',
      'Next Follow-up': '2026-12-03',
      'Contacted By': 'Asif',
    },
    columnMap
  );

  assert.equal(wpNaiRow.whatsappAvailability, 'Not Available');
  assert.notEqual(wpNaiRow.leadStatus, 'Lost');
  assert.equal(wpNaiRow.services.length, 2);
  assert.equal(wpNaiRow.needsReview, true);

  const ambiguousRow = normalizeImportRow(
    {
      'Company Name': 'Metro Clinic',
      'Phone Number': '01711000111',
      Status: 'Done',
      'Discussion Summary': 'Talked about branding',
    },
    columnMap,
    '2026-12-01'
  );
  assert.equal(ambiguousRow.leadStatus, 'New');
  assert.equal(ambiguousRow.needsReview, true);

  const meetRow = normalizeImportRow(
    {
      'Company Name': 'Apex Corp',
      'Phone Number': '01911000222',
      Status: 'Meet',
      'Discussion Summary': 'Office meeting confirmed',
    },
    columnMap,
    '2026-12-01'
  );
  assert.equal(meetRow.interactionType, 'Meeting');
});

test('buildWhatsAppUrl enforces WhatsApp availability independence', () => {
  assert.equal(buildWhatsAppUrl('01869-183702', 'Available'), 'https://wa.me/8801869183702');
  assert.equal(buildWhatsAppUrl('01869-183702', 'Not Available'), null);
  assert.equal(buildWhatsAppUrl('01869-183702', 'Not Checked'), null);
});

test('validateStageTransition requires conversion date for Won and lost reason + closure date for Lost', () => {
  assert.equal(validateStageTransition('Won', {}).valid, false);
  assert.equal(
    validateStageTransition('Won', { conversionDate: '2026-12-01', dealValue: 45000 }).valid,
    true
  );
  assert.equal(validateStageTransition('Lost', { lostReason: 'Price' }).valid, false);
  assert.equal(
    validateStageTransition('Lost', { lostReason: 'Price', closureDate: '2026-12-01' }).valid,
    true
  );
});

test('detectDuplicateLead catches matching phone or company+service and sanitizeExternalUrl blocks javascript URLs', () => {
  const existing = [
    {
      id: '1',
      companyName: 'ABC Education',
      phoneNumber: '+880 1869-183702',
      services: ['Website Development'],
    },
  ];
  assert.ok(
    detectDuplicateLead(
      { companyName: 'ABC Education', phoneNumber: '01869183702', services: ['Website Development'] },
      existing
    )
  );
  assert.equal(
    detectDuplicateLead(
      { companyName: 'New Org', phoneNumber: '01700000000', services: ['SEO'] },
      existing
    ),
    null
  );
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('itsolutionandservice.com'), 'https://itsolutionandservice.com/');
});
