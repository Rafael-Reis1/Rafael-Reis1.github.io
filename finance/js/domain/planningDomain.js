import { CATEGORY_NAMES } from '../utils/constants.js';
import { normalize } from '../utils/helpers.js';

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

export const ACCOUNT_TYPE_LABELS = {
    checking: 'Conta Corrente',
    savings: 'Poupança',
    cash: 'Carteira',
    benefit: 'VR / Benefício',
    credit_card: 'Cartão de Crédito'
};

export const SHARED_SPACE_TYPE_LABELS = {
    joint_account: 'Conta conjunta',
    shared_card: 'Cartão compartilhado',
    pool_event: 'Vaquinha / Evento'
};

export const INVESTMENT_CATEGORY_LABELS = {
    cdb: 'CDB / Renda Fixa',
    tesouro: 'Tesouro Direto',
    fii: 'Fundos Imobiliários',
    acoes: 'Ações',
    crypto: 'Cripto',
    emergency: 'Reserva / Caixinha',
    other: 'Outros'
};

export function formatYm(year, month1To12) {
    return `${year}-${String(month1To12).padStart(2, '0')}`;
}

export function stepYearMonth(ymStr, deltaMonths) {
    const [y, m] = String(ymStr).split('-').map(Number);
    const d = new Date(y, (m - 1) + deltaMonths, 1);
    return formatYm(d.getFullYear(), d.getMonth() + 1);
}

export function shortMonthLabel(ymStr) {
    const [y, m] = String(ymStr).split('-').map(Number);
    const d = new Date(y, m - 1, 1);
    const raw = d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function fullMonthLabel(ymStr) {
    const [y, m] = String(ymStr).split('-').map(Number);
    return `${shortMonthLabel(ymStr)}/${String(y).slice(-2)}`;
}

export function longMonthLabel(ymStr) {
    const [y, m] = String(ymStr || '').split('-').map(Number);
    if (!y || !m) return String(ymStr || '');
    const d = new Date(y, m - 1, 1);
    const monthName = d.toLocaleDateString('pt-BR', { month: 'long' });
    return `${monthName.charAt(0).toUpperCase() + monthName.slice(1)} de ${y}`;
}

export function computeBillingCycle(dateIso, closingDay) {
    const parts = String(dateIso || '').split('-').map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) return '';
    const [y, m, d] = parts;
    const close = Math.max(1, Math.min(28, Number(closingDay) || 10));
    const baseYm = formatYm(y, m);
    return d >= close ? stepYearMonth(baseYm, 1) : baseYm;
}

export function resolveTransactionBillingCycle(tx, closingDay) {
    if (!tx) return '';
    const explicit = String(tx.billingMonth || '').trim();
    if (/^\d{4}-\d{2}$/.test(explicit)) return explicit;
    return computeBillingCycle(tx.date, closingDay);
}

/**
 * Agrupa todos os lançamentos de um cartão de crédito por fatura mensal (`YYYY-MM`),
 * incluindo faturas passadas (pagas ou em aberto), a fatura atual e todas as futuras.
 * Paridade 1:1 com PortfolioCalculator.computeCardInvoices no Android.
 */
export function computeCardInvoices(account, transactions = [], today = new Date()) {
    if (!account) return [];
    const todayYm = formatYm(today.getFullYear(), today.getMonth() + 1);
    const todayIso = `${todayYm}-${String(today.getDate()).padStart(2, '0')}`;
    const currentCycle = computeBillingCycle(todayIso, account.closingDay);
    const cardTxs = transactions.filter(t => t && t.accountId === account.id);

    const grouped = new Map();
    if (currentCycle) grouped.set(currentCycle, []);

    cardTxs.forEach(tx => {
        const cycle = resolveTransactionBillingCycle(tx, account.closingDay);
        if (!cycle) return;
        if (!grouped.has(cycle)) grouped.set(cycle, []);
        grouped.get(cycle).push(tx);
    });

    return Array.from(grouped.keys())
        .sort()
        .map(cycle => {
            const list = (grouped.get(cycle) || []).slice().sort((a, b) => {
                const dc = String(b.date || '').localeCompare(String(a.date || ''));
                if (dc !== 0) return dc;
                return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
            });
            const expenses = list.filter(t => t.type === 'expense');
            const credits = list.filter(t => t.type === 'income');

            const totalExpenses = round2(expenses.reduce((s, t) => s + (Number(t.amount) || 0), 0));
            const creditsAmount = round2(credits.reduce((s, t) => s + (Number(t.amount) || 0), 0));
            const netTotal = round2(Math.max(0, totalExpenses - creditsAmount));

            const openExpenses = expenses.filter(t => !t.isPaid);
            const paidExpenses = expenses.filter(t => t.isPaid === true);
            const rawOpen = openExpenses.reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const openCredits = credits.filter(t => !t.isPaid).reduce((s, t) => s + (Number(t.amount) || 0), 0);
            const openAmount = openExpenses.length === 0 ? 0 : round2(Math.max(0, rawOpen - openCredits));
            const paidAmount = round2(paidExpenses.reduce((s, t) => s + (Number(t.amount) || 0), 0));

            const [cy, cm] = cycle.split('-').map(Number);
            const lastDay = new Date(cy, cm, 0).getDate();
            const dueDayNum = account.dueDay
                ? Math.max(1, Math.min(lastDay, Number(account.dueDay)))
                : null;
            const dueDateIso = dueDayNum
                ? `${formatYm(cy, cm)}-${String(dueDayNum).padStart(2, '0')}`
                : null;
            const effectiveDueIso = dueDateIso || `${formatYm(cy, cm)}-${String(lastDay).padStart(2, '0')}`;
            const isOverdue = openAmount > 0 && todayIso > effectiveDueIso;

            let status;
            if (expenses.length === 0 && credits.length === 0) status = 'empty';
            else if (openExpenses.length === 0 && totalExpenses > 0) status = 'paid';
            else if (cycle < currentCycle && openExpenses.length > 0) status = 'closed_unpaid';
            else if (cycle === currentCycle) status = 'open';
            else status = 'future';

            return {
                cycle,
                cycleKey: cycle,
                label: fullMonthLabel(cycle),
                longLabel: longMonthLabel(cycle),
                dueDateIso,
                totalExpenses,
                creditsAmount,
                netTotal,
                openAmount,
                paidAmount,
                status,
                isOverdue,
                transactions: list,
                openTransactionIds: openExpenses.map(t => t.id),
                allExpenseIds: expenses.map(t => t.id)
            };
        });
}

