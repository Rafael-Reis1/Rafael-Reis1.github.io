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

export function computeBillingCycle(dateIso, closingDay) {
    const parts = String(dateIso || '').split('-').map(Number);
    if (parts.length < 3 || parts.some(Number.isNaN)) return '';
    const [y, m, d] = parts;
    const close = Math.max(1, Math.min(28, Number(closingDay) || 10));
    const baseYm = formatYm(y, m);
    return d >= close ? stepYearMonth(baseYm, 1) : baseYm;
}

export function computePortfolioSummary(accounts = [], investments = [], transactions = [], today = new Date()) {
    const todayYm = formatYm(today.getFullYear(), today.getMonth() + 1);
    const todayIso = `${todayYm}-${String(today.getDate()).padStart(2, '0')}`;

    const accountSummaries = accounts
        .filter(a => !a.archived)
        .map(acc => {
            const accTxs = transactions.filter(t => t.accountId === acc.id);
            if (acc.type === 'credit_card') {
                const openCycle = computeBillingCycle(todayIso, acc.closingDay);
                let openInvoice = 0;
                let usedLimit = 0;
                let futureCommitted = 0;
                accTxs.forEach(tx => {
                    if (tx.type !== 'expense' || tx.isPaid) return;
                    const amt = Number(tx.amount) || 0;
                    usedLimit += amt;
                    const cycle = tx.billingMonth || computeBillingCycle(tx.date, acc.closingDay);
                    if (cycle <= openCycle) openInvoice += amt;
                    else futureCommitted += amt;
                });
                const creditLimit = Number(acc.creditLimit) || 0;
                const availableLimit = creditLimit > 0 ? Math.max(0, creditLimit - usedLimit) : 0;
                return {
                    account: acc,
                    currentBalance: 0,
                    openInvoiceAmount: round2(openInvoice),
                    usedCreditLimit: round2(usedLimit),
                    futureCommittedAmount: round2(futureCommitted),
                    availableLimit: round2(availableLimit),
                    openInvoiceCycle: openCycle
                };
            }

            let delta = 0;
            accTxs.forEach(tx => {
                if (!tx.isPaid) return;
                const amt = Number(tx.amount) || 0;
                delta += tx.type === 'income' ? amt : -amt;
            });
            const currentBalance = round2((Number(acc.initialBalance) || 0) + delta);
            return {
                account: acc,
                currentBalance,
                openInvoiceAmount: 0,
                usedCreditLimit: 0,
                futureCommittedAmount: 0,
                availableLimit: 0,
                openInvoiceCycle: null
            };
        });

    const bankCashBalance = round2(
        accountSummaries
            .filter(s => s.account.type !== 'credit_card' && s.account.includeInTotalBalance !== false)
            .reduce((sum, s) => sum + s.currentBalance, 0)
    );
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
        totalOpenInvoices,
        totalCreditLimit,
        totalCreditUsed,
        totalInvestmentsCurrent,
        totalInvested,
        totalInvestmentReturn,
        netWorth: round2(bankCashBalance + totalInvestmentsCurrent)
    };
}

