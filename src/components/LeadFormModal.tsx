import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import {
  detectDuplicateLead,
  getDhakaDateString,
  validateStageTransition,
} from '../shared/crmRules';
import {
  ACTIVITY_TYPES,
  LOST_REASONS,
  PIPELINE_STAGES,
  PRIORITY_OPTIONS,
  WHATSAPP_OPTIONS,
  type ActivityType,
  type Company,
  type Lead,
  type LeadPriority,
  type LeadStatus,
  type WhatsAppAvailability,
} from '../shared/types';

interface LeadFormModalProps {
  isOpen: boolean;
  editingLead?: Lead | null;
  defaultCompanyId?: string;
  onClose: () => void;
  onSaved: (createdOrUpdatedId?: string) => void;
}

export function LeadFormModal({
  isOpen,
  editingLead,
  defaultCompanyId,
  onClose,
  onSaved,
}: LeadFormModalProps) {
  const { user } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [existingLeads, setExistingLeads] = useState<Lead[]>([]);
  const [team, setTeam] = useState<Array<{ id: string; name: string; role: string; isActive: boolean }>>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [servicesList, setServicesList] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);

  const [companyMode, setCompanyMode] = useState<'existing' | 'new'>('existing');
  const [companyId, setCompanyId] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [businessCategory, setBusinessCategory] = useState('Education & Training');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');

  const [title, setTitle] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappAvailability, setWhatsappAvailability] =
    useState<WhatsAppAvailability>('Not Checked');
  const [email, setEmail] = useState('');

  const [selectedServices, setSelectedServices] = useState<string[]>(['Website Development']);
  const [leadSource, setLeadSource] = useState('Facebook Ad');
  const [priority, setPriority] = useState<LeadPriority>('Medium');
  const [status, setStatus] = useState<LeadStatus>('New');
  const [assignedTo, setAssignedTo] = useState('');
  const [contactDate, setContactDate] = useState(getDhakaDateString());
  const [dealValue, setDealValue] = useState('');
  const [conversionDate, setConversionDate] = useState(getDhakaDateString());
  const [lostReason, setLostReason] = useState<string>('Price');
  const [closureDate, setClosureDate] = useState(getDhakaDateString());
  const [notes, setNotes] = useState('');

  // Initial discussion fields (create mode)
  const [interactionType, setInteractionType] = useState<ActivityType>('Phone Call');
  const [discussionNotes, setDiscussionNotes] = useState('');
  const [nextFollowupDate, setNextFollowupDate] = useState('');
  const [nextFollowupTime, setNextFollowupTime] = useState('11:00');

  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const resetForm = (preserveCompanies?: Company[]) => {
    setCompanyMode(defaultCompanyId ? 'existing' : 'existing');
    setCompanyId(defaultCompanyId || preserveCompanies?.[0]?.id || '');
    setCompanyName('');
    setBusinessCategory('Education & Training');
    setWebsite('');
    setAddress('');
    setTitle('');
    setContactPerson('');
    setPhoneNumber('');
    setWhatsappNumber('');
    setWhatsappAvailability('Not Checked');
    setEmail('');
    setSelectedServices(['Website Development']);
    setLeadSource('Facebook Ad');
    setPriority('Medium');
    setStatus('New');
    setAssignedTo(user?.id || '');
    setContactDate(getDhakaDateString());
    setDealValue('');
    setConversionDate(getDhakaDateString());
    setLostReason('Price');
    setClosureDate(getDhakaDateString());
    setNotes('');
    setInteractionType('Phone Call');
    setDiscussionNotes('');
    setNextFollowupDate('');
    setNextFollowupTime('11:00');
    setError('');
  };

  useEffect(() => {
    if (!isOpen) return;
    setSuccessMsg('');
    setError('');

    Promise.all([
      apiFetch<{ companies: Company[] }>('/companies'),
      apiFetch<{ leads: Lead[] }>('/leads'),
      apiFetch<{ team: Array<{ id: string; name: string; role: string; isActive: boolean }> }>('/team'),
      apiFetch<{
        categories: Array<{ name: string }>;
        services: Array<{ name: string }>;
        sources: Array<{ name: string }>;
      }>('/settings'),
    ])
      .then(([compRes, leadsRes, teamRes, setRes]) => {
        setCompanies(compRes.companies);
        setExistingLeads(leadsRes.leads);
        setTeam(teamRes.team.filter((t) => t.isActive));
        setCategories(setRes.categories.map((c) => c.name));
        setServicesList(setRes.services.map((s) => s.name));
        setSources(setRes.sources.map((s) => s.name));

        if (editingLead) {
          setCompanyMode('existing');
          setCompanyId(editingLead.companyId);
          setCompanyName(editingLead.companyName || '');
          setTitle(editingLead.title);
          setContactPerson(editingLead.contactPerson);
          setPhoneNumber(editingLead.phoneNumber);
          setWhatsappNumber(editingLead.whatsappNumber || '');
          setWhatsappAvailability(editingLead.whatsappAvailability);
          setEmail(editingLead.email || '');
          setSelectedServices(
            editingLead.services.length > 0 ? editingLead.services : ['Website Development']
          );
          setLeadSource(editingLead.leadSource || 'Direct');
          setPriority(editingLead.priority);
          setStatus(editingLead.status);
          setAssignedTo(editingLead.assignedTo || user?.id || '');
          setContactDate(editingLead.contactDate || getDhakaDateString());
          setDealValue(editingLead.dealValue !== null ? String(editingLead.dealValue) : '');
          setConversionDate(editingLead.conversionDate || getDhakaDateString());
          setLostReason(editingLead.lostReason || 'Price');
          setClosureDate(editingLead.closureDate || getDhakaDateString());
          setNotes(editingLead.notes || '');
          setNextFollowupDate(editingLead.nextFollowupDate || '');
          setNextFollowupTime(editingLead.nextFollowupTime || '11:00');
        } else {
          resetForm(compRes.companies);
        }
      })
      .catch((err) => setError(err.message || 'Failed to load form options.'));
  }, [isOpen, editingLead, defaultCompanyId, user?.id]);

  if (!isOpen) return null;

  const selectedCompanyName =
    companyMode === 'existing'
      ? companies.find((c) => c.id === companyId)?.name || ''
      : companyName;

  const duplicateWarning = !editingLead
    ? detectDuplicateLead(
        {
          companyName: selectedCompanyName,
          phoneNumber,
          services: selectedServices,
        },
        existingLeads
      )
    : null;

  const toggleService = (svc: string) => {
    setSelectedServices((prev) =>
      prev.includes(svc) ? prev.filter((item) => item !== svc) : [...prev, svc]
    );
  };

  const handleSave = async (addAnother: boolean) => {
    setError('');
    setSuccessMsg('');

    if (!contactPerson.trim() || !phoneNumber.trim()) {
      setError('Contact person and phone number are required.');
      return;
    }
    if (selectedServices.length === 0) {
      setError('Please select at least one interested service.');
      return;
    }
    if (companyMode === 'existing' && !companyId) {
      setError('Please select an existing company or switch to Create New Company.');
      return;
    }
    if (companyMode === 'new' && !companyName.trim()) {
      setError('Please enter the new company name.');
      return;
    }

    const stageCheck = validateStageTransition(status, {
      conversionDate,
      dealValue,
      lostReason,
      closureDate,
    });
    if (!stageCheck.valid) {
      setError(stageCheck.error || 'Invalid stage transition fields.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        companyId: companyMode === 'existing' ? companyId : '',
        companyName: companyMode === 'new' ? companyName.trim() : undefined,
        businessCategory: companyMode === 'new' ? businessCategory : undefined,
        website: companyMode === 'new' ? website : undefined,
        address: companyMode === 'new' ? address : undefined,
        title: title.trim() || undefined,
        contactPerson: contactPerson.trim(),
        phoneNumber: phoneNumber.trim(),
        whatsappNumber: whatsappNumber.trim(),
        whatsappAvailability,
        email: email.trim(),
        services: selectedServices,
        leadSource,
        priority,
        status,
        assignedTo: assignedTo || user?.id,
        contactDate,
        dealValue: dealValue.trim() !== '' ? Number(dealValue) : null,
        conversionDate: status === 'Won' ? conversionDate : null,
        lostReason: status === 'Lost' ? lostReason : null,
        closureDate: status === 'Lost' ? closureDate : null,
        notes: notes.trim(),
        nextFollowupDate: nextFollowupDate || null,
        nextFollowupTime: nextFollowupDate ? nextFollowupTime : null,
      };

      if (editingLead) {
        await apiFetch(`/leads/${editingLead.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onSaved(editingLead.id);
        onClose();
      } else {
        payload.interactionType = interactionType;
        payload.discussionNotes = discussionNotes.trim();
        const created = await apiFetch<{ id: string }>('/leads', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onSaved(created.id);
        if (addAnother) {
          setSuccessMsg('Lead saved successfully. Ready to add the next lead.');
          resetForm(companies);
        } else {
          onClose();
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to save lead.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lead-form-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 id="lead-form-title" className="text-lg font-display font-bold text-[#111827]">
              {editingLead ? 'Edit Lead Opportunity' : 'Add New Lead'}
            </h2>
            <p className="text-xs text-slate-500">
              One company can have multiple independent service opportunities.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
              {successMsg}
            </div>
          )}
          {duplicateWarning && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>
                <strong>Duplicate Warning:</strong> {duplicateWarning}
              </span>
            </div>
          )}

          {/* 1. Company Information */}
          {!editingLead && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-semibold text-[#111827]">
                  1. Company Information
                </h3>
                <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setCompanyMode('existing')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      companyMode === 'existing' ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Select Existing Company
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompanyMode('new')}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      companyMode === 'new' ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Create New Company
                  </button>
                </div>
              </div>

              {companyMode === 'existing' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-company-select">
                    Existing Company
                  </label>
                  <select
                    id="lead-company-select"
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                  >
                    <option value="">Select a company...</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.businessCategory})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-company-name">
                      Company Name *
                    </label>
                    <input
                      id="new-company-name"
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="e.g., ABC Education"
                      className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-company-cat">
                      Business Category
                    </label>
                    <select
                      id="new-company-cat"
                      value={businessCategory}
                      onChange={(e) => setBusinessCategory(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-company-web">
                      Website
                    </label>
                    <input
                      id="new-company-web"
                      type="text"
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                      placeholder="https://example.com"
                      className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="new-company-addr">
                      Address
                    </label>
                    <input
                      id="new-company-addr"
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="G.E.C. Circle, Chattogram"
                      className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 2. Contact Information */}
          <section className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="text-sm font-display font-semibold text-[#111827]">
              2. Contact Information
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-contact-person">
                  Contact Person *
                </label>
                <input
                  id="lead-contact-person"
                  type="text"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Full name"
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-phone">
                  Phone Number *
                </label>
                <input
                  id="lead-phone"
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+880 18XX-XXXXXX"
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-wa-avail">
                  WhatsApp Availability (Independent Field)
                </label>
                <select
                  id="lead-wa-avail"
                  value={whatsappAvailability}
                  onChange={(e) => setWhatsappAvailability(e.target.value as WhatsAppAvailability)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                >
                  {WHATSAPP_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-wa-number">
                  WhatsApp Number
                </label>
                <input
                  id="lead-wa-number"
                  type="text"
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                  disabled={whatsappAvailability === 'Not Available'}
                  placeholder={
                    whatsappAvailability === 'Not Available'
                      ? 'WP Nai — Not Available'
                      : '+880 18XX-XXXXXX'
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none disabled:opacity-60"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-email">
                  Email
                </label>
                <input
                  id="lead-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="contact@company.com"
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* 3. Sales Information */}
          <section className="space-y-3 pt-4 border-t border-slate-200">
            <h3 className="text-sm font-display font-semibold text-[#111827]">
              3. Sales Information
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-title">
                Opportunity Title (optional — auto-generated from company &amp; primary service)
              </label>
              <input
                id="lead-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., ABC Education — Institutional Website Revamp"
                className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Interested Services (select one or more) *
              </span>
              <div className="flex flex-wrap gap-2">
                {servicesList.map((svc) => {
                  const checked = selectedServices.includes(svc);
                  return (
                    <button
                      key={svc}
                      type="button"
                      onClick={() => toggleService(svc)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        checked
                          ? 'bg-[#079FE0] text-white border-[#079FE0]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {svc}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-source">
                  Lead Source
                </label>
                <select
                  id="lead-source"
                  value={leadSource}
                  onChange={(e) => setLeadSource(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  {sources.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-priority">
                  Priority
                </label>
                <select
                  id="lead-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as LeadPriority)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  {PRIORITY_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-status">
                  Lead Status
                </label>
                <select
                  id="lead-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as LeadStatus)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                >
                  {PIPELINE_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-assigned">
                  Assigned Employee
                </label>
                <select
                  id="lead-assigned"
                  value={assignedTo}
                  disabled={user?.role === 'EMPLOYEE'}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm disabled:opacity-60"
                >
                  {team.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-contact-date">
                  Original Contact Date
                </label>
                <input
                  id="lead-contact-date"
                  type="date"
                  value={contactDate}
                  onChange={(e) => setContactDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-deal-val">
                  Deal Value (BDT ৳)
                </label>
                <input
                  id="lead-deal-val"
                  type="number"
                  min="0"
                  step="100"
                  value={dealValue}
                  onChange={(e) => setDealValue(e.target.value)}
                  placeholder="Leave blank if not quoted"
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                />
              </div>
            </div>

            {status === 'Won' && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-emerald-900 mb-1" htmlFor="lead-conv-date">
                    Conversion Date *
                  </label>
                  <input
                    id="lead-conv-date"
                    type="date"
                    value={conversionDate}
                    onChange={(e) => setConversionDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-emerald-200 text-sm"
                  />
                </div>
              </div>
            )}

            {status === 'Lost' && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-rose-900 mb-1" htmlFor="lead-lost-reason">
                    Lost Reason *
                  </label>
                  <select
                    id="lead-lost-reason"
                    value={lostReason}
                    onChange={(e) => setLostReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-rose-200 text-sm"
                  >
                    {LOST_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-rose-900 mb-1" htmlFor="lead-closure-date">
                    Closure Date *
                  </label>
                  <input
                    id="lead-closure-date"
                    type="date"
                    value={closureDate}
                    onChange={(e) => setClosureDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-rose-200 text-sm"
                  />
                </div>
              </div>
            )}
          </section>

          {/* 4. Initial Discussion (only on Create) */}
          {!editingLead && (
            <section className="space-y-3 pt-4 border-t border-slate-200">
              <h3 className="text-sm font-display font-semibold text-[#111827]">
                4. Initial Discussion &amp; Next Follow-up
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-int-type">
                    Interaction Type
                  </label>
                  <select
                    id="lead-int-type"
                    value={interactionType}
                    onChange={(e) => setInteractionType(e.target.value as ActivityType)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  >
                    {ACTIVITY_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-next-date">
                    Next Follow-up Date
                  </label>
                  <input
                    id="lead-next-date"
                    type="date"
                    value={nextFollowupDate}
                    onChange={(e) => setNextFollowupDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-next-time">
                    Next Follow-up Time
                  </label>
                  <input
                    id="lead-next-time"
                    type="time"
                    value={nextFollowupTime}
                    onChange={(e) => setNextFollowupTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="lead-disc-notes">
                  Discussion Notes
                </label>
                <textarea
                  id="lead-disc-notes"
                  rows={2}
                  value={discussionNotes}
                  onChange={(e) => setDiscussionNotes(e.target.value)}
                  placeholder="Summary of initial conversation..."
                  className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:bg-white focus:border-[#079FE0] focus:outline-none"
                />
              </div>
            </section>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2.5 bg-slate-50 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          {!editingLead && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSave(true)}
              className="px-4 py-2 rounded-lg border border-[#079FE0] text-[#079FE0] bg-white hover:bg-sky-50 text-sm font-medium cursor-pointer disabled:opacity-60"
            >
              Save &amp; Add Another
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleSave(false)}
            className="px-5 py-2 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {submitting ? 'Saving...' : editingLead ? 'Save Changes' : 'Save Lead'}
          </button>
        </div>
      </div>
    </div>
  );
}