export function isCreditCardTransaction(tx, account = null) {
    if (!tx) return false;
    return account?.type === 'credit_card' ||
        tx.paymentMethod === 'credit_card' ||
        Boolean(tx.billingMonth && String(tx.billingMonth).trim());
}

/**
 * Paridade 1:1 com PortfolioCalculator.isTransactionOverdue no Android:
 * compras no cartão só ficam vencidas após o vencimento da fatura (billingMonth + dueDay),
 * nunca no dia seguinte à compra.
 */
export function isTransactionOverdue(tx, account = null, today = new Date()) {
    if (!tx || tx.isPaid === true) return false;
    const todayIso = `${formatYm(today.getFullYear(), today.getMonth() + 1)}-${String(today.getDate()).padStart(2, '0')}`;
    if (isCreditCardTransaction(tx, account)) {
        const cycle = resolveTransactionBillingCycle(tx, account?.closingDay);
        if (!cycle) return false;
        const [cy, cm] = cycle.split('-').map(Number);
        const lastDay = new Date(cy, cm, 0).getDate();
        const dueDayNum = account?.dueDay
            ? Math.max(1, Math.min(lastDay, Number(account.dueDay)))
            : lastDay;
        const dueIso = `${formatYm(cy, cm)}-${String(dueDayNum).padStart(2, '0')}`;
        return todayIso > dueIso;
    }
    return String(tx.date || '') < todayIso;
}

export function computePortfolioSummary(accounts = [], investments = [], transactions = [], today = new Date()) {
    const todayYm = formatYm(today.getFullYear(), today.getMonth() + 1);
    const todayIso = `${todayYm}-${String(today.getDate()).padStart(2, '0')}`;
    const activeAccounts = accounts.filter(a => !a.archived);
    const activeAccountIds = new Set(activeAccounts.map(a => a.id));

    const accountSummaries = activeAccounts
        .map(acc => {
            const accTxs = transactions.filter(t => t.accountId === acc.id);
            if (acc.type === 'credit_card') {
                const openCycle = computeBillingCycle(todayIso, acc.closingDay);
                let openInvoice = 0;
                let openCredits = 0;
                let usedLimit = 0;
                let futureCommitted = 0;
                let currentCycleExpenses = 0;
                let currentCycleCredits = 0;
                const openIds = [];

                accTxs.forEach(tx => {
                    const amt = Number(tx.amount) || 0;
                    const cycle = resolveTransactionBillingCycle(tx, acc.closingDay) || String(tx.date || '').slice(0, 7);
                    if (cycle === openCycle) {
                        if (tx.type === 'expense') currentCycleExpenses += amt;
                        else if (tx.type === 'income') currentCycleCredits += amt;
                    }
                    if (tx.isPaid) return;
                    if (tx.type === 'income') {
                        if (cycle <= openCycle) openCredits += amt;
                        return;
                    }
                    if (tx.type !== 'expense') return;
                    usedLimit += amt;
                    if (cycle <= openCycle) {
                        openInvoice += amt;
                        openIds.push(tx.id);
                    } else {
                        futureCommitted += amt;
                    }
                });
                const openInvoiceNet = openIds.length === 0 ? 0 : round2(Math.max(0, openInvoice - openCredits));
                const currentCycleTotal = round2(Math.max(0, currentCycleExpenses - currentCycleCredits));
                const creditLimit = Number(acc.creditLimit) || 0;
                const availableLimit = creditLimit > 0 ? Math.max(0, creditLimit - usedLimit) : 0;
                return {
                    account: acc,
                    currentBalance: 0,
                    openInvoiceAmount: openInvoiceNet,
                    openInvoiceTransactionIds: openIds,
                    currentCycleTotalAmount: currentCycleTotal,
                    currentCycleIsPaid: currentCycleTotal > 0 && openInvoiceNet === 0,
                    usedCreditLimit: round2(usedLimit),
                    futureCommittedAmount: round2(futureCommitted),
                    availableLimit: round2(availableLimit),
                    openInvoiceCycle: openCycle
                };
            }

            let delta = 0;
            accTxs.forEach(tx => {
                if (!tx || typeof tx.date !== 'string' || tx.date > todayIso) return;
                const amt = Number(tx.amount) || 0;
                if (tx.type === 'income') {
                    delta += amt;
                } else if (tx.type === 'expense') {
                    if (!tx.isPaid && tx.date < todayIso) return;
                    delta -= amt;
                }
            });
            const currentBalance = round2((Number(acc.initialBalance) || 0) + delta);
            return {
                account: acc,
                currentBalance,
                openInvoiceAmount: 0,
                openInvoiceTransactionIds: [],
                currentCycleTotalAmount: 0,
                currentCycleIsPaid: false,
                usedCreditLimit: 0,
                futureCommittedAmount: 0,
                availableLimit: 0,
                openInvoiceCycle: null
            };
        });

    const unlinkedBalance = transactions.reduce((acc, tx) => {
        if (!tx || typeof tx.date !== 'string' || tx.date > todayIso) return acc;
        if (tx.accountId && activeAccountIds.has(tx.accountId)) return acc;
        const amt = Number(tx.amount) || 0;
        if (tx.type === 'income') return acc + amt;
        if (tx.type === 'expense') {
            if (!tx.isPaid && tx.date < todayIso) return acc;
            return acc - amt;
        }
        return acc;
    }, 0);

    const includedAccountsBalance = accountSummaries
        .filter(s => s.account.type !== 'credit_card' && s.account.includeInTotalBalance !== false)
        .reduce((sum, s) => sum + s.currentBalance, 0);

    const benefitBalance = round2(
        accountSummaries
            .filter(s => s.account.type === 'benefit')
            .reduce((sum, s) => sum + s.currentBalance, 0)
    );

    const bankCashBalance = round2(includedAccountsBalance + unlinkedBalance);
    const totalOpenInvoices = round2(
        accountSummaries
            .filter(s => s.account.type === 'credit_card')
            .reduce((sum, s) => sum + s.openInvoiceAmount, 0)
    );
    const totalCreditLimit = round2(
        accountSummaries
            .filter(s => s.account.type === 'credit_card')
            .reduce((sum, s) => sum + Math.max(0, Number(s.account.creditLimit) || 0), 0)
    );
    const totalCreditUsed = round2(
        accountSummaries
            .filter(s => s.account.type === 'credit_card')
            .reduce((sum, s) => sum + s.usedCreditLimit, 0)
    );
    const totalInvestmentsCurrent = round2(
        investments.reduce((sum, i) => sum + Math.max(0, Number(i.currentAmount) || 0), 0)
    );
    const totalInvested = round2(
        investments.reduce((sum, i) => sum + Math.max(0, Number(i.investedAmount) || 0), 0)
    );
    const totalInvestmentReturn = round2(totalInvestmentsCurrent - totalInvested);

    return {
        accountSummaries,
        bankCashBalance,
        benefitBalance,
        totalOpenInvoices,
        totalCreditLimit,
        totalCreditUsed,
        totalInvestmentsCurrent,
        totalInvested,
        totalInvestmentReturn,
        netWorth: round2(bankCashBalance + totalInvestmentsCurrent)
    };
}

