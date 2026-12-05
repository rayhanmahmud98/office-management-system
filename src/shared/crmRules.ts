import type {
  ActivityType,
  FollowupStatus,
  Lead,
  LeadStatus,
  WhatsAppAvailability,
} from './types.ts';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats a numeric value in Bangladeshi Taka (BDT) using South Asian digit grouping.
 * Examples:
 *   5000 -> ৳5,000.00
 *   25000 -> ৳25,000.00
 *   150000 -> ৳1,50,000.00
 * Never invents missing deal values: returns '—' when null/undefined/NaN.
 */
export function formatBDT(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const negative = num < 0;
  const abs = Math.abs(num);
  const fixed = abs.toFixed(2);
  const [intPart, decPart] = fixed.split('.');

  let grouped = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const rest = intPart.slice(0, -3);
    const restGrouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${restGrouped},${lastThree}`;
  }

  return `${negative ? '-' : ''}৳${grouped}.${decPart}`;
}

/**
 * Returns YYYY-MM-DD in Asia/Dhaka (UTC+6) for a given Date.
 */
export function getDhakaDateString(date: Date = new Date()): string {
  const dhakaMs = date.getTime() + 6 * 60 * 60 * 1000;
  const d = new Date(dhakaMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns HH:MM (24h) in Asia/Dhaka (UTC+6) for a given Date.
 */
export function getDhakaTimeString(date: Date = new Date()): string {
  const dhakaMs = date.getTime() + 6 * 60 * 60 * 1000;
  const d = new Date(dhakaMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Formats a YYYY-MM-DD or ISO timestamp into `DD MMM YYYY` in Asia/Dhaka.
 */
export function formatDateBD(input: string | null | undefined): string {
  if (!input) return '—';
  const trimmed = input.trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    const monthIdx = Number(m) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${d} ${MONTHS_SHORT[monthIdx]} ${y}`;
    }
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  const dhakaMs = parsed.getTime() + 6 * 60 * 60 * 1000;
  const d = new Date(dhakaMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = MONTHS_SHORT[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

export function formatTime12h(time24: string | null | undefined): string {
  if (!time24) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(time24.trim());
  if (!match) return time24;
  let hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? 'PM' : 'AM';
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${suffix}`;
}

/**
 * Determines if a follow-up is overdue based on Asia/Dhaka date/time and completion status.
 */
export function isFollowupOverdue(
  scheduledDate: string,
  scheduledTime: string | null | undefined,
  status: FollowupStatus,
  now: Date = new Date()
): boolean {
  if (status === 'Completed' || status === 'Cancelled') {
    return false;
  }
  if (!scheduledDate) return false;
  const todayDhaka = getDhakaDateString(now);
  if (scheduledDate < todayDhaka) return true;
  if (scheduledDate > todayDhaka) return false;
  const timeStr = (scheduledTime || '23:59').slice(0, 5);
  const nowTimeDhaka = getDhakaTimeString(now);
  return timeStr < nowTimeDhaka;
}

const QUALIFIED_STAGES: ReadonlySet<LeadStatus> = new Set<LeadStatus>([
  'Interested',
  'Meeting Scheduled',
  'Proposal Sent',
  'Negotiation',
  'Won',
]);

export interface ConversionMetrics {
  totalLeads: number;
  qualifiedLeads: number;
  wonLeads: number;
  qualifiedConversionRate: number; // Won Leads / Qualified Leads * 100
  overallConversionRate: number; // Won Leads / Total Created Leads * 100
}

export function calculateConversionRates(
  leads: Pick<Lead, 'status'>[]
): ConversionMetrics {
  const totalLeads = leads.length;
  const wonLeads = leads.filter((l) => l.status === 'Won').length;
  const qualifiedLeads = leads.filter((l) => QUALIFIED_STAGES.has(l.status)).length;

  const qualifiedConversionRate =
    qualifiedLeads > 0 ? Number(((wonLeads / qualifiedLeads) * 100).toFixed(1)) : 0;
  const overallConversionRate =
    totalLeads > 0 ? Number(((wonLeads / totalLeads) * 100).toFixed(1)) : 0;

  return {
    totalLeads,
    qualifiedLeads,
    wonLeads,
    qualifiedConversionRate,
    overallConversionRate,
  };
}

export interface StageTransitionInput {
  conversionDate?: string | null;
  dealValue?: number | string | null;
  lostReason?: string | null;
  closureDate?: string | null;
}

export interface StageTransitionResult {
  valid: boolean;
  error?: string;
  normalizedDealValue?: number | null;
}

export function validateStageTransition(
  targetStage: LeadStatus,
  input: StageTransitionInput
): StageTransitionResult {
  if (targetStage === 'Won') {
    if (!input.conversionDate || !input.conversionDate.trim()) {
      return {
        valid: false,
        error: 'Conversion date is required when moving a lead to Won.',
      };
    }
    if (
      input.dealValue !== undefined &&
      input.dealValue !== null &&
      String(input.dealValue).trim() !== ''
    ) {
      const parsed = Number(input.dealValue);
      if (Number.isNaN(parsed) || parsed < 0) {
        return {
          valid: false,
          error: 'Deal value in BDT must be a valid non-negative number.',
        };
      }
      return { valid: true, normalizedDealValue: parsed };
    }
    return { valid: true, normalizedDealValue: null };
  }

  if (targetStage === 'Lost') {
    if (!input.lostReason || !input.lostReason.trim()) {
      return {
        valid: false,
        error: 'A lost reason is required when moving a lead to Lost.',
      };
    }
    if (!input.closureDate || !input.closureDate.trim()) {
      return {
        valid: false,
        error: 'Closure date is required when moving a lead to Lost.',
      };
    }
    return { valid: true };
  }

  return { valid: true };
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.replace(/[^\d]/g, '');
}

/**
 * Generates a WhatsApp click-to-chat URL ONLY when availability is explicitly 'Available'
 * and a valid phone number is present. Never assumes availability when 'Not Checked' or 'Not Available'.
 */
export function buildWhatsAppUrl(
  phone: string | null | undefined,
  availability: WhatsAppAvailability
): string | null {
  if (availability !== 'Available') return null;
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 8) return null;
  // Normalize Bangladeshi 01XXXXXXXXX -> 8801XXXXXXXXX for wa.me
  const intl = digits.startsWith('01') && digits.length === 11 ? `88${digits}` : digits;
  return `https://wa.me/${intl}`;
}

export function sanitizeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  // Reject explicit URI schemes other than http(s) (e.g. file:, javascript:, data:, vbscript:, ftp:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?:\/\/|[^\d])/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface NormalizedImportRecord {
  companyName: string;
  businessCategory: string;
  phoneNumber: string;
  address: string;
  services: string[];
  contactDate: string;
  discussionSummary: string;
  leadStatus: LeadStatus;
  whatsappAvailability: WhatsAppAvailability;
  interactionType: ActivityType;
  lastFollowupDate: string | null;
  nextFollowupDate: string | null;
  contactedBy: string;
  needsReview: boolean;
  reviewReason: string | null;
  rawStatus: string;
}

const KNOWN_STATUS_MAP: Record<string, LeadStatus> = {
  new: 'New',
  contacted: 'Contacted',
  interested: 'Interested',
  'meeting scheduled': 'Meeting Scheduled',
  'proposal sent': 'Proposal Sent',
  negotiation: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
};

const AMBIGUOUS_STATUS_VALUES = new Set([
  'done',
  'pending',
  'wp done',
  'ok',
  'completed',
  'follow up',
  'followup',
]);

/**
 * Normalizes a spreadsheet row according to Section 17 migration mapping rules:
 * - "WP Nai" -> whatsappAvailability = "Not Available" (NEVER Lost/Completed/Inactive)
 * - "WhatsApp" -> interactionType = "WhatsApp"
 * - "Meet" -> interactionType = "Meeting"
 * - "Proposal" -> activityType = "Proposal Sent"
 * - "PDF Sent" -> activityType = "PDF Sent"
 * - Ambiguous values ("Done", "Pending", "WP Done") -> leadStatus = "New", needsReview = true
 */
export function normalizeImportRow(
  rawRow: Record<string, string>,
  columnMap: Record<string, string>,
  fallbackDate: string = getDhakaDateString()
): NormalizedImportRecord {
  const pick = (targetField: string): string => {
    const sourceCol = columnMap[targetField];
    if (!sourceCol) return '';
    return String(rawRow[sourceCol] ?? '').trim();
  };

  const companyName = pick('companyName');
  const businessCategory = pick('businessCategory') || 'General Business';
  const phoneNumber = pick('phoneNumber');
  const address = pick('address');
  const serviceRaw = pick('interestedService');
  const services = serviceRaw
    ? serviceRaw
        .split(/[,;/|]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const contactDate = pick('date') || fallbackDate;
  const discussionSummary = pick('discussionSummary');
  const rawStatus = pick('status');
  const lastFollowupDate = pick('lastFollowup') || null;
  const nextFollowupDate = pick('nextFollowup') || null;
  const contactedBy = pick('contactedBy');

  const combinedText = `${rawStatus} ${discussionSummary}`.toLowerCase();
  const statusLower = rawStatus.toLowerCase().trim();

  let whatsappAvailability: WhatsAppAvailability = 'Not Checked';
  if (
    statusLower.includes('wp nai') ||
    statusLower.includes('whatsapp nai') ||
    statusLower.includes('no whatsapp') ||
    combinedText.includes('wp nai')
  ) {
    whatsappAvailability = 'Not Available';
  } else if (
    statusLower === 'whatsapp' ||
    statusLower.includes('wp done') ||
    combinedText.includes('whatsapp')
  ) {
    whatsappAvailability = 'Available';
  }

  let interactionType: ActivityType = 'Note';
  if (combinedText.includes('proposal')) {
    interactionType = 'Proposal Sent';
  } else if (combinedText.includes('pdf sent') || statusLower.includes('pdf')) {
    interactionType = 'PDF Sent';
  } else if (statusLower === 'meet' || combinedText.includes('meeting')) {
    interactionType = 'Meeting';
  } else if (whatsappAvailability === 'Available' && combinedText.includes('whatsapp')) {
    interactionType = 'WhatsApp';
  } else if (combinedText.includes('call') || whatsappAvailability === 'Not Available') {
    interactionType = 'Phone Call';
  }

  let leadStatus: LeadStatus = 'New';
  let needsReview = false;
  let reviewReason: string | null = null;

  if (KNOWN_STATUS_MAP[statusLower]) {
    leadStatus = KNOWN_STATUS_MAP[statusLower];
  } else if (statusLower === 'wp nai' || statusLower === 'no whatsapp') {
    leadStatus = 'Contacted';
    needsReview = true;
    reviewReason =
      'Mapped "WP Nai" to WhatsApp Availability = Not Available; please confirm pipeline stage.';
  } else if (statusLower === 'whatsapp' || statusLower === 'meet') {
    leadStatus = statusLower === 'meet' ? 'Meeting Scheduled' : 'Contacted';
    needsReview = true;
    reviewReason = `Mapped "${rawStatus}" to Interaction Type (${interactionType}); confirm pipeline stage.`;
  } else if (statusLower === 'proposal' || statusLower === 'pdf sent') {
    leadStatus = statusLower === 'proposal' ? 'Proposal Sent' : 'Contacted';
  } else if (AMBIGUOUS_STATUS_VALUES.has(statusLower) || statusLower.length > 0) {
    leadStatus = 'New';
    needsReview = true;
    reviewReason = `Ambiguous historical status "${rawStatus}" preserved for manual review (not marked Won/Lost).`;
  }

  return {
    companyName,
    businessCategory,
    phoneNumber,
    address,
    services,
    contactDate,
    discussionSummary,
    leadStatus,
    whatsappAvailability,
    interactionType,
    lastFollowupDate,
    nextFollowupDate,
    contactedBy,
    needsReview,
    reviewReason,
    rawStatus,
  };
}

export function detectDuplicateLead(
  candidate: { companyName: string; phoneNumber: string; services: string[] },
  existingLeads: Array<Pick<Lead, 'id' | 'companyName' | 'phoneNumber' | 'services'>>
): string | null {
  const candidateDigits = normalizePhoneDigits(candidate.phoneNumber);
  const candidateCompany = candidate.companyName.trim().toLowerCase();

  for (const existing of existingLeads) {
    const existingDigits = normalizePhoneDigits(existing.phoneNumber);
    const existingCompany = (existing.companyName || '').trim().toLowerCase();

    if (
      candidateDigits.length >= 8 &&
      existingDigits.length >= 8 &&
      candidateDigits.slice(-10) === existingDigits.slice(-10)
    ) {
      const overlappingService = candidate.services.find((s) =>
        existing.services.some((es) => es.toLowerCase() === s.toLowerCase())
      );
      if (overlappingService) {
        return `Matching phone number and service "${overlappingService}" found on ${existing.companyName || 'existing lead'}.`;
      }
      return `Phone number matches existing lead for ${existing.companyName || 'a company'}.`;
    }

    if (candidateCompany && existingCompany === candidateCompany) {
      const overlappingService = candidate.services.find((s) =>
        existing.services.some((es) => es.toLowerCase() === s.toLowerCase())
      );
      if (overlappingService) {
        return `Company "${existing.companyName}" already has an opportunity for "${overlappingService}".`;
      }
    }
  }
  return null;
}
