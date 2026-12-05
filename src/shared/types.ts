export type UserRole = 'ADMIN' | 'MANAGER' | 'EMPLOYEE';

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Interested'
  | 'Meeting Scheduled'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost';

export type WhatsAppAvailability = 'Available' | 'Not Available' | 'Not Checked';

export type LeadPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export type ActivityType =
  | 'WhatsApp'
  | 'Phone Call'
  | 'Meeting'
  | 'Email'
  | 'Proposal Sent'
  | 'PDF Sent'
  | 'Note'
  | 'Other';

export type FollowupStatus = 'Scheduled' | 'Completed' | 'Rescheduled' | 'Cancelled';

export interface Tenant {
  id: string;
  name: string;
  tagline: string;
  founderName: string;
  email: string;
  phonePrimary: string;
  phoneSecondary: string;
  website: string;
  address: string;
  currency: string;
  currencySymbol: string;
  timezone: string;
  dateFormat: string;
  logoPath: string;
  isDemoMode: boolean;
}

export interface User {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  designation: string;
  isActive: boolean;
  isDemo: boolean;
  avatarColor: string;
  createdAt: string;
}

export interface Company {
  id: string;
  tenantId: string;
  name: string;
  businessCategory: string;
  generalPhone: string;
  generalEmail: string;
  website: string;
  address: string;
  notes: string;
  isDemo: boolean;
  createdAt: string;
  leadCount?: number;
  wonCount?: number;
}

export interface Lead {
  id: string;
  tenantId: string;
  companyId: string;
  companyName?: string;
  businessCategory?: string;
  companyAddress?: string;
  companyWebsite?: string;
  title: string;
  contactPerson: string;
  phoneNumber: string;
  whatsappNumber: string;
  whatsappAvailability: WhatsAppAvailability;
  email: string;
  services: string[];
  leadSource: string;
  priority: LeadPriority;
  status: LeadStatus;
  assignedTo: string | null;
  assignedEmployeeName?: string;
  createdBy: string;
  contactDate: string;
  lastFollowupAt: string | null;
  nextFollowupDate: string | null;
  nextFollowupTime: string | null;
  dealValue: number | null;
  conversionDate: string | null;
  lostReason: string | null;
  closureDate: string | null;
  needsReview: boolean;
  reviewNote: string | null;
  notes: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  tenantId: string;
  leadId: string;
  companyId: string;
  companyName?: string;
  leadTitle?: string;
  employeeId: string;
  employeeName?: string;
  activityType: ActivityType;
  occurredAt: string;
  summary: string;
  outcome: string;
  attachmentName: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface Followup {
  id: string;
  tenantId: string;
  leadId: string;
  companyId: string;
  companyName?: string;
  leadTitle?: string;
  contactPerson?: string;
  phoneNumber?: string;
  whatsappNumber?: string;
  whatsappAvailability?: WhatsAppAvailability;
  services?: string[];
  assignedTo: string;
  assignedEmployeeName?: string;
  scheduledDate: string;
  scheduledTime: string;
  method: ActivityType;
  purpose: string;
  reminderMinutes: number;
  status: FollowupStatus;
  outcomeNotes: string | null;
  completedAt: string | null;
  isOverdue?: boolean;
  isDemo: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  tenantId: string;
  userId: string;
  type:
    | 'New Lead Assigned'
    | 'Follow-up Due'
    | 'Overdue Follow-up'
    | 'Lead Reassigned'
    | 'Status Changed'
    | 'Meeting Scheduled'
    | 'Task Assigned';
  title: string;
  message: string;
  leadId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface MasterOption {
  id: string;
  tenantId: string;
  name: string;
  description?: string;
  isActive: boolean;
}

export interface ImportArchiveRecord {
  id: string;
  tenantId: string;
  batchId: string;
  fileName: string;
  rowIndex: number;
  rawDataJson: string;
  normalizedStatus: string;
  whatsappAvailability: WhatsAppAvailability;
  needsReview: boolean;
  reviewReason: string | null;
  duplicateWarning: string | null;
  importedLeadId: string | null;
  createdAt: string;
}

export const PIPELINE_STAGES: LeadStatus[] = [
  'New',
  'Contacted',
  'Interested',
  'Meeting Scheduled',
  'Proposal Sent',
  'Negotiation',
  'Won',
  'Lost',
];

export const LOST_REASONS = [
  'Price',
  'No Response',
  'Competitor',
  'No Requirement',
  'Not Interested',
  'Other',
] as const;

export const ACTIVITY_TYPES: ActivityType[] = [
  'WhatsApp',
  'Phone Call',
  'Meeting',
  'Email',
  'Proposal Sent',
  'PDF Sent',
  'Note',
  'Other',
];

export const WHATSAPP_OPTIONS: WhatsAppAvailability[] = [
  'Available',
  'Not Available',
  'Not Checked',
];

export const PRIORITY_OPTIONS: LeadPriority[] = ['Low', 'Medium', 'High', 'Urgent'];