function lerpDouble(value, x0, x1, y0, y1) {
    if (x1 === x0) return y1;
    const t = Math.max(0, Math.min(1, (value - x0) / (x1 - x0)));
    return y0 + (y1 - y0) * t;
}

function lerpScore(value, x0, x1, y0, y1) {
    return Math.max(0, Math.min(100, Math.round(lerpDouble(value, x0, x1, y0, y1))));
}

function resolveMonthlyExpenseBaseline(transactions, selectedYm, monthExpense) {
    if (monthExpense > 0) return monthExpense;
    const recentTotals = [];
    for (let back = 1; back <= 3; back++) {
        const pfx = stepYearMonth(selectedYm, -back);
        const total = transactions
            .filter(t => t.type === 'expense' && String(t.date || '').startsWith(pfx))
            .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
        if (total > 0) recentTotals.push(total);
    }
    if (recentTotals.length === 0) return 0;
    return recentTotals.reduce((a, b) => a + b, 0) / recentTotals.length;
}

export function evaluateFinancialHealth(
    transactions = [],
    accounts = [],
    investments = [],
    budgetTargetPct = 80,
    selectedYm = null,
    today = new Date()
) {
    const currentYm = formatYm(today.getFullYear(), today.getMonth() + 1);
    const ym = selectedYm || currentYm;
    const cleanPct = Math.max(10, Math.min(100, Number(budgetTargetPct) || 80));
    const portfolio = computePortfolioSummary(accounts, investments, transactions, today);
    const accountById = new Map(accounts.map(a => [a.id, a]));

    const monthTxs = transactions.filter(t => String(t.date || '').startsWith(ym));
    const income = round2(monthTxs.filter(t => t.type === 'income').reduce((s, t) => s + (Number(t.amount) || 0), 0));
    const expense = round2(monthTxs.filter(t => t.type === 'expense').reduce((s, t) => s + (Number(t.amount) || 0), 0));
    const budgetLimit = income > 0 ? round2(income * (cleanPct / 100)) : 0;

    const [selY, selM] = ym.split('-').map(Number);
    const daysInMonth = new Date(selY, selM, 0).getDate();
    const isCurrentMonth = ym === currentYm;
    const isFutureMonth = ym > currentYm;
    const daysElapsed = isCurrentMonth
        ? Math.max(1, Math.min(daysInMonth, today.getDate()))
        : isFutureMonth ? 0 : daysInMonth;

    // 1. Ritmo da meta (30%) — paridade 1:1 com FinancialHealthCalculator.kt
    let budgetScore;
    let budgetDetail;
    if (budgetLimit <= 0) {
        if (expense <= 0) {
            budgetScore = 75;
            budgetDetail = 'Sem movimentações registradas neste mês';
        } else {
            budgetScore = 60;
            budgetDetail = `Cadastre entradas para medir a meta de ${cleanPct}%`;
        }
    } else {
        const ratio = Math.max(0, expense / budgetLimit);
        const projectedRatio = (isCurrentMonth && daysElapsed > 0)
            ? ((expense / daysElapsed) * daysInMonth) / budgetLimit
            : ratio;
        const effectiveRatio = (isCurrentMonth && daysElapsed >= 4 && daysElapsed < daysInMonth)
            ? Math.max(ratio, projectedRatio * 0.75 + ratio * 0.25)
            : ratio;

        if (effectiveRatio <= 0.70) budgetScore = 100;
        else if (effectiveRatio <= 1.00) budgetScore = lerpScore(effectiveRatio, 0.70, 1.00, 100, 75);
        else if (effectiveRatio <= 1.25) budgetScore = lerpScore(effectiveRatio, 1.00, 1.25, 75, 40);
        else if (effectiveRatio <= 1.65) budgetScore = lerpScore(effectiveRatio, 1.25, 1.65, 40, 10);
        else budgetScore = 10;

        const usedPct = Math.round(ratio * 100);
        if (ratio > 1.0) budgetDetail = `${usedPct}% da meta de ${cleanPct}% usada (acima)`;
        else if (isCurrentMonth && daysElapsed >= 4 && projectedRatio > 1.05) budgetDetail = `${usedPct}% da meta usada · ritmo acelerado`;
        else budgetDetail = `${usedPct}% da meta de ${cleanPct}% usada`;
    }

    // 2. Pressão nos cartões (30%) — paridade 1:1 com FinancialHealthCalculator.kt
    const cardSummaries = portfolio.accountSummaries.filter(s => s.account.type === 'credit_card');
    const totalCreditLimit = round2(cardSummaries.reduce((sum, s) => sum + Math.max(0, Number(s.account.creditLimit) || 0), 0));
    const usedCreditLimit = round2(cardSummaries.reduce((sum, s) => sum + Math.max(0, s.usedCreditLimit), 0));
    const futureCommitted = round2(cardSummaries.reduce((sum, s) => sum + Math.max(0, s.futureCommittedAmount), 0));
    const creditUtilPct = totalCreditLimit > 0 ? Math.max(0, Math.round((usedCreditLimit / totalCreditLimit) * 100)) : 0;

    let creditScore;
    let creditDetail;
    if (totalCreditLimit <= 0) {
        creditScore = 85;
        creditDetail = 'Nenhum limite de cartão comprometido';
    } else {
        const ratio = Math.max(0, usedCreditLimit / totalCreditLimit);
        if (ratio <= 0.30) creditScore = 100;
        else if (ratio <= 0.55) creditScore = lerpScore(ratio, 0.30, 0.55, 100, 72);
        else if (ratio <= 0.80) creditScore = lerpScore(ratio, 0.55, 0.80, 72, 35);
        else if (ratio <= 1.00) creditScore = lerpScore(ratio, 0.80, 1.00, 35, 12);
        else creditScore = 10;

        const heavyInstallments = usedCreditLimit > 0 && futureCommitted >= usedCreditLimit * 0.55;
        if (creditUtilPct === 0) creditDetail = 'Limite livre nos cartões';
        else if (heavyInstallments && creditUtilPct >= 40) creditDetail = `${creditUtilPct}% do limite em uso · parcelas futuras pesam`;
        else creditDetail = `${creditUtilPct}% do limite total comprometido`;
    }

    // 3. Margem do mês (20%) — paridade 1:1 com FinancialHealthCalculator.kt
    let marginScore;
    let marginDetail;
    if (income <= 0) {
        if (expense <= 0) {
            marginScore = 75;
            marginDetail = 'Aguardando entradas e gastos do mês';
        } else {
            marginScore = 55;
            marginDetail = 'Sem entradas registradas para calcular sobra';
        }
    } else {
        const savingsRatio = (income - expense) / income;
        const savingsPct = Math.round(savingsRatio * 100);
        if (savingsRatio >= 0.25) marginScore = 100;
        else if (savingsRatio >= 0.15) marginScore = lerpScore(savingsRatio, 0.15, 0.25, 85, 100);
        else if (savingsRatio >= 0.0) marginScore = lerpScore(savingsRatio, 0.0, 0.15, 55, 85);
        else if (savingsRatio >= -0.30) marginScore = lerpScore(savingsRatio, -0.30, 0.0, 20, 55);
        else marginScore = 10;

        if (savingsPct >= 20) marginDetail = `Economia saudável de ${savingsPct}% das entradas`;
        else if (savingsPct >= 0) marginDetail = `Margem positiva de ${savingsPct}% no mês`;
        else marginDetail = `Gastos superam as entradas em ${Math.abs(savingsPct)}%`;
    }

    // 4. Fôlego e contas (20%) — paridade 1:1 com FinancialHealthCalculator.kt
    const overdueCount = transactions.filter(t =>
        t.type === 'expense' && isTransactionOverdue(t, accountById.get(t.accountId), today)
    ).length;
    const liquidBuffer = round2(Math.max(0, portfolio.bankCashBalance) + Math.max(0, portfolio.totalInvestmentsCurrent));
    const expenseBaseline = resolveMonthlyExpenseBaseline(transactions, ym, expense);

    const onTimeScore = overdueCount === 0 ? 65 : overdueCount === 1 ? 42 : overdueCount === 2 ? 24 : 10;
    const bufferMonths = expenseBaseline > 0 ? (liquidBuffer / expenseBaseline) : (liquidBuffer > 0 ? 3.0 : 0.0);
    let bufferBonus;
    if (bufferMonths >= 3.0) bufferBonus = 35;
    else if (bufferMonths >= 1.0) bufferBonus = lerpDouble(bufferMonths, 1.0, 3.0, 22, 35);
    else if (bufferMonths > 0.0) bufferBonus = lerpDouble(bufferMonths, 0.0, 1.0, 8, 22);
    else bufferBonus = 5;

    const bufferScore = Math.max(0, Math.min(100, Math.round(onTimeScore + bufferBonus)));
    let bufferDetail;
    if (overdueCount === 1) bufferDetail = '1 conta vencida aguardando pagamento';
    else if (overdueCount > 1) bufferDetail = `${overdueCount} contas vencidas em aberto`;
    else if (bufferMonths >= 1.0) bufferDetail = `Contas em dia · reserva cobre ~${Math.min(99, bufferMonths).toFixed(1).replace('.', ',')}x do mês`;
    else if (liquidBuffer > 0) bufferDetail = 'Contas em dia · reserva em construção';
    else bufferDetail = 'Contas em dia · sem reserva registrada';

    const score = Math.max(0, Math.min(100, Math.round(
        budgetScore * 0.30 + creditScore * 0.30 + marginScore * 0.20 + bufferScore * 0.20
    )));
    const band = score >= 80 ? 'Ótima' : score >= 65 ? 'Equilibrada' : score >= 45 ? 'Em atenção' : 'Pressionada';
    const bandKey = score >= 80 ? 'excellent' : score >= 65 ? 'good' : score >= 45 ? 'attention' : 'critical';

    return {
        score,
        band,
        bandKey,
        income,
        expense,
        net: round2(income - expense),
        pillars: [
            { title: 'Ritmo da meta', score: budgetScore, weight: 30, detail: budgetDetail },
            { title: 'Pressão nos cartões', score: creditScore, weight: 30, detail: creditDetail },
            { title: 'Margem do mês', score: marginScore, weight: 20, detail: marginDetail },
            { title: 'Fôlego e contas', score: bufferScore, weight: 20, detail: bufferDetail }
        ]
    };
}

