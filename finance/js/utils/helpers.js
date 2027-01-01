export const normalize = (str) => {
    if (!str) return '';
    return str.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toLowerCase();
};

export const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const debounce = (fn, wait = 250) => {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
};

export const toDateString = (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export const todayString = () => toDateString(new Date());

export const tomorrowString = () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return toDateString(tomorrow);
};

export const parseDateOnly = (value) => {
    if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return new Date(value.getFullYear(), value.getMonth(), value.getDate());
    }
    if (typeof value !== 'string') return null;

    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
    ) {
        return null;
    }

    return date;
};

export const getYearMonth = (value) => {
    const date = parseDateOnly(value);
    if (!date) return null;
    return { year: date.getFullYear(), month: date.getMonth() };
};

/**
 * Formata digitação em tempo real no padrão monetário brasileiro (ex.: "123456" -> "1.234,56").
 * Quando o campo é esvaziado, retorna string vazia para manter o placeholder visível.
 */
export const formatBrlInput = (raw, { allowNegative = false } = {}) => {
    const text = String(raw ?? '');
    const isNeg = allowNegative && text.trim().startsWith('-');
    const digits = text.replace(/\D/g, '').slice(0, 12);
    if (!digits) return isNeg ? '-' : '';
    const num = parseInt(digits, 10) / 100;
    const formatted = num.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    return isNeg && num > 0 ? `-${formatted}` : formatted;
};

/**
 * Formata um número salvo para pré-preencher inputs monetários na edição (ex.: 1234.5 -> "1.234,50").
 */
export const formatBrlNumber = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const num = Number(value);
    if (!Number.isFinite(num)) return '';
    return num.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
};
