import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AuthProvider, useAuth } from './auth.tsx';
import { ToastProvider, Forbidden, Skeleton, EmptyState } from './components/ui.tsx';
import { Layout } from './components/Layout.tsx';
import { LoginPage } from './pages/Login.tsx';
import { HomePage } from './pages/Home.tsx';
import { LeadsPage } from './pages/Leads.tsx';
import { StudentsPage } from './pages/Students.tsx';
import { StudentProfilePage } from './pages/StudentProfile.tsx';
import { GroupsPage } from './pages/Groups.tsx';
import { GroupDetailPage } from './pages/GroupDetail.tsx';
import { SchedulePage } from './pages/Schedule.tsx';
import { FinancePage } from './pages/Finance.tsx';
import { AnalyticsPage } from './pages/Analytics.tsx';
import { AssistantPage } from './pages/Assistant.tsx';
import { KnowledgePage } from './pages/Knowledge.tsx';
import { ConsultantPage } from './pages/Consultant.tsx';
import { UsersPage } from './pages/Users.tsx';
import { SettingsPage } from './pages/Settings.tsx';

function Protected({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Skeleton rows={6} />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}
function Guard({ perm, staff, children }: { perm?: string; staff?: boolean; children: ReactNode }) {
  const { can, user } = useAuth();
  if (perm && !can(perm)) return <Forbidden />;
  if (staff && user?.role === 'student') return <Forbidden />;
  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/consult" element={<ConsultantPage />} />
            <Route element={<Protected><Layout /></Protected>}>
              <Route index element={<HomePage />} />
              <Route path="leads" element={<Guard perm="leads.read"><LeadsPage /></Guard>} />
              <Route path="students" element={<Guard staff><StudentsPage /></Guard>} />
              <Route path="students/:id" element={<StudentProfilePage />} />
              <Route path="groups" element={<Guard staff><GroupsPage /></Guard>} />
              <Route path="groups/:id" element={<GroupDetailPage />} />
              <Route path="schedule" element={<SchedulePage />} />
              <Route path="finance" element={<Guard perm="finance.read"><FinancePage /></Guard>} />
              <Route path="analytics" element={<Guard perm="dashboard.full"><AnalyticsPage /></Guard>} />
              <Route path="assistant" element={<Guard perm="assistant.use"><AssistantPage /></Guard>} />
              <Route path="knowledge" element={<Guard perm="kb.manage"><KnowledgePage /></Guard>} />
              <Route path="users" element={<Guard perm="users.manage"><UsersPage /></Guard>} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="*" element={<EmptyState title="Страница не найдена" text="Проверьте адрес или вернитесь на обзор." />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