export function computeCashFlowForecast(transactions = [], subscriptions = [], startYm = null, horizonMonths = 6, today = new Date()) {
    const baseYm = startYm || formatYm(today.getFullYear(), today.getMonth() + 1);
    const activeIncSubs = subscriptions.filter(s => s.active !== false && s.type === 'income');
    const activeExpSubs = subscriptions.filter(s => s.active !== false && s.type !== 'income');

    const isMaterialized = (sub, monthTxs) => {
        const subNorm = normalize(sub.name || '');
        return monthTxs.some(tx =>
            (tx.subscriptionId && tx.subscriptionId === sub.id) ||
            (subNorm && normalize(tx.description || '') === subNorm)
        );
    };

    const months = [];
    for (let i = 1; i <= horizonMonths; i++) {
        const ym = stepYearMonth(baseYm, i);
        const monthTxs = transactions.filter(t => String(t.date || '').startsWith(ym));
        const mIncomes = monthTxs.filter(t => t.type === 'income');
        const mExpenses = monthTxs.filter(t => t.type === 'expense');

        const missingFixedInc = activeIncSubs
            .filter(s => !isMaterialized(s, mIncomes))
            .reduce((sum, s) => sum + Math.max(0, Number(s.amount) || 0), 0);
        const missingFixedExp = activeExpSubs
            .filter(s => !isMaterialized(s, mExpenses))
            .reduce((sum, s) => sum + Math.max(0, Number(s.amount) || 0), 0);

        const scheduledInc = mIncomes.reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0);
        const scheduledExp = round2(mExpenses.reduce((sum, t) => sum + Math.max(0, Number(t.amount) || 0), 0));
        const expectedIncome = round2(scheduledInc + missingFixedInc);
        const fixedExpenses = round2(missingFixedExp);
        const totalCommitted = round2(fixedExpenses + scheduledExp);
        const projectedFree = round2(expectedIncome - totalCommitted);

        let status = 'comfortable';
        if (projectedFree < -0.01) status = 'deficit';
        else if (expectedIncome > 0 && projectedFree / expectedIncome < 0.20) status = 'tight';

        months.push({
            yearMonth: ym,
            shortLabel: shortMonthLabel(ym),
            fullLabel: fullMonthLabel(ym),
            expectedIncome,
            fixedExpenses,
            scheduledExpenses: scheduledExp,
            totalCommitted,
            projectedFree,
            status
        });
    }

    const averageFreeMargin = months.length > 0
        ? round2(months.reduce((s, m) => s + m.projectedFree, 0) / months.length)
        : 0;
    const totalCommitted = round2(months.reduce((s, m) => s + m.totalCommitted, 0));
    const tightest = months.reduce((min, m) => (!min || m.projectedFree < min.projectedFree ? m : min), null);

    return { months, averageFreeMargin, totalCommitted, tightestMonth: tightest };
}