export function evaluateFinancialHealth(
    transactions = [],
    accounts = [],
    investments = [],
    budgetTargetPct = 80,
    selectedYm = null,
    today = new Date()
) {
    const ym = selectedYm || formatYm(today.getFullYear(), today.getMonth() + 1);
    const cleanPct = Math.max(10, Math.min(100, Number(budgetTargetPct) || 80));
    const portfolio = computePortfolioSummary(accounts, investments, transactions, today);

    const monthTxs = transactions.filter(t => String(t.date || '').startsWith(ym));
    const income = round2(monthTxs.filter(t => t.type === 'income').reduce((s, t) => s + (Number(t.amount) || 0), 0));
    const expense = round2(monthTxs.filter(t => t.type === 'expense').reduce((s, t) => s + (Number(t.amount) || 0), 0));
    const budgetLimit = income > 0 ? round2(income * (cleanPct / 100)) : 0;

    // 1. Ritmo da meta (30%)
    let budgetScore = 72;
    let budgetDetail = 'Cadastre receitas para calibrar sua meta.';
    if (budgetLimit > 0) {
        const ratio = expense / budgetLimit;
        budgetScore = ratio <= 0.85 ? 95 : ratio <= 1.0 ? 78 : ratio <= 1.2 ? 48 : 22;
        budgetDetail = `${Math.round(ratio * 100)}% da meta (${cleanPct}% da renda)`;
    }

    // 2. Pressão nos cartões (30%)
    let creditScore = 88;
    let creditDetail = 'Sem cartões pressionando o limite.';
    if (portfolio.totalCreditLimit > 0) {
        const utilPct = Math.round((portfolio.totalCreditUsed / portfolio.totalCreditLimit) * 100);
        creditScore = utilPct <= 30 ? 96 : utilPct <= 55 ? 78 : utilPct <= 75 ? 52 : 25;
        creditDetail = `${utilPct}% do limite total em uso`;
    }

    // 3. Margem do mês (20%)
    let marginScore = 65;
    let marginDetail = 'Sem entradas registradas neste mês.';
    if (income > 0) {
        const savePct = Math.round(((income - expense) / income) * 100);
        marginScore = savePct >= 25 ? 96 : savePct >= 10 ? 78 : savePct >= 0 ? 55 : 22;
        marginDetail = savePct >= 0 ? `Sobra estimada de ${savePct}%` : `Déficit de ${Math.abs(savePct)}%`;
    }

    // 4. Fôlego e contas em dia (20%)
    const todayIso = `${formatYm(today.getFullYear(), today.getMonth() + 1)}-${String(today.getDate()).padStart(2, '0')}`;
    const overdueCount = transactions.filter(t => t.type === 'expense' && !t.isPaid && t.paymentMethod !== 'credit_card' && String(t.date || '') < todayIso).length;
    const buffer = Math.max(0, portfolio.bankCashBalance) + Math.max(0, portfolio.totalInvestmentsCurrent);
    let bufferScore = overdueCount === 0 ? 85 : Math.max(25, 80 - overdueCount * 18);
    if (buffer > 0 && expense > 0 && buffer >= expense * 3 && overdueCount === 0) bufferScore = 96;
    const bufferDetail = overdueCount > 0 ? `${overdueCount} conta(s) em atraso` : 'Contas em dia';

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
            { title: 'Contas e reserva', score: bufferScore, weight: 20, detail: bufferDetail }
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

export function summarizeSharedSpace(space, entries = [], currentUserUid = null) {
    const memberMap = space?.members || {};
    const orderedMembers = (space?.memberUids || Object.keys(memberMap))
        .map(uid => memberMap[uid] || { uid, displayName: 'Membro', role: 'member' });

    const stats = {};
    orderedMembers.forEach(m => {
        stats[m.uid] = {
            member: m,
            paidExpenses: 0,
            contributed: 0,
            fairShare: 0,
            settlementsSent: 0,
            settlementsReceived: 0,
            netBalance: 0
        };
    });

    let totalExpenses = 0;
    let totalContributions = 0;

    entries.forEach(e => {
        const amt = Math.max(0, Number(e.amount) || 0);
        if (amt <= 0) return;
        const kind = e.kind || 'expense';

        if (kind === 'contribution') {
            totalContributions += amt;
            if (stats[e.paidByUid]) stats[e.paidByUid].contributed += amt;
        } else if (kind === 'settlement') {
            if (stats[e.paidByUid]) stats[e.paidByUid].settlementsSent += amt;
            if (e.recipientUid && stats[e.recipientUid]) stats[e.recipientUid].settlementsReceived += amt;
        } else {
            totalExpenses += amt;
            if (stats[e.paidByUid]) stats[e.paidByUid].paidExpenses += amt;
            const participants = (e.participantUids && e.participantUids.length > 0)
                ? e.participantUids.filter(uid => stats[uid])
                : orderedMembers.map(m => m.uid);
            if (participants.length > 0) {
                const totalCents = Math.round(amt * 100);
                const baseCents = Math.floor(totalCents / participants.length);
                let rem = totalCents - baseCents * participants.length;
                participants.forEach(uid => {
                    const shareCents = baseCents + (rem > 0 ? 1 : 0);
                    if (rem > 0) rem--;
                    stats[uid].fairShare += shareCents / 100;
                });
            }
        }
    });

    const memberBalances = orderedMembers.map(m => {
        const s = stats[m.uid];
        const net = round2(
            (s.paidExpenses + s.contributed + s.settlementsSent) -
            (s.fairShare + s.settlementsReceived)
        );
        return {
            ...s,
            paidExpenses: round2(s.paidExpenses),
            contributed: round2(s.contributed),
            fairShare: round2(s.fairShare),
            netBalance: net
        };
    });

    // Algoritmo guloso de acertos mínimos
    const creditors = memberBalances.filter(b => b.netBalance > 0.01).map(b => ({ member: b.member, rem: b.netBalance })).sort((a, b) => b.rem - a.rem);
    const debtors = memberBalances.filter(b => b.netBalance < -0.01).map(b => ({ member: b.member, rem: -b.netBalance })).sort((a, b) => b.rem - a.rem);
    const settlements = [];
    let ci = 0;
    let di = 0;
    while (ci < creditors.length && di < debtors.length) {
        const amt = round2(Math.min(creditors[ci].rem, debtors[di].rem));
        if (amt > 0.01) {
            settlements.push({ from: debtors[di].member, to: creditors[ci].member, amount: amt });
        }
        creditors[ci].rem = round2(creditors[ci].rem - amt);
        debtors[di].rem = round2(debtors[di].rem - amt);
        if (creditors[ci].rem <= 0.01) ci++;
        if (debtors[di].rem <= 0.01) di++;
    }

    const myStats = memberBalances.find(b => b.member.uid === currentUserUid);
    return {
        totalExpenses: round2(totalExpenses),
        totalContributions: round2(totalContributions),
        poolBalance: round2(totalContributions - totalExpenses),
        memberBalances,
        settlements,
        myBalance: myStats?.netBalance || 0,
        myShareTotal: myStats?.fairShare || 0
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
