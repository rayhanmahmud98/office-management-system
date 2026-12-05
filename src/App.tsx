import { useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout, type NavKey } from './components/Layout';
import { LeadFormModal } from './components/LeadFormModal';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { CompaniesPage } from './pages/CompaniesPage';
import { CompanyProfilePage } from './pages/CompanyProfilePage';
import { LeadsPage } from './pages/LeadsPage';
import { LeadProfilePage } from './pages/LeadProfilePage';
import { PipelinePage } from './pages/PipelinePage';
import { FollowupsPage } from './pages/FollowupsPage';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { TeamPage } from './pages/TeamPage';
import { EmployeeProfilePage } from './pages/EmployeeProfilePage';
import { ReportsPage } from './pages/ReportsPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { UserProfilePage } from './pages/UserProfilePage';
import { ProoflyTasksPage } from './pages/ProoflyTasksPage';
import { ProoflyReviewsPage } from './pages/ProoflyReviewsPage';
import { ProoflyAttendancePage } from './pages/ProoflyAttendancePage';
import { ProoflyReportsPage } from './pages/ProoflyReportsPage';
import { ProoflySettingsPage } from './pages/ProoflySettingsPage';
import type { Lead } from './shared/types';

function AuthenticatedWorkspace() {
  const { user, loading, refreshSession } = useAuth();
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [paramId, setParamId] = useState<string>('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [leadsStatusFilter, setLeadsStatusFilter] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [defaultCompanyId, setDefaultCompanyId] = useState<string | undefined>(undefined);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading LeadFlow CRM...</div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const navigate = (nav: NavKey, nextParamId?: string) => {
    setActiveNav(nav);
    if (nextParamId !== undefined) setParamId(nextParamId);
  };

  const openAddLead = (companyId?: string) => {
    setEditingLead(null);
    setDefaultCompanyId(companyId);
    setLeadModalOpen(true);
  };

  const openEditLead = (lead: Lead) => {
    setEditingLead(lead);
    setDefaultCompanyId(undefined);
    setLeadModalOpen(true);
  };

  const handleLeadSaved = () => {
    setRefreshKey((k) => k + 1);
    refreshSession();
  };

  return (
    <Layout
      activeNav={activeNav}
      onNavigate={navigate}
      onOpenAddLead={() => openAddLead()}
      globalSearch={globalSearch}
      onGlobalSearchChange={setGlobalSearch}
    >
      <div key={`${activeNav}-${paramId}-${refreshKey}`}>
        {activeNav === 'dashboard' && (
          <DashboardPage
            onNavigate={navigate}
            onFilterLeadsStatus={(st) => setLeadsStatusFilter(st)}
          />
        )}
        {activeNav === 'companies' && <CompaniesPage onNavigate={navigate} />}
        {activeNav === 'company-profile' && (
          <CompanyProfilePage
            companyId={paramId}
            onNavigate={navigate}
            onAddLeadForCompany={(cid) => openAddLead(cid)}
          />
        )}
        {activeNav === 'leads' && (
          <LeadsPage
            globalSearch={globalSearch}
            initialStatusFilter={leadsStatusFilter}
            onNavigate={navigate}
            onOpenAddLead={() => openAddLead()}
            onEditLead={openEditLead}
          />
        )}
        {activeNav === 'lead-profile' && (
          <LeadProfilePage leadId={paramId} onNavigate={navigate} onEditLead={openEditLead} />
        )}
        {activeNav === 'pipeline' && <PipelinePage onNavigate={navigate} />}
        {activeNav === 'followups' && <FollowupsPage onNavigate={navigate} />}
        {activeNav === 'activities' && <ActivitiesPage onNavigate={navigate} />}
        {activeNav === 'team' && <TeamPage onNavigate={navigate} />}
        {activeNav === 'employee-profile' && (
          <EmployeeProfilePage employeeId={paramId} onNavigate={navigate} />
        )}
        {activeNav === 'reports' && <ReportsPage />}
        {activeNav === 'import-export' && <ImportExportPage />}
        {activeNav === 'notifications' && <NotificationsPage onNavigate={navigate} />}
        {activeNav === 'settings' && <SettingsPage />}
        {activeNav === 'profile' && <UserProfilePage />}
        {activeNav === 'proofly-tasks' && (
          <ProoflyTasksPage onNavigate={navigate} initialTaskId={paramId || undefined} />
        )}
        {activeNav === 'proofly-reviews' &&
          (user.role === 'ADMIN' || user.role === 'MANAGER' ? (
            <ProoflyReviewsPage />
          ) : (
            <ProoflyTasksPage onNavigate={navigate} />
          ))}
        {activeNav === 'proofly-attendance' && <ProoflyAttendancePage />}
        {activeNav === 'proofly-reports' && <ProoflyReportsPage />}
        {activeNav === 'proofly-settings' && <ProoflySettingsPage />}
      </div>

      <LeadFormModal
        isOpen={leadModalOpen}
        editingLead={editingLead}
        defaultCompanyId={defaultCompanyId}
        onClose={() => setLeadModalOpen(false)}
        onSaved={handleLeadSaved}
      />
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedWorkspace />
    </AuthProvider>
  );
}
