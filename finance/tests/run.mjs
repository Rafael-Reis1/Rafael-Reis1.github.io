/**
 * Testes de regressão do Finance Manager.
 * Executar com: node finance/tests/run.mjs
 */
import assert from 'node:assert/strict';

import { FinanceManager } from '../js/store/financeManager.js';
import { HubView } from '../js/ui/hubView.js';
import { StatsView } from '../js/ui/statsView.js';
import { formatBrlInput, formatBrlNumber, toDateString } from '../js/utils/helpers.js';
import {
    buildPersonalCsv,
    buildSharedChargeMessage,
    buildSharedSpaceCsv,
    computeCardInvoices,
    computeCashFlowForecast,
    computePortfolioSummary,
    computeSharedPendingOverview,
    evaluateCategoryBudgets,
    evaluateFinancialHealth,
    extractInviteCode,
    isTransactionOverdue,
    summarizeSavingsGoals,
    summarizeSharedSpace
} from '../js/domain/planningDomain.js';

let passed = 0;
let failed = 0;

const test = async (name, fn) => {
    try {
        await fn();
        passed++;
        console.log(`  \u2713 ${name}`);
    } catch (error) {
        failed++;
        console.error(`  \u2717 ${name}`);
        console.error(`      ${error.message}`);
    }
};

const round2 = (value) => Math.round(value * 100) / 100;

console.log('\n\uD83D\uDCB0 Finance Manager \u2014 testes\n');

await test('_parseAmount entende formato brasileiro e decimal simples', () => {
    const fm = new FinanceManager();

    assert.equal(fm._parseAmount('1.234,56'), 1234.56);
    assert.equal(fm._parseAmount('1234.56'), 1234.56);
    assert.equal(fm._parseAmount('R$ 10,50'), 10.5);
    assert.equal(fm._parseAmount(42), 42);
    assert.ok(Number.isNaN(fm._parseAmount('abc')));

    assert.equal(formatBrlInput('123456'), '1.234,56');
    assert.equal(formatBrlInput('5'), '0,05');
    assert.equal(formatBrlInput(''), '');
    assert.equal(formatBrlInput('-15000', { allowNegative: true }), '-150,00');
    assert.equal(formatBrlInput('-15000', { allowNegative: false }), '150,00');
    assert.equal(formatBrlNumber(1234.5), '1.234,50');
    assert.equal(formatBrlNumber(null), '');
});

await test('_sanitizeImportedTransaction valida e normaliza', () => {
    const fm = new FinanceManager();

    const valid = fm._sanitizeImportedTransaction({
        description: '  Mercado  ',
        amount: '1.234,56',
        date: '2026-02-10',
        type: 'expense',
        category: 'alimentacao',
        isPaid: true
    });

    assert.equal(valid.description, 'Mercado');
    assert.equal(valid.amount, 1234.56);
    assert.equal(valid.date, '2026-02-10');
    assert.equal(valid.isPaid, true);
    assert.ok(valid.id);

    assert.equal(fm._sanitizeImportedTransaction({ amount: 10, date: '2026-02-10', type: 'expense' }), null);
    assert.equal(fm._sanitizeImportedTransaction({ description: 'X', amount: 0, date: '2026-02-10', type: 'expense' }), null);
    assert.equal(fm._sanitizeImportedTransaction({ description: 'X', amount: 10, date: '2026-13-40', type: 'expense' }), null);
    assert.equal(fm._sanitizeImportedTransaction({ description: 'X', amount: 10, date: '2026-02-10', type: 'outro' }), null);
});

await test('_sanitizeImportedTransaction descarta ids com barra e aplica categoria padrão', () => {
    const fm = new FinanceManager();

    const transaction = fm._sanitizeImportedTransaction({
        id: '../malicioso',
        description: 'Sem categoria',
        amount: '10,00',
        date: '2026-02-10',
        type: 'income'
    });

    assert.ok(!transaction.id.includes('/'));
    assert.equal(transaction.category, 'outros_receita');
});

await test('_sanitizeImportedSubscription valida dia e valor', () => {
    const fm = new FinanceManager();

    const valid = fm._sanitizeImportedSubscription({
        name: 'Streaming', amount: '29,90', day: 10, type: 'expense'
    });

    assert.equal(valid.name, 'Streaming');
    assert.equal(valid.amount, 29.9);
    assert.equal(valid.day, 10);
    assert.equal(valid.active, true);

    assert.equal(fm._sanitizeImportedSubscription({ name: 'X', amount: 10, day: 32 }), null);
    assert.equal(fm._sanitizeImportedSubscription({ name: 'X', amount: 0, day: 10 }), null);
});

