import type {
  AttendanceStatus,
  LeadPriority,
  LeadStatus,
  ProofSubmissionStatus,
  TaskStatus,
  WhatsAppAvailability,
} from '../shared/types';

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const styles: Record<LeadStatus, string> = {
    New: 'bg-sky-50 text-sky-700 border-sky-200',
    Contacted: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    Interested: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    'Meeting Scheduled': 'bg-amber-50 text-amber-800 border-amber-200',
    'Proposal Sent': 'bg-violet-50 text-violet-700 border-violet-200',
    Negotiation: 'bg-orange-50 text-orange-800 border-orange-200',
    Won: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    Lost: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${
        styles[status] || 'bg-slate-50 text-slate-700 border-slate-200'
      }`}
    >
      {status}
    </span>
  );
}

export function WhatsAppBadge({ availability }: { availability: WhatsAppAvailability }) {
  if (availability === 'Available') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border bg-emerald-50 text-emerald-700 border-emerald-200 whitespace-nowrap">
        Available
      </span>
    );
  }
  if (availability === 'Not Available') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border bg-rose-50 text-rose-700 border-rose-200 whitespace-nowrap">
        Not Available
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border bg-slate-100 text-slate-600 border-slate-200 whitespace-nowrap">
      Not Checked
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: LeadPriority }) {
  const styles: Record<LeadPriority, string> = {
    Low: 'bg-slate-100 text-slate-600 border-slate-200',
    Medium: 'bg-sky-50 text-sky-700 border-sky-200',
    High: 'bg-amber-50 text-amber-800 border-amber-200',
    Urgent: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${styles[priority]}`}
    >
      {priority}
    </span>
  );
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const styles: Record<TaskStatus, string> = {
    PENDING: 'bg-slate-100 text-slate-700 border-slate-200',
    IN_PROGRESS: 'bg-sky-50 text-sky-700 border-sky-200',
    SUBMITTED: 'bg-amber-50 text-amber-800 border-amber-200',
    COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
    CANCELLED: 'bg-slate-100 text-slate-500 border-slate-200',
  };
  const labels: Record<TaskStatus, string> = {
    PENDING: 'Pending',
    IN_PROGRESS: 'In Progress',
    SUBMITTED: 'Pending Review',
    COMPLETED: 'Completed',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${
        styles[status] || 'bg-slate-100 text-slate-700 border-slate-200'
      }`}
    >
      {labels[status] || status}
    </span>
  );
}

export function ProofStatusBadge({ status }: { status: ProofSubmissionStatus }) {
  const styles: Record<ProofSubmissionStatus, string> = {
    PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
    APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  const labels: Record<ProofSubmissionStatus, string> = {
    PENDING: 'Pending Review',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}

export function AttendanceStatusBadge({ status }: { status: AttendanceStatus }) {
  const styles: Record<AttendanceStatus, string> = {
    PRESENT: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    LATE: 'bg-amber-50 text-amber-800 border-amber-200',
    HALF_DAY: 'bg-orange-50 text-orange-800 border-orange-200',
    ABSENT: 'bg-rose-50 text-rose-700 border-rose-200',
    LEAVE: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  };
  const labels: Record<AttendanceStatus, string> = {
    PRESENT: 'Present',
    LATE: 'Late',
    HALF_DAY: 'Half Day',
    ABSENT: 'Absent',
    LEAVE: 'Leave',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}