export function evaluateCategoryBudgets(transactions = [], categoryBudgets = {}, selectedYm = null, today = new Date()) {
    const ym = selectedYm || formatYm(today.getFullYear(), today.getMonth() + 1);
    const entries = Object.entries(categoryBudgets || {}).filter(([, limit]) => Number(limit) > 0);
    if (entries.length === 0) return [];

    const spentByCat = {};
    transactions.forEach(t => {
        if (t.type !== 'expense' || !String(t.date || '').startsWith(ym)) return;
        spentByCat[t.category] = round2((spentByCat[t.category] || 0) + (Number(t.amount) || 0));
    });

    return entries
        .map(([key, rawLimit]) => {
            const limit = round2(rawLimit);
            const spent = round2(spentByCat[key] || 0);
            const remaining = round2(limit - spent);
            const usedPct = Math.max(0, Math.round((spent / limit) * 100));
            const status = spent >= limit ? 'exceeded' : usedPct >= 80 ? 'warning' : 'ok';
            return {
                categoryKey: key,
                categoryLabel: CATEGORY_NAMES[key] || key,
                spent,
                limit,
                remaining,
                usedPct,
                progressFraction: Math.min(1, spent / limit),
                status
            };
        })
        .sort((a, b) => b.usedPct - a.usedPct || b.spent - a.spent);
}

export function summarizeSavingsGoals(goals = [], today = new Date()) {
    const todayMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    return goals
        .map(goal => {
            const target = Math.max(0, Number(goal.targetAmount) || 0);
            const current = Math.max(0, Number(goal.currentAmount) || 0);
            const remaining = round2(Math.max(0, target - current));
            const isCompleted = target > 0 && current >= target;
            const progressFraction = target > 0 ? Math.min(1, current / target) : 0;
            const progressPct = target > 0 ? Math.round((current / target) * 100) : 0;

            let monthsRemaining = null;
            let recommendedMonthlyDeposit = null;
            if (goal.targetDate) {
                const [y, m, d] = String(goal.targetDate).split('-').map(Number);
                if (!Number.isNaN(y) && !Number.isNaN(m) && !Number.isNaN(d)) {
                    const diffDays = Math.round((new Date(y, m - 1, d).getTime() - todayMs) / 86400000);
                    monthsRemaining = diffDays <= 0 ? 0 : Math.max(1, Math.ceil(diffDays / 30));
                    recommendedMonthlyDeposit = isCompleted
                        ? 0
                        : monthsRemaining <= 0
                            ? remaining
                            : round2(remaining / monthsRemaining);
                }
            }

            return {
                goal,
                progressFraction,
                progressPct,
                remainingAmount: remaining,
                monthsRemaining,
                recommendedMonthlyDeposit,
                isCompleted
            };
        })
        .sort((a, b) => Number(a.isCompleted) - Number(b.isCompleted) || b.progressFraction - a.progressFraction);
}

