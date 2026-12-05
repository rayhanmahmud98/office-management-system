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
    | 'Task Assigned'
    | 'Task Reassigned'
    | 'Proof Submitted'
    | 'Proof Approved'
    | 'Proof Rejected'
    | 'Attendance Corrected'
    | 'Office Schedule Updated';
  title: string;
  message: string;
  leadId: string | null;
  taskId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export type TaskStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export type ProofSubmissionType = 'PROOF_URL' | 'COMPLETION_REQUEST';
export type ProofSubmissionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'LEAVE';

export interface ProofSubmission {
  id: string;
  tenantId: string;
  taskId: string;
  attemptNumber: number;
  previousSubmissionId: string | null;
  submissionType: ProofSubmissionType;
  submittedBy: string;
  submittedByName?: string;
  proofUrl: string | null;
  submissionNote: string;
  status: ProofSubmissionStatus;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedByName?: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  reviewNote: string | null;
  taskTitle?: string;
  taskRequiresProof?: boolean;
}

export interface TaskAssignment {
  id: string;
  tenantId: string;
  taskId: string;
  assignedTo: string;
  assignedToName?: string;
  assignedBy: string;
  assignedByName?: string;
  assignedAt: string;
  unassignedAt: string | null;
  reassignmentReason: string | null;
}

export interface TaskItem {
  id: string;
  tenantId: string;
  leadId: string | null;
  leadTitle?: string | null;
  companyName?: string | null;
  assignedTo: string;
  assignedEmployeeName?: string;
  createdBy: string | null;
  createdByName?: string | null;
  title: string;
  description: string;
  priority: LeadPriority;
  dueDate: string | null;
  status: TaskStatus;
  requiresProof: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  latestSubmission?: ProofSubmission | null;
  isOverdue?: boolean;
}

export interface OfficeScheduleDay {
  dayOfWeek: number; // 0=Sunday .. 5=Friday .. 6=Saturday
  isWorkingDay: boolean;
  startTime: string | null; // HH:MM
  endTime: string | null; // HH:MM
  lateGraceMinutes: number;
  halfDayCutoffTime: string | null; // HH:MM
  minHalfDayMinutes: number | null;
}

export interface OfficeSchedule {
  id: string;
  tenantId: string;
  versionNumber: number;
  effectiveFromDate: string;
  changeReason: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  days: OfficeScheduleDay[];
}

export interface AttendanceCorrection {
  id: string;
  tenantId: string;
  attendanceId: string;
  previousStatus: AttendanceStatus | null;
  newStatus: AttendanceStatus;
  previousNote: string | null;
  newNote: string;
  correctedBy: string;
  correctedByName?: string;
  reason: string;
  correctedAt: string;
}

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  userId: string;
  userName?: string;
  attendanceDate: string;
  status: AttendanceStatus;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  scheduleId: string | null;
  scheduleSnapshot: Record<string, unknown>;
  source: 'SELF' | 'ADMIN_ENTRY' | 'ADMIN_CORRECTION';
  note: string;
  createdAt: string;
  updatedAt: string;
  corrections?: AttendanceCorrection[];
}

export interface ProoflyPerformanceUserMetrics {
  userId: string;
  userName: string;
  role: UserRole;
  designation: string;
  isActive: boolean;
  tasksAssigned: number;
  tasksCompleted: number;
  tasksOverdue: number;
  proofsSubmitted: number;
  proofsApproved: number;
  proofsRejected: number;
  attendanceDays: number;
  scheduledWorkingDays: number;
  approvedLeaveDays: number;
  eligibleWorkingDays: number;
  attendancePercentage: number;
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
