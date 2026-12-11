export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isForm = options.body instanceof FormData;
  const response = await fetch(`/api${path}`, { ...options, credentials: 'include', headers: { ...(isForm ? {} : options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  if (!response.ok) {
    let message = 'Не удалось выполнить запрос';
    try { const body = await response.json(); message = Array.isArray(body.message) ? body.message.join('. ') : body.message || message; } catch { /* non-JSON response */ }
    if (response.status === 401 && !path.includes('/auth/login')) window.dispatchEvent(new CustomEvent('pharma:unauthorized'));
    throw new ApiError(message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
export const queryString = (filters: Record<string, string | undefined>) => {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => { if (value && value !== 'all') params.set(key, value); });
  const value = params.toString();
  return value ? `?${value}` : '';
};
export const formatMoney = (value: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(value);
export const formatNumber = (value: number) => new Intl.NumberFormat('ru-RU').format(value);
export const monthLabel = (month: string) => month === 'all' ? 'Весь период' : new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T12:00:00`));
