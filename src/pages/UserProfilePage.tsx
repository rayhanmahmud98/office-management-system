import React, { useState } from 'react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';

export function UserProfilePage() {
  const { user, refreshSession } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [designation, setDesignation] = useState(user?.designation || '');
  const [phone, setPhone] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      await apiFetch('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          designation: designation.trim(),
          phone: phone.trim(),
          currentPassword: currentPassword || undefined,
          newPassword: newPassword || undefined,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback('Profile updated successfully.');
      await refreshSession();
    } catch (err: any) {
      setError(err.message || 'Failed to update profile.');
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#111827]">My Profile</h1>
        <p className="text-sm text-slate-600">
          Update your display details or rotate your LeadFlow CRM password.
        </p>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-100">
          <div>
            <span className="text-slate-500 block">Email</span>
            <strong className="text-[#111827]">{user?.email}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">Role</span>
            <strong className="text-[#079FE0]">{user?.role}</strong>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="prof-name">
            Full Name
          </label>
          <input
            id="prof-name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="prof-desig">
            Designation
          </label>
          <input
            id="prof-desig"
            value={designation}
            onChange={(e) => setDesignation(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="prof-phone">
            Phone Number
          </label>
          <input
            id="prof-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+880 1XXX-XXXXXX"
            className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-3">
          <p className="text-xs font-semibold text-[#111827]">Change Password (optional)</p>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
          <input
            type="password"
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full px-3 py-2 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-[#079FE0] text-white text-sm font-semibold cursor-pointer"
          >
            Save Profile
          </button>
        </div>
      </form>
    </div>
  );
}