export function buildSharedInviteLink(code) {
    const clean = String(code || '').trim().toUpperCase().replace(/^FIN[-\s]*/, '').replace(/[^A-Z0-9]/g, '');
    return clean ? `https://rafael-reis1.github.io/finance/?join=FIN-${clean}` : '';
}

export function extractInviteCode(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const fromQuery = text.match(/[?&]join=([A-Za-z0-9-]+)/i);
    if (fromQuery) {
        const clean = fromQuery[1].toUpperCase().replace(/^FIN[-\s]*/, '').replace(/[^A-Z0-9]/g, '');
        if (clean.length >= 4 && clean.length <= 10) return clean;
    }
    const fromScheme = text.match(/koban:\/\/join\/([A-Za-z0-9-]+)/i);
    if (fromScheme) {
        const clean = fromScheme[1].toUpperCase().replace(/^FIN[-\s]*/, '').replace(/[^A-Z0-9]/g, '');
        if (clean.length >= 4 && clean.length <= 10) return clean;
    }
    const fromPlain = text.match(/\bFIN[-\s]*([A-Za-z0-9]{4,10})\b/i);
    if (fromPlain) {
        const clean = fromPlain[1].toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (clean.length >= 4 && clean.length <= 10) return clean;
    }
    return null;
}

export function buildSharedChargeMessage({ spaceName, debtorName, amount, receiverPixKey = null, periodLabel = null }) {
    const first = String(debtorName || 'oi').trim().split(/\s+/)[0] || 'oi';
    const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(round2(amount));
    const suffix = periodLabel ? ` (${periodLabel})` : '';
    let msg = `Oi ${first}! Nosso acerto no grupo '${spaceName}'${suffix} ficou em ${brl}.`;
    const cleanPix = String(receiverPixKey || '').trim();
    if (cleanPix) msg += `\nMinha chave Pix: ${cleanPix}`;
    return msg;
}

function splitCentsByWeights(totalCents, weightsObj) {
    const entries = Object.entries(weightsObj || {})
        .filter(([uid, w]) => uid && Number.isFinite(Number(w)) && Number(w) > 0)
        .sort(([a], [b]) => a.localeCompare(b));
    if (entries.length === 0 || totalCents <= 0) return {};
    const totalWeight = entries.reduce((s, [, w]) => s + Number(w), 0);
    if (totalWeight <= 0) return {};

    const buckets = entries.map(([uid, w]) => {
        const exact = totalCents * (Number(w) / totalWeight);
        const floored = Math.floor(exact);
        return { uid, cents: floored, rem: exact - floored };
    });
    const leftover = totalCents - buckets.reduce((s, b) => s + b.cents, 0);
    if (leftover > 0) {
        buckets
            .slice()
            .sort((a, b) => (b.rem - a.rem) || a.uid.localeCompare(b.uid))
            .slice(0, Math.min(leftover, buckets.length))
            .forEach(b => { b.cents += 1; });
    }
    const out = {};
    buckets.forEach(b => { out[b.uid] = b.cents; });
    return out;
}

function computeSharedExpenseSharesCents(e, amtCents, activeMemberUids) {
    const splitMode = e.splitMode || 'equal';
    const rawCustom = (e.customShares && typeof e.customShares === 'object') ? e.customShares : null;
    const positiveCustom = {};
    if (rawCustom) {
        Object.entries(rawCustom).forEach(([uid, val]) => {
            const n = Number(val);
            if (uid && Number.isFinite(n) && n > 0) positiveCustom[uid] = n;
        });
    }
    const hasCustom = Object.keys(positiveCustom).length > 0;

    if (splitMode === 'exact' && hasCustom) {
        const keys = Object.keys(positiveCustom).sort();
        const rawCents = {};
        let sumCents = 0;
        keys.forEach(uid => {
            const c = Math.max(0, Math.round(positiveCustom[uid] * 100));
            rawCents[uid] = c;
            sumCents += c;
        });
        const diff = amtCents - sumCents;
        if (diff === 0) return rawCents;
        if (Math.abs(diff) <= keys.length) {
            const step = diff > 0 ? 1 : -1;
            let remaining = Math.abs(diff);
            let idx = 0;
            while (remaining > 0 && idx < keys.length * 2) {
                const k = keys[idx % keys.length];
                if (rawCents[k] + step >= 0) {
                    rawCents[k] += step;
                    remaining--;
                }
                idx++;
            }
            return rawCents;
        }
        return splitCentsByWeights(amtCents, positiveCustom);
    }

    if (splitMode === 'percent' && hasCustom) {
        return splitCentsByWeights(amtCents, positiveCustom);
    }

    const rawParticipants = (Array.isArray(e.participantUids) && e.participantUids.length > 0)
        ? e.participantUids.filter(Boolean)
        : (activeMemberUids.length > 0 ? activeMemberUids : (e.paidByUid ? [e.paidByUid] : []));
    const uniqueSorted = Array.from(new Set(rawParticipants)).sort();
    const out = {};
    if (uniqueSorted.length > 0) {
        const baseCents = Math.floor(amtCents / uniqueSorted.length);
        const rem = amtCents % uniqueSorted.length;
        uniqueSorted.forEach((uid, idx) => {
            out[uid] = baseCents + (idx < rem ? 1 : 0);
        });
    }
    return out;
}

