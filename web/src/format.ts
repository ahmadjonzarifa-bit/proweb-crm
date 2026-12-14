const nf = new Intl.NumberFormat('ru-RU');
export const num = (n: number | null | undefined) => (n == null ? '—' : nf.format(n).replace(/ /g, ' '));
export const money = (n: number | null | undefined) => (n == null ? '—' : `${num(n)} сум`);
export const compactMoney = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1).replace('.', ',')} млн` : n >= 1000 ? `${Math.round(n / 1000)} тыс` : String(n);
export const date = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('.') : '—');
export const dateTime = (d: string | null | undefined) => {
  if (!d) return '—';
  const x = new Date(d);
  return x.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export const monthShort = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1];
export const monthName = (period: string) => `${MONTHS_FULL[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
export const DAY_SHORT = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const daysLabel = (days: string) => days.split(',').map((d) => DAY_SHORT[Number(d)]).join(', ');
export const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
export const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayIso = () => isoDate(new Date());
export const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoDate(d); };
export const weekdayOf = (iso: string) => { const w = new Date(iso + 'T12:00:00').getDay(); return w === 0 ? 7 : w; };
export const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

export const ROLE_LABEL: Record<string, string> = { admin: 'Администратор', manager: 'Менеджер', teacher: 'Преподаватель', student: 'Студент' };
export const STAGE_LABEL: Record<string, string> = { new: 'Новый', contacted: 'Связались', trial: 'Пробный урок', paid: 'Оплатил', lost: 'Отказ' };
export const STAGE_TONE: Record<string, string> = { new: 'info', contacted: 'neutral', trial: 'warning', paid: 'success', lost: 'neutral' };
export const SOURCE_LABEL: Record<string, string> = { manual: 'Вручную', instagram: 'Instagram', telegram: 'Telegram', website: 'Сайт', referral: 'Рекомендация', consultant: 'AI-консультант', call: 'Звонок' };
export const METHOD_LABEL: Record<string, string> = { cash: 'Наличные', card: 'Карта', transfer: 'Перевод' };
export const ATT_LABEL: Record<string, string> = { present: 'Был', absent: 'Не был', excused: 'Уважительная' };
