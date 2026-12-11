import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router';
import { ProtectedRoute, PublicOnly, useAuth } from '@/lib/auth';
import AppLayout from '@/components/app/AppLayout';
import { Button } from '@/components/app/ui';
import { ForgotPasswordPage, JoinPage, LoginPage, RegisterCompanyPage, ResetPasswordPage, VerifyEmailPage } from '@/pages/auth/AuthPages';

const DashboardPage = lazy(() => import('@/pages/app/DashboardPage'));
const EmployeesPage = lazy(() => import('@/pages/app/EmployeesPage'));
const ImportsPage = lazy(() => import('@/pages/app/ImportsPage'));
const MapPage = lazy(() => import('@/pages/app/MapPage'));
const SettingsPage = lazy(() => import('@/pages/app/SettingsPage'));
const TeamPage = lazy(() => import('@/pages/app/TeamPage'));

function ManagerRoute({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.membership.role === 'EMPLOYEE' ? <Navigate to="/app" replace /> : children;
}

function NotFoundPage() {
  const { user } = useAuth();
  return <main className="grid min-h-screen place-items-center bg-[#f7f9fc] px-5 text-center"><div><img src="/icons/icon-192.png" alt="Pharma Agent" className="mx-auto mb-6 size-16 rounded-2xl" /><div className="text-sm font-semibold text-[#0064e6]">Ошибка 404</div><h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Страница не найдена</h1><p className="mt-3 text-sm text-slate-500">Проверьте адрес или вернитесь в рабочее пространство.</p><Link to={user ? '/app' : '/login'} className="mt-6 inline-block"><Button>{user ? 'К аналитике' : 'К странице входа'}</Button></Link></div></main>;
}

export default function App() {
  return <Suspense fallback={<main className="grid min-h-screen place-items-center bg-[#f7f9fc] text-sm text-slate-500">Загружаем раздел…</main>}>
    <Routes>
    <Route path="/" element={<Navigate to="/app" replace />} />
    <Route path="/login" element={<PublicOnly><LoginPage /></PublicOnly>} />
    <Route path="/register" element={<PublicOnly><RegisterCompanyPage /></PublicOnly>} />
    <Route path="/verify-email" element={<VerifyEmailPage />} />
    <Route path="/forgot-password" element={<PublicOnly><ForgotPasswordPage /></PublicOnly>} />
    <Route path="/reset-password" element={<PublicOnly><ResetPasswordPage /></PublicOnly>} />
    <Route path="/join/:token" element={<PublicOnly><JoinPage /></PublicOnly>} />
    <Route element={<ProtectedRoute />}>
      <Route path="/app" element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="map" element={<MapPage />} />
        <Route path="imports" element={<ImportsPage />} />
        <Route path="employees" element={<ManagerRoute><EmployeesPage /></ManagerRoute>} />
        <Route path="team" element={<ManagerRoute><TeamPage /></ManagerRoute>} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
    </Route>
    <Route path="*" element={<NotFoundPage />} />
    </Routes>
  </Suspense>;
}