export function computeSharedPendingOverview(spaces = [], entriesBySpaceId = {}, currentUserUid = null, today = new Date()) {
    if (!currentUserUid || !Array.isArray(spaces) || spaces.length === 0) {
        return { totalOwedByMe: 0, totalOwedToMe: 0, pendingSpaceCount: 0, singlePendingSpaceId: null, hasPending: false };
    }
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    let owedByMeCents = 0;
    let owedToMeCents = 0;
    const pendingIds = [];

    spaces.forEach(space => {
        if (!space?.id) return;
        const entries = entriesBySpaceId[space.id] || [];
        if (entries.length === 0) return;
        const cycle = space.type === 'shared_card' ? computeBillingCycle(todayIso, space.closingDay) : null;
        const summary = summarizeSharedSpace(space, entries, currentUserUid, cycle, null);
        const balCents = Math.round((summary.myBalance || 0) * 100);
        if (balCents < -1) {
            owedByMeCents += -balCents;
            pendingIds.push(space.id);
        } else if (balCents > 1) {
            owedToMeCents += balCents;
            pendingIds.push(space.id);
        }
    });

    return {
        totalOwedByMe: owedByMeCents / 100,
        totalOwedToMe: owedToMeCents / 100,
        pendingSpaceCount: pendingIds.length,
        singlePendingSpaceId: pendingIds.length === 1 ? pendingIds[0] : null,
        hasPending: owedByMeCents > 1 || owedToMeCents > 1
    };
}

export function summarizeSharedSpace(space, entries = [], currentUserUid = null, selectedCycle = null, selectedMonth = null) {
    const isSharedCard = space?.type === 'shared_card';
    const monthPrefix = (!isSharedCard && selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) ? selectedMonth : null;
    const scopedEntries = (isSharedCard && selectedCycle)
        ? entries.filter(e => e && resolveTransactionBillingCycle(e, space.closingDay) === selectedCycle)
        : monthPrefix
            ? entries.filter(e => e && String(e.date || '').startsWith(monthPrefix))
            : [...entries];
    scopedEntries.sort((a, b) => {
        const dc = String(b?.date || '').localeCompare(String(a?.date || ''));
        if (dc !== 0) return dc;
        return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
    });

    const memberMap = new Map();
    const rawMembers = space?.members || {};
    const activeMemberUids = Array.from(new Set(space?.memberUids || Object.keys(rawMembers)));
    activeMemberUids.forEach(uid => {
        if (!uid) return;
        const m = rawMembers[uid] || { uid, displayName: 'Membro', role: 'member' };
        memberMap.set(uid, { ...m, uid, isGuest: Boolean(m.isGuest || String(uid).startsWith('guest_')) });
    });

    // Preserva pagadores/participantes/destinatários históricos mesmo se saíram do grupo
    scopedEntries.forEach(e => {
        if (!e) return;
        if (e.paidByUid && !memberMap.has(e.paidByUid)) {
            memberMap.set(e.paidByUid, { uid: e.paidByUid, displayName: e.paidByName || 'Membro', role: 'member', isGuest: String(e.paidByUid).startsWith('guest_') });
        }
        if (e.recipientUid && !memberMap.has(e.recipientUid)) {
            memberMap.set(e.recipientUid, { uid: e.recipientUid, displayName: e.recipientName || 'Membro', role: 'member', isGuest: String(e.recipientUid).startsWith('guest_') });
        }
        if (Array.isArray(e.participantUids)) {
            e.participantUids.forEach(pUid => {
                if (pUid && !memberMap.has(pUid)) {
                    memberMap.set(pUid, { uid: pUid, displayName: 'Membro', role: 'member', isGuest: String(pUid).startsWith('guest_') });
                }
            });
        }
        if (e.customShares && typeof e.customShares === 'object') {
            Object.keys(e.customShares).forEach(sUid => {
                if (sUid && !memberMap.has(sUid)) {
                    memberMap.set(sUid, { uid: sUid, displayName: 'Membro', role: 'member', isGuest: String(sUid).startsWith('guest_') });
                }
            });
        }
    });

    const paidCents = new Map();
    const contributedCents = new Map();
    const shareCents = new Map();
    const sentCents = new Map();
    const receivedCents = new Map();
    const categoryCents = new Map();

    let totalExpensesCents = 0;
    let totalContributionsCents = 0;

    scopedEntries.forEach(e => {
        if (!e) return;
        const amtCents = Math.max(0, Math.round((Number(e.amount) || 0) * 100));
        if (amtCents <= 0) return;
        const kind = e.kind || 'expense';

        if (kind === 'contribution') {
            totalContributionsCents += amtCents;
            if (e.paidByUid) {
                contributedCents.set(e.paidByUid, (contributedCents.get(e.paidByUid) || 0) + amtCents);
            }
        } else if (kind === 'settlement') {
            if (!e.recipientUid || e.recipientUid === e.paidByUid) return;
            if (e.paidByUid) {
                sentCents.set(e.paidByUid, (sentCents.get(e.paidByUid) || 0) + amtCents);
            }
            receivedCents.set(e.recipientUid, (receivedCents.get(e.recipientUid) || 0) + amtCents);
        } else {
            totalExpensesCents += amtCents;
            if (e.paidByUid) {
                paidCents.set(e.paidByUid, (paidCents.get(e.paidByUid) || 0) + amtCents);
            }
            const catKey = String(e.category || 'outros').trim() || 'outros';
            categoryCents.set(catKey, (categoryCents.get(catKey) || 0) + amtCents);

            const shares = computeSharedExpenseSharesCents(e, amtCents, activeMemberUids);
            Object.entries(shares).forEach(([uid, share]) => {
                shareCents.set(uid, (shareCents.get(uid) || 0) + share);
            });
        }
    });

    // Fórmula de acerto líquido (paridade 1:1 com Android SharedSpaceCalculator):
    // (despesas pagas - sua cota) + acertos enviados - acertos recebidos.
    const memberBalances = Array.from(memberMap.values()).map(member => {
        const uid = member.uid;
        const paid = paidCents.get(uid) || 0;
        const contrib = contributedCents.get(uid) || 0;
        const share = shareCents.get(uid) || 0;
        const sent = sentCents.get(uid) || 0;
        const received = receivedCents.get(uid) || 0;
        const net = (paid - share) + sent - received;
        return {
            member,
            paidExpenses: paid / 100,
            contributed: contrib / 100,
            fairShare: share / 100,
            settlementsSent: sent / 100,
            settlementsReceived: received / 100,
            netBalance: net / 100
        };
    }).sort((a, b) => {
        const aMe = a.member.uid === currentUserUid ? 1 : 0;
        const bMe = b.member.uid === currentUserUid ? 1 : 0;
        if (bMe !== aMe) return bMe - aMe;
        const aPaid = a.paidExpenses + a.contributed;
        const bPaid = b.paidExpenses + b.contributed;
        if (bPaid !== aPaid) return bPaid - aPaid;
        return String(a.member.displayName || '').toLowerCase()
            .localeCompare(String(b.member.displayName || '').toLowerCase());
    });

    // Algoritmo guloso de acertos mínimos em centavos exatos
    const creditors = memberBalances
        .map(b => ({ member: b.member, cents: Math.round(b.netBalance * 100) }))
        .filter(b => b.cents > 0)
        .sort((a, b) => b.cents - a.cents);
    const debtors = memberBalances
        .map(b => ({ member: b.member, cents: Math.round(-b.netBalance * 100) }))
        .filter(b => b.cents > 0)
        .sort((a, b) => b.cents - a.cents);
    const settlements = [];
    let ci = 0;
    let di = 0;
    while (ci < creditors.length && di < debtors.length) {
        const transferCents = Math.min(creditors[ci].cents, debtors[di].cents);
        if (transferCents > 0) {
            settlements.push({
                from: debtors[di].member,
                to: creditors[ci].member,
                amount: transferCents / 100
            });
        }
        creditors[ci].cents -= transferCents;
        debtors[di].cents -= transferCents;
        if (creditors[ci].cents <= 0) ci++;
        if (debtors[di].cents <= 0) di++;
    }

    const categoryBreakdown = totalExpensesCents > 0
        ? Array.from(categoryCents.entries())
            .filter(([, c]) => c > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([categoryKey, cents]) => ({
                categoryKey,
                amount: cents / 100,
                fraction: Math.max(0, Math.min(1, cents / totalExpensesCents))
            }))
        : [];

    const hasCurrentUserLinkedPersonal = Boolean(
        currentUserUid && scopedEntries.some(e => Array.isArray(e?.linkedPersonalByUids) && e.linkedPersonalByUids.includes(currentUserUid))
    );

    const totalExpenses = totalExpensesCents / 100;
    const totalContributions = totalContributionsCents / 100;
    const myStats = memberBalances.find(b => b.member.uid === currentUserUid);
    return {
        scopedEntries,
        totalExpenses,
        totalContributions,
        poolBalance: round2(totalContributions - totalExpenses),
        memberBalances,
        settlements,
        categoryBreakdown,
        hasCurrentUserLinkedPersonal,
        myBalance: myStats?.netBalance || 0,
        myShareTotal: myStats?.fairShare || 0,
        myPaidTotal: round2((myStats?.paidExpenses || 0) + (myStats?.contributed || 0))
    };
}