await test('parcelamento divide o valor, ajusta o arredondamento e mantém o total', () => {
    const fm = new FinanceManager();

    fm.add({
        description: 'Compra parcelada',
        amount: 1000,
        date: '2026-01-31',
        type: 'expense',
        category: 'compras',
        installments: 3
    });

    assert.equal(fm.transactions.length, 3);
    assert.deepEqual(
        fm.transactions.map(t => t.date),
        ['2026-01-31', '2026-02-28', '2026-03-31']
    );
    assert.equal(round2(fm.transactions.reduce((sum, t) => sum + t.amount, 0)), 1000);
    assert.equal(fm.transactions[0].installmentCurrent, 1);
    assert.equal(fm.transactions[2].installmentTotal, 3);
    assert.ok(fm.transactions[0].groupId);
    assert.equal(fm.transactions[0].groupId, fm.transactions[1].groupId);
});

await test('parcelamento distribui a sobra dos centavos na primeira parcela', () => {
    const fm = new FinanceManager();

    fm.add({
        description: 'Três vezes',
        amount: 100,
        date: '2026-03-10',
        type: 'expense',
        category: 'compras',
        installments: 3
    });

    assert.deepEqual(fm.transactions.map(t => t.amount), [33.34, 33.33, 33.33]);
    assert.equal(round2(fm.transactions.reduce((sum, t) => sum + t.amount, 0)), 100);
});

await test('deleteSeries("future") remove as próximas e renumera as restantes', () => {
    const fm = new FinanceManager();
    fm.transactions = [
        { id: 'a', description: 'Curso (1/3)', date: '2026-01-05', amount: 100, groupId: 'g1', installmentCurrent: 1, installmentTotal: 3 },
        { id: 'b', description: 'Curso (2/3)', date: '2026-02-05', amount: 100, groupId: 'g1', installmentCurrent: 2, installmentTotal: 3 },
        { id: 'c', description: 'Curso (3/3)', date: '2026-03-05', amount: 100, groupId: 'g1', installmentCurrent: 3, installmentTotal: 3 }
    ];

    const success = fm.deleteSeries('g1', 'future', '2026-02-01');

    assert.equal(success, true);
    assert.equal(fm.transactions.length, 1);
    assert.equal(fm.transactions[0].id, 'a');
    assert.equal(fm.transactions[0].description, 'Curso (1/1)');
    assert.equal(fm.transactions[0].installmentTotal, 1);
});

