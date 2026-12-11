import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Bell, Building2, Check, KeyRound, Mail, Save, ShieldAlert, UserRound } from 'lucide-react';
import { api, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import type { AuditEntry, Notice, TeamMember } from '@/lib/types';
import { Alert, Button, Field, Input, PageHeader, Select } from '@/components/app/ui';

const auditNames: Record<string, string> = {
  'company.created': 'Создана компания', 'company.ownership_transferred': 'Передано владение',
  'company.deletion_scheduled': 'Запланировано удаление компании', 'company.restored': 'Удаление компании отменено',
  'invite.replaced': 'Заменена пригласительная ссылка', 'invite.revoked': 'Отключена пригласительная ссылка',
  'membership.requested': 'Подана заявка на вступление', 'membership.approved': 'Подтверждён сотрудник',
  'membership.rejected': 'Отклонена заявка', 'membership.role_changed': 'Изменена роль',
  'membership.deactivated': 'Деактивирован сотрудник', 'membership.restored': 'Восстановлен сотрудник',
  'profile.updated': 'Обновлён профиль', 'profile.password_changed': 'Изменён пароль', 'profile.email_changed': 'Изменён email',
  'import.confirmed': 'Подтверждён импорт', 'import.cancelled': 'Отменён импорт', 'map.linked': 'Связан объект на карте', 'map.unlinked': 'Удалена связь объекта',
};

function Section({ icon: Icon, title, description, children }: { icon: typeof UserRound; title: string; description: string; children: ReactNode }) {
  return <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6"><div className="mb-5 flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-blue-50 text-[#0064e6]"><Icon className="size-5" /></span><div><h2 className="font-semibold text-slate-950">{title}</h2><p className="mt-1 text-sm leading-5 text-slate-500">{description}</p></div></div>{children}</section>;
}

export default function SettingsPage() {
  const { user, refresh, logout } = useAuth();
  const [profile, setProfile] = useState({ fullName: '', position: '', phone: '', city: '', regionWork: '' });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [emailForm, setEmailForm] = useState({ email: '', currentPassword: '' });
  const [transfer, setTransfer] = useState({ membershipId: '', password: '' });
  const [deletion, setDeletion] = useState({ companyName: '', password: '' });
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const manager = user?.membership.role !== 'EMPLOYEE'; const owner = user?.membership.role === 'OWNER';

  const loadActivity = useCallback(async () => {
    const [notificationData, auditData] = await Promise.all([api<Notice[]>('/notifications'), manager ? api<AuditEntry[]>('/audit?take=100') : Promise.resolve([])]);
    setNotices(notificationData); setAudit(auditData);
  }, [manager]);
  useEffect(() => { if (user) setProfile({ fullName: user.membership.fullName, position: user.membership.position, phone: user.membership.phone, city: user.membership.city, regionWork: user.membership.regionWork }); }, [user]);
  useEffect(() => { void loadActivity().catch(() => undefined); if (owner) api<TeamMember[]>('/team').then(setTeam).catch(() => undefined); }, [loadActivity, owner]);

  async function run(key: string, task: () => Promise<unknown>, success: string) {
    setBusy(key); setError(''); setMessage('');
    try { await task(); setMessage(success); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось выполнить действие'); } finally { setBusy(''); }
  }
  function saveProfile(event: FormEvent) { event.preventDefault(); void run('profile', async () => { await api('/auth/profile', { method: 'PATCH', body: JSON.stringify(profile) }); await refresh(); }, 'Профиль сохранён'); }
  function changePassword(event: FormEvent) { event.preventDefault(); void run('password', () => post('/auth/change-password', passwords), 'Пароль изменён. Для продолжения войдите с новым паролем.'); }
  function changeEmail(event: FormEvent) { event.preventDefault(); void run('email', () => post('/auth/change-email', emailForm), 'Новый email нужно подтвердить по ссылке из письма. После этого войдите снова.'); }
  async function readNotice(notice: Notice) { await post(`/notifications/${notice.id}/read`); setNotices((items) => items.map((item) => item.id === notice.id ? { ...item, readAt: item.readAt || new Date().toISOString() } : item)); }

  if (!user) return null;
  return <div><PageHeader eyebrow="Аккаунт и компания" title="Настройки" description="Личные данные, безопасность и управление рабочим пространством." />
    {message && <div className="mb-5"><Alert tone="success">{message}{(message.includes('войдите') || message.includes('Войдите')) && <Button variant="secondary" size="sm" className="ml-3" onClick={() => void logout()}>Перейти ко входу</Button>}</Alert></div>}
    {error && <div className="mb-5"><Alert tone="error">{error}</Alert></div>}
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <Section icon={UserRound} title="Личный профиль" description="ФИО используется для сопоставления с колонкой «Агент» в загружаемых файлах."><form onSubmit={saveProfile} className="grid gap-4"><Field label="ФИО"><Input required minLength={2} value={profile.fullName} onChange={(e) => setProfile({ ...profile, fullName: e.target.value })} /></Field><Field label="Должность"><Input value={profile.position} onChange={(e) => setProfile({ ...profile, position: e.target.value })} /></Field><div className="grid gap-4 sm:grid-cols-2"><Field label="Телефон"><Input type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></Field><Field label="Город"><Input value={profile.city} onChange={(e) => setProfile({ ...profile, city: e.target.value })} /></Field></div><Field label="Регион работы"><Input value={profile.regionWork} onChange={(e) => setProfile({ ...profile, regionWork: e.target.value })} /></Field><div><Button disabled={busy === 'profile'}><Save className="size-4" />{busy === 'profile' ? 'Сохраняем…' : 'Сохранить профиль'}</Button></div></form></Section>
      <Section icon={Bell} title="Уведомления" description="Заявки, решения по доступу и другие события внутри приложения."><div className="max-h-[430px] space-y-2 overflow-y-auto pr-1">{notices.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">Уведомлений пока нет.</p> : notices.map((notice) => <button key={notice.id} onClick={() => void readNotice(notice)} className="block min-h-11 w-full rounded-lg border border-slate-100 p-3 text-left transition hover:border-blue-200 hover:bg-blue-50/40 focus-visible:outline-2 focus-visible:outline-[#0064e6]"><div className="flex items-start gap-2"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${notice.readAt ? 'bg-slate-200' : 'bg-[#0064e6]'}`} /><div><div className="text-sm font-medium text-slate-800">{notice.title}</div><p className="mt-1 text-sm text-slate-500">{notice.body}</p><time className="mt-1 block text-xs text-slate-400">{new Date(notice.createdAt).toLocaleString('ru-RU')}</time></div>{!notice.readAt && <Check className="ml-auto size-4 text-[#0064e6]" />}</div></button>)}</div></Section>
      <Section icon={KeyRound} title="Смена пароля" description="После изменения все активные сессии этого аккаунта будут завершены."><form onSubmit={changePassword} className="grid gap-4"><Field label="Текущий пароль"><Input required type="password" autoComplete="current-password" value={passwords.currentPassword} onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })} /></Field><Field label="Новый пароль" hint="Не менее 8 символов"><Input required minLength={8} type="password" autoComplete="new-password" value={passwords.newPassword} onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })} /></Field><div><Button variant="secondary" disabled={busy === 'password'}>Изменить пароль</Button></div></form></Section>
      <Section icon={Mail} title="Смена email" description={`Текущий адрес: ${user.email}. Новый адрес потребует повторного подтверждения.`}><form onSubmit={changeEmail} className="grid gap-4"><Field label="Новый email"><Input required type="email" value={emailForm.email} onChange={(e) => setEmailForm({ ...emailForm, email: e.target.value })} /></Field><Field label="Текущий пароль"><Input required type="password" autoComplete="current-password" value={emailForm.currentPassword} onChange={(e) => setEmailForm({ ...emailForm, currentPassword: e.target.value })} /></Field><div><Button variant="secondary" disabled={busy === 'email'}>Отправить подтверждение</Button></div></form></Section>
      {owner && <Section icon={Building2} title="Передача владения" description="Вы станете администратором, а выбранный активный участник — новым владельцем."><form onSubmit={(event) => { event.preventDefault(); void run('transfer', async () => { await post('/company/transfer-ownership', transfer); await refresh(); }, 'Владение передано. Ваша роль — администратор.'); }} className="grid gap-4"><Field label="Новый владелец"><Select required value={transfer.membershipId} onChange={(e) => setTransfer({ ...transfer, membershipId: e.target.value })}><option value="">Выберите участника</option>{team.filter((member) => member.status === 'ACTIVE' && member.role !== 'OWNER').map((member) => <option key={member.id} value={member.id}>{member.fullName} · {member.user.email}</option>)}</Select></Field><Field label="Ваш пароль"><Input required type="password" value={transfer.password} onChange={(e) => setTransfer({ ...transfer, password: e.target.value })} /></Field><div><Button variant="secondary" disabled={busy === 'transfer'}>Передать владение</Button></div></form></Section>}
      {owner && <Section icon={ShieldAlert} title={user.membership.company.deletedAt ? 'Восстановление компании' : 'Удаление компании'} description={user.membership.company.deletedAt ? `Данные будут удалены после ${user.membership.company.deleteAfter ? new Date(user.membership.company.deleteAfter).toLocaleDateString('ru-RU') : 'окончания 30-дневного срока'}, если не отменить удаление.` : 'Файлы, продажи и пользователи будут удалены через 30 дней. До этого срока удаление можно отменить.'}>{user.membership.company.deletedAt ? <Button onClick={() => void run('restore', async () => { await post('/company/restore'); await refresh(); }, 'Удаление компании отменено')}>Отменить удаление</Button> : <form onSubmit={(event) => { event.preventDefault(); void run('delete', async () => { await post('/company/delete', deletion); await refresh(); }, 'Удаление запланировано через 30 дней'); }} className="grid gap-4"><Field label={`Введите название: ${user.membership.company.name}`}><Input required value={deletion.companyName} onChange={(e) => setDeletion({ ...deletion, companyName: e.target.value })} /></Field><Field label="Ваш пароль"><Input required type="password" value={deletion.password} onChange={(e) => setDeletion({ ...deletion, password: e.target.value })} /></Field><div><Button variant="danger" disabled={busy === 'delete'}>Запланировать удаление</Button></div></form>}</Section>}
    </div>
    {manager && <section className="mt-8"><h2 className="mb-4 text-lg font-semibold">Журнал ключевых действий</h2><div className="overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="divide-y divide-slate-100">{audit.length === 0 ? <p className="p-5 text-sm text-slate-500">Записей пока нет.</p> : audit.map((entry) => <div key={entry.id} className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"><div><div className="text-sm font-medium text-slate-800">{auditNames[entry.action] || entry.action}</div><div className="mt-0.5 text-xs text-slate-400">{entry.entityType}{entry.entityId ? ` · ${entry.entityId.slice(0, 8)}` : ''}</div></div><time className="text-xs text-slate-500">{new Date(entry.createdAt).toLocaleString('ru-RU')}</time></div>)}</div></div></section>}
  </div>;
}