function csvCell(raw) {
    const s = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
    return /[;,"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildPersonalCsv(transactions = [], accountsById = {}) {
    const lines = ['\uFEFFData;Descrição;Tipo;Categoria;Valor;Conta/Cartão;Status;Parcela'];
    [...transactions]
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
        .forEach(tx => {
            const signed = tx.type === 'income' ? Number(tx.amount) || 0 : -(Number(tx.amount) || 0);
            const accName = tx.accountId && accountsById[tx.accountId] ? accountsById[tx.accountId].name : '';
            const parcela = tx.installmentTotal > 1 ? `${tx.installmentCurrent || 1}/${tx.installmentTotal}` : '';
            lines.push([
                tx.date || '',
                csvCell(tx.description),
                tx.type === 'income' ? 'Receita' : 'Despesa',
                csvCell(CATEGORY_NAMES[tx.category] || tx.category || 'Outros'),
                signed.toFixed(2).replace('.', ','),
                csvCell(accName),
                tx.isPaid ? 'Pago' : 'Pendente',
                parcela
            ].join(';'));
        });
    return lines.join('\r\n');
}

export function buildSharedSpaceCsv(space, entries = [], summary) {
    const lines = [
        `\uFEFFGrupo;${csvCell(space.name)};Tipo;${csvCell(SHARED_SPACE_TYPE_LABELS[space.type] || space.type)}`,
        `Entradas;${summary.totalContributions.toFixed(2).replace('.', ',')};Saídas;${summary.totalExpenses.toFixed(2).replace('.', ',')};Saldo Final;${summary.poolBalance.toFixed(2).replace('.', ',')}`,
        '',
        'Membro;Pagou/Colocou;Sua Parte;Saldo'
    ];
    summary.memberBalances.forEach(m => {
        lines.push([
            csvCell(m.member.displayName),
            (m.paidExpenses + m.contributed).toFixed(2).replace('.', ','),
            m.fairShare.toFixed(2).replace('.', ','),
            m.netBalance.toFixed(2).replace('.', ',')
        ].join(';'));
    });
    if (summary.settlements.length > 0) {
        lines.push('', 'Acertos;Quem Paga;Quem Recebe;Valor');
        summary.settlements.forEach(s => {
            lines.push(['Acerto', csvCell(s.from.displayName), csvCell(s.to.displayName), s.amount.toFixed(2).replace('.', ',')].join(';'));
        });
    }
    lines.push('', 'Data;Descrição;Tipo;Pago por;Valor');
    [...entries]
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
        .forEach(e => {
            lines.push([
                e.date || '',
                csvCell(e.description),
                e.kind === 'contribution' ? 'Entrada' : e.kind === 'settlement' ? 'Acerto' : 'Despesa',
                csvCell(e.paidByName),
                (Number(e.amount) || 0).toFixed(2).replace('.', ',')
            ].join(';'));
        });
    return lines.join('\r\n');
}