await test('getFilteredView soma receitas, despesas e vencidas', () => {
    const fm = new FinanceManager();
    const today = toDateString(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    fm.transactions = [
        { id: '1', description: 'Salário', amount: 200, date: today, type: 'income', category: 'salario', isPaid: true },
        { id: '2', description: 'Mercado', amount: 100, date: today, type: 'expense', category: 'alimentacao', isPaid: true },
        { id: '3', description: 'Conta atrasada', amount: 50, date: toDateString(yesterday), type: 'expense', category: 'moradia', isPaid: false }
    ];

    const view = fm.getFilteredView({});

    assert.equal(view.summary.income, 200);
    assert.equal(view.summary.expense, 150);
    assert.equal(view.summary.balance, 50);
    assert.equal(view.summary.overdueExpenses, 50);
    assert.equal(view.visible.length, 3);
});

await test('getBalance ignora despesa vencida ainda não paga', () => {
    const fm = new FinanceManager();
    const today = toDateString(new Date());
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    fm.transactions = [
        { id: '1', description: 'Entrada', amount: 200, date: today, type: 'income', category: 'salario', isPaid: true },
        { id: '2', description: 'Paga', amount: 100, date: today, type: 'expense', category: 'alimentacao', isPaid: true },
        { id: '3', description: 'Atrasada', amount: 50, date: toDateString(yesterday), type: 'expense', category: 'moradia', isPaid: false }
    ];

    assert.equal(fm.getBalance(), 100);
});

await test('import (replace) grava, conta e reporta inválidos', async () => {
    const fm = new FinanceManager();

    const result = await fm.import({
        transactions: [
            { description: 'Válida', amount: '10,00', date: '2026-01-10', type: 'expense' },
            { description: 'Também válida', amount: '20,00', date: '2026-01-11', type: 'income' },
            { description: '', amount: '30,00', date: '2026-01-12', type: 'expense' }
        ]
    }, true);

    assert.equal(result.imported, 2);
    assert.equal(result.skipped, 1);
    assert.equal(result.total, 2);
    assert.equal(fm.transactions.length, 2);
});

await test('import (merge) não duplica ids existentes', async () => {
    const fm = new FinanceManager();
    fm.transactions = [{ id: 'fixo', description: 'Já existe', amount: 5, date: '2026-01-01', type: 'expense', category: 'outros' }];

    const result = await fm.import({
        transactions: [
            { id: 'fixo', description: 'Já existe', amount: 5, date: '2026-01-01', type: 'expense' },
            { id: 'novo', description: 'Nova', amount: 7, date: '2026-01-02', type: 'expense' }
        ]
    }, false);

    assert.equal(result.imported, 1);
    assert.equal(fm.transactions.length, 2);
});

await test('export inclui versão, configurações e transações', async () => {
    const fm = new FinanceManager();
    fm.transactions = [{ id: '1', description: 'X', amount: 10, date: '2026-01-01', type: 'expense' }];

    const data = await fm.export();

    assert.equal(data.version, '1.2');
    assert.equal(data.transactions.length, 1);
    assert.deepEqual(data.subscriptions, []);
    assert.equal(data.settings.budgetTargetPct, 80);
});

await test('clear() zera transações, assinaturas e configurações', () => {
    const fm = new FinanceManager();
    fm.transactions = [{ id: '1' }];
    fm.subscriptions = [{ id: 's1' }];
    fm.settings = { emailNotifications: false, budgetTargetPct: 30 };

    fm.clear();

    assert.deepEqual(fm.transactions, []);
    assert.deepEqual(fm.subscriptions, []);
    assert.equal(fm.settings.budgetTargetPct, 80);
    assert.equal(fm.settings.emailNotifications, true);
});

await test('assinaturas geram os meses pulados (backfill)', () => {
    const fm = new FinanceManager();
    const sub = {
        id: 's1', name: 'Streaming', amount: 29.9, day: 10,
        type: 'expense', category: 'lazer', active: true,
        lastGenerated: '2026-01'
    };

    const { transactions, lastGenerated } = fm.buildMissingSubscriptionCharges(
        sub, [], new Date(2026, 3, 15)
    );

    assert.equal(transactions.length, 3);
    assert.deepEqual(transactions.map(t => t.date), ['2026-02-10', '2026-03-10', '2026-04-10']);
    assert.equal(lastGenerated, '2026-04');
    assert.ok(transactions.every(t => t.isPaid === false && t.subscriptionId === 's1' && t.isRecurring === true));
});

await test('backfill não duplica mês que já tem lançamento da assinatura', () => {
    const fm = new FinanceManager();
    const sub = {
        id: 's1', name: 'Streaming', amount: 29.9, day: 10,
        type: 'expense', category: 'lazer', active: true,
        lastGenerated: '2026-01'
    };

    const existing = [{ id: 'x', subscriptionId: 's1', date: '2026-03-10' }];
    const { transactions } = fm.buildMissingSubscriptionCharges(sub, existing, new Date(2026, 3, 15));

    assert.deepEqual(transactions.map(t => t.date), ['2026-02-10', '2026-04-10']);
});

await test('backfill ajusta o dia para o último dia do mês', () => {
    const fm = new FinanceManager();
    const sub = {
        id: 's1', name: 'Aluguel', amount: 1500, day: 31,
        type: 'expense', category: 'moradia', active: true,
        lastGenerated: '2026-01'
    };

    const { transactions } = fm.buildMissingSubscriptionCharges(sub, [], new Date(2026, 1, 15));

    assert.deepEqual(transactions.map(t => t.date), ['2026-02-28']);
});

await test('backfill é limitado a 24 meses', () => {
    const fm = new FinanceManager();
    const sub = {
        id: 's1', name: 'Antiga', amount: 10, day: 5,
        type: 'expense', category: 'outros', active: true,
        lastGenerated: '2020-01'
    };

    const { transactions, lastGenerated } = fm.buildMissingSubscriptionCharges(sub, [], new Date(2026, 1, 15));

    assert.equal(transactions.length, 24);
    assert.equal(transactions[0].date.slice(0, 7), '2024-03');
    assert.equal(transactions[transactions.length - 1].date.slice(0, 7), '2026-02');
    assert.equal(lastGenerated, '2026-02');
});

await test('backfill usa a data de criação quando não há lastGenerated', () => {
    const fm = new FinanceManager();
    const sub = {
        id: 's1', name: 'Legado', amount: 20, day: 15,
        type: 'expense', category: 'outros', active: true,
        lastGenerated: '',
        createdAt: '2025-12-15T12:00:00.000Z'
    };

    const { transactions } = fm.buildMissingSubscriptionCharges(sub, [], new Date(2026, 1, 20));

    assert.deepEqual(transactions.map(t => t.date), ['2025-12-15', '2026-01-15', '2026-02-15']);
});

await test('backfill não gera meses futuros e ignora assinatura inativa', () => {
    const fm = new FinanceManager();
    const future = {
        id: 's1', name: 'Futuro', amount: 20, day: 5,
        type: 'expense', category: 'outros', active: true,
        lastGenerated: '2026-12'
    };
    const inactive = {
        id: 's2', name: 'Cancelada', amount: 20, day: 5,
        type: 'expense', category: 'outros', active: false,
        lastGenerated: '2025-01'
    };

    const futureResult = fm.buildMissingSubscriptionCharges(future, [], new Date(2026, 1, 15));
    const inactiveResult = fm.buildMissingSubscriptionCharges(inactive, [], new Date(2026, 1, 15));

    assert.equal(futureResult.transactions.length, 0);
    assert.equal(futureResult.lastGenerated, '2026-02');
    assert.equal(inactiveResult.transactions.length, 0);
    assert.equal(inactiveResult.lastGenerated, null);
});

await test('StatsView formata valores e datas sem depender do DOM', () => {
    const view = Object.create(StatsView.prototype);

    assert.ok(view.formatCurrency(1234.5).includes('1.234,50'));
    assert.equal(view.formatDateBR('2026-02-10'), '10/02/2026');
    assert.equal(view.getMonthName(0), 'Janeiro');
    assert.equal(view.escapeHtml('<b>'), '&lt;b&gt;');
});

await test('StatsView usa a meta do manager e cai no padrão 80 sem dados', () => {
    const view = Object.create(StatsView.prototype);
    view.fm = { getBudgetTargetPct: () => 65 };

    assert.equal(view.getBudgetTargetPct(), 65);
    assert.equal(Object.create(StatsView.prototype).getBudgetTargetPct(), 80);
});

await test('computePortfolioSummary calcula contas, faturas de cartão e patrimônio', () => {
    const accounts = [
        { id: 'bank1', name: 'Conta Nu', type: 'checking', initialBalance: 1000, includeInTotalBalance: true },
        { id: 'card1', name: 'Cartão Nu', type: 'credit_card', creditLimit: 5000, closingDay: 12, dueDay: 19 }
    ];
    const investments = [{ id: 'inv1', name: 'CDB', investedAmount: 2000, currentAmount: 2250 }];
    const txs = [
        { id: 't1', accountId: 'bank1', type: 'income', amount: 500, isPaid: true, date: '2026-12-05' },
        { id: 't2', accountId: 'card1', type: 'expense', amount: 300, isPaid: false, date: '2026-12-10', billingMonth: '2026-12' },
        { id: 't3', accountId: 'card1', type: 'expense', amount: 400, isPaid: false, date: '2026-12-20', billingMonth: '2027-01' }
    ];
    const summary = computePortfolioSummary(accounts, investments, txs, new Date(2026, 11, 10));
    assert.equal(summary.bankCashBalance, 1500);
    assert.equal(summary.totalOpenInvoices, 300);
    assert.equal(summary.totalCreditUsed, 700);
    assert.equal(summary.netWorth, 3750);
    assert.equal(summary.totalInvestmentReturn, 250);
});

await test('computeCashFlowForecast projeta 6 meses sem duplicar fixas já lançadas', () => {
    const subs = [
        { id: 's_sal', name: 'Salário', amount: 4000, day: 5, type: 'income', active: true },
        { id: 's_alug', name: 'Aluguel', amount: 1500, day: 10, type: 'expense', active: true }
    ];
    const txs = [
        { id: 't1', description: 'Aluguel', amount: 1500, date: '2027-01-10', type: 'expense', subscriptionId: 's_alug' },
        { id: 't2', description: 'TV (2/4)', amount: 500, date: '2027-01-15', type: 'expense' }
    ];
    const forecast = computeCashFlowForecast(txs, subs, '2026-12', 6);
    assert.equal(forecast.months.length, 6);
    assert.equal(forecast.months[0].totalCommitted, 2000);
    assert.equal(forecast.months[0].projectedFree, 2000);
    assert.equal(forecast.months[1].totalCommitted, 1500);
});

await test('evaluateCategoryBudgets e summarizeSavingsGoals calculam status corretamente', () => {
    const txs = [
        { id: '1', category: 'alimentacao', type: 'expense', amount: 850, date: '2026-12-08' },
        { id: '2', category: 'lazer', type: 'expense', amount: 250, date: '2026-12-09' }
    ];
    const budgets = evaluateCategoryBudgets(txs, { alimentacao: 800, lazer: 300 }, '2026-12');
    assert.equal(budgets[0].categoryKey, 'alimentacao');
    assert.equal(budgets[0].status, 'exceeded');
    assert.equal(budgets[1].status, 'warning');

    const goals = summarizeSavingsGoals([
        { id: 'g1', name: 'Viagem', targetAmount: 6000, currentAmount: 1500, targetDate: '2027-06-27' }
    ], new Date(2026, 11, 27));
    assert.equal(goals[0].progressPct, 25);
    assert.equal(goals[0].remainingAmount, 4500);
    assert.ok(goals[0].recommendedMonthlyDeposit > 600);
});

await test('summarizeSharedSpace e CSVs geram rateio mínimo e formato PT-BR', () => {
    const space = {
        id: 'sp1',
        name: 'Churrasco',
        type: 'pool_event',
        memberUids: ['u1', 'u2'],
        members: {
            u1: { uid: 'u1', displayName: 'Rafael' },
            u2: { uid: 'u2', displayName: 'Ana' }
        }
    };
    const entries = [
        { id: 'e1', kind: 'expense', description: 'Carne', amount: 200, date: '2026-12-20', paidByUid: 'u1', paidByName: 'Rafael', participantUids: ['u1', 'u2'] },
        { id: 'e2', kind: 'contribution', description: 'Caixa', amount: 300, date: '2026-12-19', paidByUid: 'u1', paidByName: 'Rafael' }
    ];
    const summary = summarizeSharedSpace(space, entries, 'u1');
    assert.equal(summary.totalContributions, 300);
    assert.equal(summary.totalExpenses, 200);
    assert.equal(summary.poolBalance, 100);
    // Paridade 1:1 com Android: contribution fica no poolBalance e não distorce o netBalance do rateio
    assert.equal(summary.myBalance, 100);
    assert.equal(round2(summary.memberBalances.reduce((s, m) => s + m.netBalance, 0)), 0);
    assert.equal(summary.settlements.length, 1);
    assert.equal(summary.settlements[0].from.uid, 'u2');
    assert.equal(summary.settlements[0].to.uid, 'u1');
    assert.equal(summary.settlements[0].amount, 100);

    // Cartão compartilhado com filtro de fatura + acerto de ciclo anterior sem vazar para o próximo mês
    const cardSpace = {
        id: 'sp_card',
        name: 'Cartão Casal',
        type: 'shared_card',
        closingDay: 12,
        memberUids: ['u1', 'u2'],
        members: space.members
    };
    const cardEntries = [
        { id: 'c1', kind: 'expense', description: 'Mercado', amount: 400, date: '2026-12-10', paidByUid: 'u1', participantUids: ['u1', 'u2'] },
        { id: 'c2', kind: 'expense', description: 'Restaurante', amount: 250, date: '2026-12-15', paidByUid: 'u2', participantUids: ['u1', 'u2'] },
        { id: 's1', kind: 'settlement', description: 'Acerto', amount: 200, date: '2027-01-01', paidByUid: 'u2', recipientUid: 'u1', billingMonth: '2026-12' }
    ];
    const decCard = summarizeSharedSpace(cardSpace, cardEntries, 'u1', '2026-12');
    assert.equal(decCard.totalExpenses, 400);
    assert.equal(decCard.myBalance, 0);
    assert.equal(decCard.settlements.length, 0);
    const janCard = summarizeSharedSpace(cardSpace, cardEntries, 'u1', '2027-01');
    assert.equal(janCard.totalExpenses, 250);
    assert.equal(janCard.myBalance, -125);

    // Divisão personalizada (valores exatos + %) + filtro mensal + pendências + convite/cobrança
    const casaSpace = {
        id: 'sp_casa',
        name: 'Casa',
        type: 'joint_account',
        memberUids: ['u1', 'u2', 'guest_1'],
        members: {
            u1: { uid: 'u1', displayName: 'Rafael', pixKey: 'rafael@pix.com' },
            u2: { uid: 'u2', displayName: 'Ana' },
            guest_1: { uid: 'guest_1', displayName: 'Pedro', isGuest: true }
        }
    };
    const casaEntries = [
        {
            id: 'x1', kind: 'expense', description: 'Jantar', amount: 100, date: '2027-01-05',
            category: 'alimentacao', paidByUid: 'u1', participantUids: ['u1', 'u2'],
            splitMode: 'exact', customShares: { u1: 70, u2: 30 }, linkedPersonalByUids: ['u1']
        },
        {
            id: 'x2', kind: 'expense', description: 'Internet', amount: 200, date: '2027-01-10',
            category: 'moradia', paidByUid: 'u2', participantUids: ['u1', 'guest_1'],
            splitMode: 'percent', customShares: { u1: 60, guest_1: 40 }
        },
        {
            id: 'x3', kind: 'expense', description: 'Luz Dez', amount: 150, date: '2026-12-10',
            category: 'moradia', paidByUid: 'u1'
        }
    ];
    const janCasa = summarizeSharedSpace(casaSpace, casaEntries, 'u1', null, '2027-01');
    assert.equal(janCasa.scopedEntries.length, 2);
    assert.equal(janCasa.myBalance, -90);
    assert.equal(round2(janCasa.memberBalances.reduce((s, m) => s + m.netBalance, 0)), 0);
    assert.equal(janCasa.hasCurrentUserLinkedPersonal, true);
    assert.equal(janCasa.categoryBreakdown.length, 2);
    assert.equal(janCasa.categoryBreakdown[0].categoryKey, 'moradia');

    const pending = computeSharedPendingOverview([casaSpace], { sp_casa: casaEntries.slice(0, 2) }, 'u1', new Date(2027, 0, 15));
    assert.equal(pending.hasPending, true);
    assert.equal(pending.totalOwedByMe, 90);
    assert.equal(pending.singlePendingSpaceId, 'sp_casa');
    assert.equal(extractInviteCode('https://rafael-reis1.github.io/finance/?join=FIN-8K4P9X'), '8K4P9X');
    assert.ok(buildSharedChargeMessage({ spaceName: 'Casa', debtorName: 'Pedro', amount: 80, receiverPixKey: 'rafael@pix.com' }).includes('rafael@pix.com'));

    // Smoke test de renderização do detalhe do grupo no HubView (sem DOM)
    const hub = Object.create(HubView.prototype);
    hub.fm = {
        currentUid: () => 'u1',
        sharedSpaces: [casaSpace],
        sharedEntriesBySpaceId: { sp_casa: casaEntries },
        accounts: [{ id: 'a1', name: 'Nubank', type: 'checking' }]
    };
    hub.selectedGroupId = 'sp_casa';
    hub.selectedGroupCycle = null;
    hub.selectedGroupMonth = null;
    hub.groupKindFilter = 'all';
    hub.showGroupInvitePanel = true;
    hub.editingGroupMemberUid = null;
    hub.editingGroupEntryId = 'x1';
    hub.settlingSuggestion = null;
    const html = hub._renderGroupsTab();
    assert.ok(html.includes('Casa') && html.includes('Alimentação') && html.includes('Salvar alterações'));

    const health = evaluateFinancialHealth([], [], [], 80, '2026-12');
    assert.ok(health.score >= 0 && health.score <= 100);

    const personalCsv = buildPersonalCsv([{ date: '2026-12-20', description: 'Café', type: 'expense', category: 'alimentacao', amount: 15.5, isPaid: true }]);
    assert.ok(personalCsv.includes('Café') && personalCsv.includes('-15,50'));
    const groupCsv = buildSharedSpaceCsv(space, entries, summary);
    assert.ok(groupCsv.includes('Churrasco') && groupCsv.includes('Quem Paga'));
});

await test('isTransactionOverdue e getFilteredView respeitam vencimento da fatura do cartão', () => {
    const card = { id: 'c1', name: 'Nubank', type: 'credit_card', creditLimit: 6000, closingDay: 25, dueDay: 5 };
    const cardTxOpen = { id: 't1', description: 'Mercado', amount: 150, type: 'expense', category: 'alimentacao', date: '2026-12-20', isPaid: false, accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2027-01' };
    const cardTxPastDue = { id: 't2', description: 'Antiga', amount: 80, type: 'expense', category: 'alimentacao', date: '2026-11-10', isPaid: false, accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2026-11' };

    const today = new Date(2026, 11, 27);
    assert.equal(isTransactionOverdue(cardTxOpen, card, today), false);
    assert.equal(isTransactionOverdue(cardTxPastDue, card, today), true);

    const fm = new FinanceManager();
    fm.accounts = [card];
    fm.transactions = [cardTxOpen];
    const view = fm.getFilteredView({});
    assert.equal(view.summary.overdueExpenses, 0);
    assert.equal(view.summary.futureExpenses, 0);
});

await test('evaluateFinancialHealth tem paridade 1:1 com FinancialHealthCalculator do Android', () => {
    const accounts = [
        { id: 'b1', name: 'Nubank', type: 'checking', initialBalance: 1021.64, includeInTotalBalance: true },
        { id: 'vr', name: 'Big Card', type: 'benefit', initialBalance: 0, includeInTotalBalance: false },
        { id: 'c1', name: 'Cartão', type: 'credit_card', creditLimit: 10000, closingDay: 28, dueDay: 5 }
    ];
    const txs = [
        { id: 't1', accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2027-01', type: 'expense', amount: 2159.58, isPaid: false, date: '2026-12-22', category: 'alimentacao' },
        { id: 't2', accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2027-02', type: 'expense', amount: 4600, isPaid: false, date: '2027-01-22', category: 'compras' }
    ];
    const today = new Date(2026, 11, 27);
    const health = evaluateFinancialHealth(txs, accounts, [], 80, '2026-12', today);
    // Pilares Android: budget=60 (sem entradas c/ gasto), margin=55, buffer=80 (reserva 1021.64 / 2159.58 = 0.473 -> 65+14.6=80)
    assert.equal(health.pillars[0].score, 60);
    assert.equal(health.pillars[2].score, 55);
    assert.equal(health.pillars[3].score, 80);
    assert.equal(health.band, 'Em atenção');
    assert.equal(health.score, 61);
});

await test('computeCardInvoices, setInvoicePaid e abatimento de estornos batem com o Android', async () => {
    const card = { id: 'c1', name: 'Nubank', type: 'credit_card', creditLimit: 5000, closingDay: 12, dueDay: 19 };
    const fm = new FinanceManager();
    fm.accounts = [card];
    fm.transactions = [
        { id: 't1', accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2026-12', type: 'expense', amount: 400, isPaid: false, date: '2026-12-05', description: 'Compra Dez' },
        { id: 't2', accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2026-12', type: 'income', amount: 50, isPaid: false, date: '2026-12-08', description: 'Estorno' },
        { id: 't3', accountId: 'c1', paymentMethod: 'credit_card', billingMonth: '2027-01', type: 'expense', amount: 250, isPaid: false, date: '2026-12-20', description: 'Compra Jan' }
    ];

    const today = new Date(2026, 11, 29); // 29/12/2026 -> ciclo aberto = 2027-01, fatura 2026-12 venceu dia 19/12
    const invoices = computeCardInvoices(card, fm.transactions, today);
    assert.equal(invoices.length, 2);
    assert.equal(invoices[0].cycleKey, '2026-12');
    assert.equal(invoices[0].status, 'closed_unpaid');
    assert.equal(invoices[0].isOverdue, true);
    assert.equal(invoices[0].netTotal, 350);
    assert.equal(invoices[0].openAmount, 350);

    assert.equal(invoices[1].cycleKey, '2027-01');
    assert.equal(invoices[1].status, 'open');
    assert.equal(invoices[1].isOverdue, false);
    assert.equal(invoices[1].openAmount, 250);

    await fm.setInvoicePaid(invoices[0].openTransactionIds, true);
    const afterPay = computeCardInvoices(card, fm.transactions, today);
    assert.equal(afterPay[0].status, 'paid');
    assert.equal(afterPay[0].openAmount, 0);
});

await test('add(), update(), fixas e filtros preservam accountId, paymentMethod e billingMonth', () => {
    const card = { id: 'card1', name: 'Nubank', type: 'credit_card', creditLimit: 4000, closingDay: 12, dueDay: 19 };
    const bank = { id: 'bank1', name: 'Conta Nu', type: 'checking', initialBalance: 1000, includeInTotalBalance: true };
    const fm = new FinanceManager();
    fm.accounts = [card, bank];

    // Parcelamento em cartão gera billingMonth progressivo e isPaid=false
    fm.add({
        description: 'Fone',
        amount: 300,
        date: '2026-12-15',
        type: 'expense',
        category: 'compras',
        installments: 3,
        accountId: 'card1',
        isPaid: true // deve ser ignorado no cartão!
    });
    assert.equal(fm.transactions.length, 3);
    assert.deepEqual(fm.transactions.map(t => t.billingMonth), ['2027-01', '2027-02', '2027-03']);
    assert.ok(fm.transactions.every(t => t.paymentMethod === 'credit_card' && t.isPaid === false));

    // Editar movendo para conta bancária limpa billingMonth e atualiza paymentMethod
    fm.update(fm.transactions[0].id, { accountId: 'bank1', isPaid: true });
    assert.equal(fm.transactions[0].paymentMethod, 'debit');
    assert.equal(fm.transactions[0].billingMonth, undefined);
    assert.equal(fm.transactions[0].isPaid, true);

    // Fixa vinculada a cartão gera lançamento com accountId, paymentMethod e billingMonth
    const sub = {
        id: 'sub_sp', name: 'Spotify', amount: 21.9, day: 15,
        type: 'expense', category: 'lazer', active: true,
        accountId: 'card1', lastGenerated: '2026-11'
    };
    const { transactions: subTxs } = fm.buildMissingSubscriptionCharges(sub, [], new Date(2026, 11, 29), 24);
    assert.equal(subTxs.length, 1);
    assert.equal(subTxs[0].accountId, 'card1');
    assert.equal(subTxs[0].paymentMethod, 'credit_card');
    assert.equal(subTxs[0].billingMonth, '2027-01');

    // Filtro por accountId e status overdue respeita a conta de cartão
    const onlyCard = fm.getFilteredTransactions({ accountId: 'card1', endDate: '2027-12-31' });
    assert.equal(onlyCard.length, 2);
    const overdueCard = fm.getFilteredTransactions({ accountId: 'card1', status: 'overdue', endDate: '2027-12-31' });
    assert.equal(overdueCard.length, 0);

    // Sanitização de backup preserva campos do mobile
    const sanitized = fm._sanitizeImportedTransaction({
        description: 'Restaurante', amount: 42, date: '2026-12-20', type: 'expense',
        accountId: 'card1', paymentMethod: 'credit_card', billingMonth: '2027-01', source: 'notification_nubank'
    });
    assert.equal(sanitized.accountId, 'card1');
    assert.equal(sanitized.paymentMethod, 'credit_card');
    assert.equal(sanitized.billingMonth, '2027-01');
    assert.equal(sanitized.source, 'notification_nubank');
});

await test('add() e update() respeitam billingMonth manual (Pix no crédito pra frente)', () => {
    const card = { id: 'card1', name: 'Nubank', type: 'credit_card', creditLimit: 5000, closingDay: 12, dueDay: 19 };
    const fm = new FinanceManager();
    fm.accounts = [card];

    // Pagamento hoje (29/12) jogado manualmente para a fatura de Fev/27
    const pix = fm.add({
        description: 'Pix no Crédito',
        amount: 524.5,
        date: '2026-12-29',
        type: 'expense',
        category: 'moradia',
        accountId: 'card1',
        billingMonth: '2027-02'
    });
    assert.equal(pix.date, '2026-12-29');
    assert.equal(pix.billingMonth, '2027-02');
    assert.equal(pix.paymentMethod, 'credit_card');

    // Editar empurrando para Mar/27 mantém a data de pagamento original
    fm.update(pix.id, { date: '2026-12-29', accountId: 'card1', billingMonth: '2027-03' });
    assert.equal(fm.get(pix.id).date, '2026-12-29');
    assert.equal(fm.get(pix.id).billingMonth, '2027-03');

    // Parcelado em 3x a partir da fatura de Abr/27
    fm.add({
        description: 'Pix Parcelado',
        amount: 300,
        date: '2026-12-29',
        type: 'expense',
        category: 'outros',
        installments: 3,
        accountId: 'card1',
        billingMonth: '2027-04'
    });
    const series = fm.transactions.filter(t => t.description.startsWith('Pix Parcelado'));
    assert.deepEqual(series.map(t => t.date), ['2026-12-29', '2027-01-29', '2027-02-28']);
    assert.deepEqual(series.map(t => t.billingMonth), ['2027-04', '2027-05', '2027-06']);
});

console.log(`\n${failed === 0 ? '\u2705' : '\u274C'} ${passed} passaram, ${failed} falharam\n`);
process.exit(failed === 0 ? 0 : 1);
