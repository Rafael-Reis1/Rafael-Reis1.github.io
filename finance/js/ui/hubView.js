import { CATEGORY_NAMES, CATEGORIES } from '../utils/constants.js';
import { escapeHtml, todayString } from '../utils/helpers.js';
import {
    ACCOUNT_TYPE_LABELS,
    INVESTMENT_CATEGORY_LABELS,
    SHARED_SPACE_TYPE_LABELS,
    buildPersonalCsv,
    buildSharedSpaceCsv,
    computeCashFlowForecast,
    computePortfolioSummary,
    evaluateCategoryBudgets,
    evaluateFinancialHealth,
    formatYm,
    longMonthLabel,
    summarizeSavingsGoals,
    summarizeSharedSpace
} from '../domain/planningDomain.js';

export class HubView {
    constructor(financeManager, onToast = () => {}, options = {}) {
        this.fm = financeManager;
        this.onToast = onToast;
        this.options = options;
        this.statsView = options.statsView || null;
        this.modal = document.getElementById('hubModal');
        this.pageContent = document.getElementById('hubPageContent');
        this.content = this.pageContent || document.getElementById('hubContent');
        this.tabs = document.getElementById('hubTabs');
        this.closeBtn = document.getElementById('closeHubModal');

        this.activeTab = 'health'; // 'health' | 'wallet' | 'goals' | 'groups'
        this.selectedGroupId = null;
        this.showAccountForm = false;
        this.showGoalForm = false;
        this.showInvestmentForm = false;
        this.showGroupForm = false;

        if (this.closeBtn) {
            this.closeBtn.addEventListener('click', () => this.close());
        }
        if (this.tabs) {
            this.tabs.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-hub-tab]');
                if (!btn) return;
                this.activeTab = btn.dataset.hubTab;
                this.selectedGroupId = null;
                this.render();
            });
        }
        if (this.content) {
            this.content.addEventListener('click', (e) => this._handleClick(e));
            this.content.addEventListener('submit', (e) => this._handleSubmit(e));
        }
    }

    open(tab = 'health') {
        this.activeTab = tab;
        this.selectedGroupId = null;
        if (this.pageContent && typeof this.options.onNavigateTab === 'function') {
            this.options.onNavigateTab(tab);
            return;
        }
        if (!this.modal) return;
        this.modal.classList.add('active');
        document.body.style.overflow = 'hidden';
        this.render();
    }

    renderTab(tab = this.activeTab) {
        this.activeTab = tab;
        this.render();
    }

    close() {
        if (!this.modal) return;
        this.modal.classList.remove('active');
        if (document.querySelectorAll('.modal.active').length === 0) {
            document.body.style.overflow = '';
        }
    }

    isOpen() {
        if (this.pageContent) {
            const pageHub = document.getElementById('pageHub');
            return !!(pageHub && !pageHub.hidden);
        }
        return !!(this.modal && this.modal.classList.contains('active'));
    }

    _renderScoreDialSvg(score, band, bandKey) {
        const clamped = Math.max(0, Math.min(100, Number(score) || 0));
        const r = 56;
        const cx = 74;
        const cy = 74;
        const circumference = 2 * Math.PI * r;
        const arcFraction = 240 / 360;
        const arcLength = circumference * arcFraction;
        const filledLength = arcLength * (clamped / 100);
        const colorVar = bandKey === 'excellent'
            ? 'var(--income-color)'
            : bandKey === 'good'
                ? 'var(--primary)'
                : bandKey === 'attention'
                    ? 'var(--warning-color)'
                    : 'var(--expense-color)';

        return `
            <div class="hub-dial-wrap">
                <svg class="hub-dial-svg" viewBox="0 0 148 148" aria-label="Nota financeira ${clamped} de 100">
                    <circle
                        cx="${cx}" cy="${cy}" r="${r}"
                        fill="none"
                        stroke="var(--surface-highest)"
                        stroke-width="12"
                        stroke-linecap="round"
                        stroke-dasharray="${arcLength.toFixed(2)} ${circumference.toFixed(2)}"
                        transform="rotate(150 ${cx} ${cy})"
                    />
                    <circle
                        cx="${cx}" cy="${cy}" r="${r}"
                        fill="none"
                        stroke="${colorVar}"
                        stroke-width="12"
                        stroke-linecap="round"
                        stroke-dasharray="${filledLength.toFixed(2)} ${circumference.toFixed(2)}"
                        transform="rotate(150 ${cx} ${cy})"
                    />
                </svg>
                <div class="hub-dial-center">
                    <span class="hub-dial-score">${clamped}</span>
                    <span class="hub-dial-band" style="color:${colorVar};">${escapeHtml(band)}</span>
                </div>
            </div>
        `;
    }

    brl(val) {
        return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(val) || 0);
    }

    downloadCsv(filename, csvContent) {
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        this.onToast('Planilha CSV exportada!', 'success');
    }

    render() {
        if (!this.content) return;
        if (this.tabs) {
            this.tabs.querySelectorAll('[data-hub-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.hubTab === this.activeTab);
            });
        }

        if (this.activeTab === 'health') {
            this.content.innerHTML = this._renderHealthTab();
            const inlineRoot = this.content.querySelector('#inlineStatsRoot');
            if (inlineRoot && this.statsView && typeof this.statsView.mountInto === 'function') {
                this.statsView.mountInto(inlineRoot);
            }
        }
        else if (this.activeTab === 'wallet') this.content.innerHTML = this._renderWalletTab();
        else if (this.activeTab === 'goals') this.content.innerHTML = this._renderGoalsAndInvestmentsTab();
        else this.content.innerHTML = this._renderGroupsTab();
    }

    formatDateBr(dateIso) {
        const parts = String(dateIso || '').substring(0, 10).split('-');
        if (parts.length !== 3) return String(dateIso || '');
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    _renderHealthTab() {
        const now = new Date();
        const ym = formatYm(now.getFullYear(), now.getMonth() + 1);
        const ymLabel = longMonthLabel(ym);
        const health = evaluateFinancialHealth(
            this.fm.transactions,
            this.fm.accounts,
            this.fm.investments,
            this.fm.getBudgetTargetPct(),
            ym,
            now
        );
        const forecast = computeCashFlowForecast(this.fm.transactions, this.fm.subscriptions, ym, 6, now);
        const catBudgets = evaluateCategoryBudgets(this.fm.transactions, this.fm.getCategoryBudgets(), ym, now);
        const expenseKeys = Object.keys(CATEGORIES.expense);
        const badgeClass = health.bandKey === 'excellent'
            ? 'positive'
            : health.bandKey === 'good'
                ? 'info'
                : health.bandKey === 'attention'
                    ? 'warning'
                    : 'negative';

        return `
            <div class="hub-section">
                <div class="hub-page-header">
                    <div>
                        <h2 class="hub-page-title">Análise</h2>
                        <p class="hub-page-subtitle">${escapeHtml(ymLabel)} · Nota financeira, sinais do período e previsão</p>
                    </div>
                    <div class="hub-actions-row">
                        <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="export-personal-csv">Exportar CSV</button>
                    </div>
                </div>

                <div class="hub-card">
                    <div class="hub-card-header">
                        <h4 class="hub-card-title">Nota financeira</h4>
                        <span class="hub-badge ${badgeClass}">${escapeHtml(health.band)}</span>
                    </div>
                    <div class="hub-score-row">
                        ${this._renderScoreDialSvg(health.score, health.band, health.bandKey)}
                        <div class="hub-grid-2" style="flex:1;">
                            ${health.pillars.map(p => `
                                <div class="hub-row-item" style="flex-direction:column; align-items:stretch; gap:0.4rem;">
                                    <div style="display:flex; justify-content:space-between; font-size:0.86rem;">
                                        <strong>${escapeHtml(p.title)}</strong>
                                        <span style="font-variant-numeric:tabular-nums; font-weight:600;">${p.score}/100</span>
                                    </div>
                                    <div class="hub-progress-track">
                                        <div class="hub-progress-fill ${p.score >= 75 ? 'ok' : p.score >= 50 ? 'warning' : 'exceeded'}" style="width:${p.score}%"></div>
                                    </div>
                                    <span class="hub-muted">${escapeHtml(p.detail)}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </div>

                <div id="inlineStatsRoot" class="stats-inline-root"></div>

                <div class="hub-card">
                    <div class="hub-card-header">
                        <div>
                            <h4 class="hub-card-title">Previsão dos próximos 6 meses</h4>
                            <span class="hub-muted">Receitas fixas − despesas fixas e parcelas já lançadas</span>
                        </div>
                        <div style="text-align:right;">
                            <div class="hub-kpi-label">Folga média prevista</div>
                            <div class="hub-kpi-value ${forecast.averageFreeMargin >= 0 ? 'positive' : 'negative'}">${this.brl(forecast.averageFreeMargin)}</div>
                        </div>
                    </div>
                    <div class="hub-grid-3">
                        ${forecast.months.map(m => `
                            <div class="hub-row-item" style="flex-direction:column; align-items:flex-start; gap:0.3rem;">
                                <div style="display:flex; width:100%; justify-content:space-between; align-items:center;">
                                    <strong>${escapeHtml(m.fullLabel)}</strong>
                                    <span class="hub-badge ${m.status === 'deficit' ? 'negative' : m.status === 'tight' ? 'warning' : 'positive'}">
                                        ${m.status === 'deficit' ? 'Déficit' : m.status === 'tight' ? 'Apertado' : 'Saudável'}
                                    </span>
                                </div>
                                <span class="hub-muted">Entradas: ${this.brl(m.expectedIncome)}</span>
                                <span class="hub-muted">Compromissos: ${this.brl(m.totalCommitted)}</span>
                                <strong style="color:${m.projectedFree >= 0 ? 'var(--income-color)' : 'var(--expense-color)'};">
                                    ${m.projectedFree >= 0 ? '+' : ''}${this.brl(m.projectedFree)} livre
                                </strong>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="hub-card">
                    <div class="hub-card-header">
                        <div>
                            <h4 class="hub-card-title">Limites por categoria</h4>
                            <span class="hub-muted">Sincronizado em tempo real com alertas do Android (80% e 100%)</span>
                        </div>
                    </div>
                    ${catBudgets.length === 0 ? `<p class="hub-muted">Nenhum limite por categoria configurado ainda. Defina abaixo:</p>` : `
                        <div class="hub-list">
                            ${catBudgets.map(b => `
                                <div class="hub-row-item" style="flex-direction:column; align-items:stretch; gap:0.45rem;">
                                    <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem;">
                                        <strong>${escapeHtml(b.categoryLabel)}</strong>
                                        <div class="hub-actions-row">
                                            <span class="hub-badge ${b.status === 'exceeded' ? 'negative' : b.status === 'warning' ? 'warning' : 'positive'}">
                                                ${b.usedPct}% · ${this.brl(b.spent)} / ${this.brl(b.limit)}
                                            </span>
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="remove-cat-budget" data-key="${escapeHtml(b.categoryKey)}">Remover</button>
                                        </div>
                                    </div>
                                    <div class="hub-progress-track">
                                        <div class="hub-progress-fill ${b.status}" style="width:${Math.round(b.progressFraction * 100)}%"></div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    `}
                    <form class="hub-inline-form" data-hub-form="cat-budget">
                        <select name="categoryKey" required>
                            ${expenseKeys.map(k => `<option value="${k}">${escapeHtml(CATEGORY_NAMES[k] || k)}</option>`).join('')}
                        </select>
                        <input type="text" name="limitAmount" placeholder="Teto mensal (ex: 800,00)" required>
                        <button type="submit" class="btn btn-primary hub-btn-sm">Salvar limite</button>
                    </form>
                </div>
            </div>
        `;
    }

    _renderWalletTab() {
        const portfolio = computePortfolioSummary(this.fm.accounts, this.fm.investments, this.fm.transactions);
        const bankAccounts = portfolio.accountSummaries.filter(s => s.account.type !== 'credit_card');
        const creditCards = portfolio.accountSummaries.filter(s => s.account.type === 'credit_card');

        return `
            <div class="hub-section">
                <div class="hub-page-header">
                    <div>
                        <h2 class="hub-page-title">Carteira</h2>
                        <p class="hub-page-subtitle">Contas bancárias, benefícios, cartões de crédito e contas fixas</p>
                    </div>
                    <div class="hub-actions-row">
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="open-subs">Despesas Fixas</button>
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="open-fixed-incomes">Receitas Fixas</button>
                        <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="toggle-account-form">
                            ${this.showAccountForm ? 'Fechar' : '+ Conta / Cartão'}
                        </button>
                    </div>
                </div>

                <div class="hub-grid-3">
                    <div class="hub-card">
                        <span class="hub-kpi-label">Saldo nas contas</span>
                        <span class="hub-kpi-value ${portfolio.bankCashBalance >= 0 ? 'positive' : 'negative'}">${this.brl(portfolio.bankCashBalance)}</span>
                    </div>
                    <div class="hub-card">
                        <span class="hub-kpi-label">Faturas abertas</span>
                        <span class="hub-kpi-value ${portfolio.totalOpenInvoices > 0 ? 'negative' : ''}">${this.brl(portfolio.totalOpenInvoices)}</span>
                    </div>
                    <div class="hub-card">
                        <span class="hub-kpi-label">Patrimônio total</span>
                        <span class="hub-kpi-value">${this.brl(portfolio.netWorth)}</span>
                    </div>
                </div>

                ${this.showAccountForm ? `
                    <form class="hub-inline-form" data-hub-form="new-account">
                        <input type="text" name="name" placeholder="Nome (ex: Nubank, Mercado Pago)" required>
                        <select name="type">
                            <option value="checking">Conta Corrente</option>
                            <option value="credit_card">Cartão de Crédito</option>
                            <option value="benefit">VR / Benefício</option>
                            <option value="savings">Poupança</option>
                            <option value="cash">Carteira</option>
                        </select>
                        <input type="text" name="initialBalance" placeholder="Saldo inicial ou Limite (R$)">
                        <input type="number" name="closingDay" min="1" max="28" placeholder="Dia fechamento (cartão)">
                        <button type="submit" class="btn btn-primary hub-btn-sm">Salvar conta</button>
                    </form>
                ` : ''}

                <div class="hub-card">
                    <h4 class="hub-card-title">Contas e Benefícios (${bankAccounts.length})</h4>
                    ${bankAccounts.length === 0 ? `<p class="hub-muted">Nenhuma conta cadastrada ainda.</p>` : `
                        <div class="hub-list">
                            ${bankAccounts.map(s => `
                                <div class="hub-row-item">
                                    <div>
                                        <strong>${escapeHtml(s.account.name)}</strong>
                                        <div class="hub-muted">${escapeHtml(ACCOUNT_TYPE_LABELS[s.account.type] || s.account.type)}</div>
                                    </div>
                                    <div class="hub-actions-row">
                                        <strong style="color:${s.currentBalance >= 0 ? 'var(--income-color)' : 'var(--expense-color)'};">${this.brl(s.currentBalance)}</strong>
                                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-account" data-id="${escapeHtml(s.account.id)}">Excluir</button>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    `}
                </div>

                <div class="hub-card">
                    <h4 class="hub-card-title">Cartões de Crédito (${creditCards.length})</h4>
                    ${creditCards.length === 0 ? `<p class="hub-muted">Nenhum cartão cadastrado ainda.</p>` : `
                        <div class="hub-grid-2">
                            ${creditCards.map(c => {
                                const limit = Number(c.account.creditLimit) || 0;
                                const pct = limit > 0 ? Math.min(100, Math.round((c.usedCreditLimit / limit) * 100)) : 0;
                                return `
                                    <div class="hub-row-item" style="flex-direction:column; align-items:stretch; gap:0.5rem;">
                                        <div style="display:flex; justify-content:space-between;">
                                            <div>
                                                <strong>${escapeHtml(c.account.name)}</strong>
                                                <div class="hub-muted">Fecha dia ${c.account.closingDay || '—'} · Vence dia ${c.account.dueDay || '—'}</div>
                                            </div>
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-account" data-id="${escapeHtml(c.account.id)}">Excluir</button>
                                        </div>
                                        <div style="display:flex; justify-content:space-between; font-size:0.88rem;">
                                            <span>Fatura aberta: <strong style="color:var(--expense-color);">${this.brl(c.openInvoiceAmount)}</strong></span>
                                            <span>Futuras: <strong>${this.brl(c.futureCommittedAmount)}</strong></span>
                                        </div>
                                        ${limit > 0 ? `
                                            <div class="hub-progress-track">
                                                <div class="hub-progress-fill ${pct >= 80 ? 'exceeded' : pct >= 55 ? 'warning' : 'ok'}" style="width:${pct}%"></div>
                                            </div>
                                            <div class="hub-muted">Limite usado: ${pct}% · Disponível: ${this.brl(c.availableLimit)} de ${this.brl(limit)}</div>
                                        ` : ''}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>
            </div>
        `;
    }

    _renderGoalsAndInvestmentsTab() {
        const portfolio = computePortfolioSummary(this.fm.accounts, this.fm.investments, this.fm.transactions);
        const goalSummaries = summarizeSavingsGoals(this.fm.goals);

        return `
            <div class="hub-section">
                <div class="hub-page-header">
                    <div>
                        <h2 class="hub-page-title">Metas e Investimentos</h2>
                        <p class="hub-page-subtitle">Acompanhe suas caixinhas, objetivos e evolução patrimonial</p>
                    </div>
                </div>

                <div class="hub-grid-3">
                    <div class="hub-card">
                        <span class="hub-kpi-label">Total investido (atual)</span>
                        <span class="hub-kpi-value">${this.brl(portfolio.totalInvestmentsCurrent)}</span>
                    </div>
                    <div class="hub-card">
                        <span class="hub-kpi-label">Lucro acumulado</span>
                        <span class="hub-kpi-value ${portfolio.totalInvestmentReturn >= 0 ? 'positive' : 'negative'}">${portfolio.totalInvestmentReturn >= 0 ? '+' : ''}${this.brl(portfolio.totalInvestmentReturn)}</span>
                    </div>
                    <div class="hub-card">
                        <span class="hub-kpi-label">Guardado em metas</span>
                        <span class="hub-kpi-value positive">${this.brl(this.fm.goals.reduce((s, g) => s + (Number(g.currentAmount) || 0), 0))}</span>
                    </div>
                </div>

                <div class="hub-card">
                    <div class="hub-card-header">
                        <h4 class="hub-card-title">Metas e Caixinhas (${goalSummaries.length})</h4>
                        <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="toggle-goal-form">
                            ${this.showGoalForm ? 'Fechar' : '+ Nova meta'}
                        </button>
                    </div>
                    ${this.showGoalForm ? `
                        <form class="hub-inline-form" data-hub-form="new-goal">
                            <input type="text" name="name" placeholder="Objetivo (ex: Reserva, Viagem)" required>
                            <input type="text" name="targetAmount" placeholder="Valor-alvo (R$)" required>
                            <input type="text" name="currentAmount" placeholder="Já guardado (R$)">
                            <input type="date" name="targetDate" title="Prazo opcional">
                            <button type="submit" class="btn btn-primary hub-btn-sm">Criar meta</button>
                        </form>
                    ` : ''}
                    ${goalSummaries.length === 0 ? `<p class="hub-muted">Nenhuma meta criada ainda. Crie uma caixinha acima!</p>` : `
                        <div class="hub-grid-2">
                            ${goalSummaries.map(gs => {
                                const g = gs.goal;
                                const recText = gs.isCompleted
                                    ? 'Meta atingida!'
                                    : gs.recommendedMonthlyDeposit != null && gs.monthsRemaining > 0
                                        ? `Guardar ~${this.brl(gs.recommendedMonthlyDeposit)}/mês (${gs.monthsRemaining} meses)`
                                        : `Faltam ${this.brl(gs.remainingAmount)}`;
                                return `
                                    <div class="hub-row-item" style="flex-direction:column; align-items:stretch; gap:0.55rem;">
                                        <div style="display:flex; justify-content:space-between; align-items:center;">
                                            <div>
                                                <strong>${escapeHtml(g.name)}</strong>
                                                <div class="hub-muted">${escapeHtml(recText)}</div>
                                            </div>
                                            <span class="hub-badge ${gs.isCompleted ? 'positive' : ''}">${gs.progressPct}%</span>
                                        </div>
                                        <div class="hub-progress-track">
                                            <div class="hub-progress-fill ok" style="width:${Math.round(gs.progressFraction * 100)}%"></div>
                                        </div>
                                        <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
                                            <span class="hub-muted">${this.brl(g.currentAmount)} de ${this.brl(g.targetAmount)}</span>
                                            <div class="hub-actions-row">
                                                <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="goal-deposit" data-id="${escapeHtml(g.id)}">+ Aportar</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-goal" data-id="${escapeHtml(g.id)}">Excluir</button>
                                            </div>
                                        </div>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>

                <div class="hub-card">
                    <div class="hub-card-header">
                        <h4 class="hub-card-title">Investimentos (${this.fm.investments.length})</h4>
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="toggle-inv-form">
                            ${this.showInvestmentForm ? 'Fechar' : '+ Novo investimento'}
                        </button>
                    </div>
                    ${this.showInvestmentForm ? `
                        <form class="hub-inline-form" data-hub-form="new-investment">
                            <input type="text" name="name" placeholder="Ativo (ex: CDB Nubank)" required>
                            <select name="category">
                                ${Object.entries(INVESTMENT_CATEGORY_LABELS).map(([k, v]) => `<option value="${k}">${escapeHtml(v)}</option>`).join('')}
                            </select>
                            <input type="text" name="investedAmount" placeholder="Aportado (R$)" required>
                            <input type="text" name="currentAmount" placeholder="Valor atual (R$)" required>
                            <button type="submit" class="btn btn-primary hub-btn-sm">Salvar</button>
                        </form>
                    ` : ''}
                    ${this.fm.investments.length === 0 ? `<p class="hub-muted">Nenhum investimento cadastrado.</p>` : `
                        <div class="hub-list">
                            ${this.fm.investments.map(inv => {
                                const profit = (Number(inv.currentAmount) || 0) - (Number(inv.investedAmount) || 0);
                                return `
                                    <div class="hub-row-item">
                                        <div>
                                            <strong>${escapeHtml(inv.name)}</strong>
                                            <div class="hub-muted">${escapeHtml(INVESTMENT_CATEGORY_LABELS[inv.category] || inv.category)}${inv.institution ? ` · ${escapeHtml(inv.institution)}` : ''}</div>
                                        </div>
                                        <div class="hub-actions-row">
                                            <div style="text-align:right;">
                                                <strong>${this.brl(inv.currentAmount)}</strong>
                                                <div class="hub-muted" style="color:${profit >= 0 ? 'var(--income-color)' : 'var(--expense-color)'};">${profit >= 0 ? '+' : ''}${this.brl(profit)}</div>
                                            </div>
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-inv" data-id="${escapeHtml(inv.id)}">Excluir</button>
                                        </div>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>
            </div>
        `;
    }

    _renderGroupsTab() {
        const uid = this.fm.currentUid();
        const spaces = this.fm.sharedSpaces || [];
        const activeSpace = spaces.find(s => s.id === this.selectedGroupId) || null;

        if (activeSpace) {
            const entries = this.fm.sharedEntriesBySpaceId[activeSpace.id] || [];
            const summary = summarizeSharedSpace(activeSpace, entries, uid);
            const balanceStatus = summary.poolBalance > 0.01 ? 'Positivo' : summary.poolBalance < -0.01 ? 'Negativo' : 'Zerado';
            return `
                <div class="hub-section">
                    <div class="hub-card-header">
                        <div class="hub-actions-row">
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-back">← Voltar</button>
                            <h4 class="hub-card-title">${escapeHtml(activeSpace.name)}</h4>
                            <span class="hub-badge">Código: FIN-${escapeHtml(activeSpace.inviteCode || '')}</span>
                        </div>
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="export-group-csv" data-id="${escapeHtml(activeSpace.id)}">Exportar CSV</button>
                    </div>

                    <div class="hub-grid-3">
                        <div class="hub-card">
                            <span class="hub-kpi-label">Entradas</span>
                            <span class="hub-kpi-value positive">${this.brl(summary.totalContributions)}</span>
                        </div>
                        <div class="hub-card">
                            <span class="hub-kpi-label">Saídas</span>
                            <span class="hub-kpi-value negative">${this.brl(summary.totalExpenses)}</span>
                        </div>
                        <div class="hub-card">
                            <span class="hub-kpi-label">Saldo final (${balanceStatus})</span>
                            <span class="hub-kpi-value ${summary.poolBalance >= 0 ? 'positive' : 'negative'}">${summary.poolBalance > 0 ? '+' : ''}${this.brl(summary.poolBalance)}</span>
                        </div>
                    </div>

                    <div class="hub-grid-2">
                        <div class="hub-card">
                            <h4 class="hub-card-title">Balanço por membro</h4>
                            <div class="hub-list">
                                ${summary.memberBalances.map(m => `
                                    <div class="hub-row-item">
                                        <span>${escapeHtml(m.member.displayName)}</span>
                                        <span class="hub-badge ${m.netBalance > 0.01 ? 'positive' : m.netBalance < -0.01 ? 'negative' : ''}">
                                            ${m.netBalance > 0.01 ? `A receber +${this.brl(m.netBalance)}` : m.netBalance < -0.01 ? `A pagar ${this.brl(Math.abs(m.netBalance))}` : 'Em dia'}
                                        </span>
                                    </div>
                                `).join('')}
                            </div>
                        </div>

                        <div class="hub-card">
                            <h4 class="hub-card-title">Quem paga quem</h4>
                            ${summary.settlements.length === 0 ? `<p class="hub-muted">Tudo acertado entre os membros!</p>` : `
                                <div class="hub-list">
                                    ${summary.settlements.map(s => `
                                        <div class="hub-row-item">
                                            <span>${escapeHtml(s.from.displayName)} → ${escapeHtml(s.to.displayName)}</span>
                                            <strong>${this.brl(s.amount)}</strong>
                                        </div>
                                    `).join('')}
                                </div>
                            `}
                        </div>
                    </div>

                    <div class="hub-card">
                        <h4 class="hub-card-title">Novo lançamento no grupo</h4>
                        <form class="hub-inline-form" data-hub-form="new-group-entry" data-space-id="${escapeHtml(activeSpace.id)}">
                            <select name="kind">
                                <option value="expense">Despesa</option>
                                <option value="contribution">Entrada / Cota</option>
                            </select>
                            <input type="text" name="description" placeholder="Descrição (ex: Mercado)" required>
                            <input type="text" name="amount" placeholder="Valor (R$)" required>
                            <input type="date" name="date" value="${todayString()}" required>
                            <button type="submit" class="btn btn-primary hub-btn-sm">Lançar</button>
                        </form>
                    </div>

                    <div class="hub-card">
                        <h4 class="hub-card-title">Histórico (${entries.length})</h4>
                        ${entries.length === 0 ? `<p class="hub-muted">Nenhum lançamento neste grupo ainda.</p>` : `
                            <div class="hub-list">
                                ${entries.slice(0, 40).map(e => `
                                    <div class="hub-row-item">
                                        <div>
                                            <strong>${escapeHtml(e.description)}</strong>
                                            <div class="hub-muted">${escapeHtml(this.formatDateBr(e.date))} · Pago por ${escapeHtml(e.paidByName || 'Membro')}</div>
                                        </div>
                                        <div class="hub-actions-row">
                                            <strong style="color:${e.kind === 'contribution' ? 'var(--income-color)' : 'var(--expense-color)'};">
                                                ${e.kind === 'contribution' ? '+' : '-'}${this.brl(e.amount)}
                                            </strong>
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-group-entry" data-space-id="${escapeHtml(activeSpace.id)}" data-id="${escapeHtml(e.id)}">Excluir</button>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        `}
                    </div>
                </div>
            `;
        }

        return `
            <div class="hub-section">
                <div class="hub-page-header">
                    <div>
                        <h2 class="hub-page-title">Grupos compartilhados</h2>
                        <p class="hub-page-subtitle">Contas conjuntas, cartões compartilhados e vaquinhas sincronizados em tempo real</p>
                    </div>
                    <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="toggle-group-form">
                        ${this.showGroupForm ? 'Fechar' : '+ Novo grupo'}
                    </button>
                </div>

                ${this.showGroupForm ? `
                    <form class="hub-inline-form" data-hub-form="new-group">
                        <input type="text" name="name" placeholder="Nome (ex: Casa, Festa Ano Novo)" required>
                        <select name="type">
                            <option value="joint_account">Conta conjunta</option>
                            <option value="shared_card">Cartão compartilhado</option>
                            <option value="pool_event">Vaquinha / Evento</option>
                        </select>
                        <input type="text" name="goalAmount" placeholder="Meta opcional (R$)">
                        <button type="submit" class="btn btn-primary hub-btn-sm">Criar grupo</button>
                    </form>
                ` : ''}

                <form class="hub-inline-form" data-hub-form="join-group">
                    <input type="text" name="inviteCode" placeholder="Entrar com código (ex: FIN-A1B2C3)" required>
                    <button type="submit" class="btn btn-secondary hub-btn-sm">Entrar no grupo</button>
                </form>

                ${spaces.length === 0 ? `<p class="hub-muted">Você ainda não participa de nenhum grupo compartilhado.</p>` : `
                    <div class="hub-grid-2">
                        ${spaces.map(sp => {
                            const entries = this.fm.sharedEntriesBySpaceId[sp.id] || [];
                            const summary = summarizeSharedSpace(sp, entries, uid);
                            return `
                                <div class="hub-card" style="cursor:pointer;" data-hub-action="open-group" data-id="${escapeHtml(sp.id)}">
                                    <div class="hub-card-header">
                                        <strong>${escapeHtml(sp.name)}</strong>
                                        <span class="hub-badge">${escapeHtml(SHARED_SPACE_TYPE_LABELS[sp.type] || sp.type)}</span>
                                    </div>
                                    <div class="hub-muted">${(sp.memberUids || []).length} membro(s) · Código FIN-${escapeHtml(sp.inviteCode || '')}</div>
                                    <div style="display:flex; justify-content:space-between; font-size:0.86rem;">
                                        <span>Entradas: <strong style="color:var(--income-color);">${this.brl(summary.totalContributions)}</strong></span>
                                        <span>Saídas: <strong style="color:var(--expense-color);">${this.brl(summary.totalExpenses)}</strong></span>
                                    </div>
                                    <div style="display:flex; justify-content:space-between; align-items:center;">
                                        <span class="hub-muted">Saldo final</span>
                                        <span class="hub-badge ${summary.poolBalance > 0.01 ? 'positive' : summary.poolBalance < -0.01 ? 'negative' : ''}">
                                            ${summary.poolBalance > 0 ? '+' : ''}${this.brl(summary.poolBalance)}
                                        </span>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `}
            </div>
        `;
    }

    async _handleClick(e) {
        const btn = e.target.closest('[data-hub-action]');
        if (!btn) return;
        const action = btn.dataset.hubAction;

        try {
            if (action === 'open-stats') {
                this.options.onOpenStats?.();
            } else if (action === 'open-subs') {
                this.options.onOpenSubscriptions?.();
            } else if (action === 'open-fixed-incomes') {
                this.options.onOpenFixedIncomes?.();
            } else if (action === 'export-personal-csv') {
                const now = new Date();
                const ym = formatYm(now.getFullYear(), now.getMonth() + 1);
                const monthTxs = this.fm.transactions.filter(t => String(t.date || '').startsWith(ym));
                const accById = Object.fromEntries((this.fm.accounts || []).map(a => [a.id, a]));
                this.downloadCsv(`koban_extrato_${ym}.csv`, buildPersonalCsv(monthTxs, accById));
            } else if (action === 'remove-cat-budget') {
                await this.fm.setCategoryBudget(btn.dataset.key, null);
                this.onToast('Limite removido.', 'success');
                this.render();
            } else if (action === 'toggle-account-form') {
                this.showAccountForm = !this.showAccountForm;
                this.render();
            } else if (action === 'delete-account') {
                await this.fm.deleteAccount(btn.dataset.id);
                this.onToast('Conta removida.', 'success');
                this.render();
            } else if (action === 'toggle-goal-form') {
                this.showGoalForm = !this.showGoalForm;
                this.render();
            } else if (action === 'goal-deposit') {
                const raw = window.prompt('Valor do aporte nesta meta (R$):', '100,00');
                if (!raw) return;
                const amt = this.fm._parseAmount(raw);
                if (!amt || amt <= 0) return this.onToast('Informe um valor válido.', 'error');
                await this.fm.adjustGoal(btn.dataset.id, amt, true, null);
                this.onToast('Aporte guardado na meta!', 'success');
                this.render();
            } else if (action === 'delete-goal') {
                await this.fm.deleteGoal(btn.dataset.id);
                this.onToast('Meta removida.', 'success');
                this.render();
            } else if (action === 'toggle-inv-form') {
                this.showInvestmentForm = !this.showInvestmentForm;
                this.render();
            } else if (action === 'delete-inv') {
                await this.fm.deleteInvestment(btn.dataset.id);
                this.onToast('Investimento removido.', 'success');
                this.render();
            } else if (action === 'toggle-group-form') {
                this.showGroupForm = !this.showGroupForm;
                this.render();
            } else if (action === 'open-group') {
                this.selectedGroupId = btn.dataset.id;
                this.render();
            } else if (action === 'group-back') {
                this.selectedGroupId = null;
                this.render();
            } else if (action === 'delete-group-entry') {
                await this.fm.deleteSharedEntry(btn.dataset.spaceId, btn.dataset.id);
                this.onToast('Lançamento removido do grupo.', 'success');
                this.render();
            } else if (action === 'export-group-csv') {
                const space = (this.fm.sharedSpaces || []).find(s => s.id === btn.dataset.id);
                if (!space) return;
                const entries = this.fm.sharedEntriesBySpaceId[space.id] || [];
                const summary = summarizeSharedSpace(space, entries, this.fm.currentUid());
                const slug = String(space.name || 'grupo').replace(/[^a-zA-Z0-9_-]/g, '_');
                this.downloadCsv(`koban_grupo_${slug}.csv`, buildSharedSpaceCsv(space, entries, summary));
            }
        } catch (err) {
            console.error(err);
            this.onToast(err?.message || 'Erro ao executar ação.', 'error');
        }
    }

    async _handleSubmit(e) {
        const form = e.target.closest('[data-hub-form]');
        if (!form) return;
        e.preventDefault();
        const kind = form.dataset.hubForm;
        const fd = new FormData(form);

        try {
            if (kind === 'cat-budget') {
                const amt = this.fm._parseAmount(fd.get('limitAmount'));
                if (!amt || amt <= 0) return this.onToast('Informe um teto maior que zero.', 'error');
                await this.fm.setCategoryBudget(String(fd.get('categoryKey')), amt);
                this.onToast('Limite salvo!', 'success');
                this.render();
            } else if (kind === 'new-account') {
                const name = String(fd.get('name') || '').trim();
                const type = String(fd.get('type') || 'checking');
                const val = this.fm._parseAmount(fd.get('initialBalance')) || 0;
                const closingDay = Number(fd.get('closingDay')) || null;
                await this.fm.saveAccount({
                    name,
                    type,
                    initialBalance: type === 'credit_card' ? 0 : val,
                    creditLimit: type === 'credit_card' && val > 0 ? val : null,
                    closingDay: type === 'credit_card' ? closingDay : null,
                    includeInTotalBalance: type !== 'benefit' && type !== 'credit_card'
                });
                this.showAccountForm = false;
                this.onToast('Conta cadastrada!', 'success');
                this.render();
            } else if (kind === 'new-goal') {
                const name = String(fd.get('name') || '').trim();
                const targetAmount = this.fm._parseAmount(fd.get('targetAmount'));
                const currentAmount = this.fm._parseAmount(fd.get('currentAmount')) || 0;
                const targetDate = String(fd.get('targetDate') || '').trim() || null;
                if (!targetAmount || targetAmount <= 0) return this.onToast('Informe um valor-alvo válido.', 'error');
                await this.fm.saveGoal({ name, targetAmount, currentAmount, targetDate });
                this.showGoalForm = false;
                this.onToast('Meta criada!', 'success');
                this.render();
            } else if (kind === 'new-investment') {
                const name = String(fd.get('name') || '').trim();
                const category = String(fd.get('category') || 'cdb');
                const investedAmount = this.fm._parseAmount(fd.get('investedAmount')) || 0;
                const currentAmount = this.fm._parseAmount(fd.get('currentAmount')) || investedAmount;
                await this.fm.saveInvestment({ name, category, investedAmount, currentAmount });
                this.showInvestmentForm = false;
                this.onToast('Investimento adicionado!', 'success');
                this.render();
            } else if (kind === 'new-group') {
                const name = String(fd.get('name') || '').trim();
                const type = String(fd.get('type') || 'joint_account');
                const goalAmount = this.fm._parseAmount(fd.get('goalAmount')) || null;
                await this.fm.createSharedSpace({ name, type, goalAmount });
                this.showGroupForm = false;
                this.onToast('Grupo criado!', 'success');
                this.render();
            } else if (kind === 'join-group') {
                const code = String(fd.get('inviteCode') || '').trim();
                const joined = await this.fm.joinSharedSpaceByCode(code);
                this.onToast(`Você entrou em '${joined.name}'!`, 'success');
                this.selectedGroupId = joined.id;
                this.render();
            } else if (kind === 'new-group-entry') {
                const spaceId = form.dataset.spaceId;
                const space = (this.fm.sharedSpaces || []).find(s => s.id === spaceId);
                if (!space) return;
                const amount = this.fm._parseAmount(fd.get('amount'));
                if (!amount || amount <= 0) return this.onToast('Informe um valor válido.', 'error');
                await this.fm.saveSharedEntry(space, {
                    kind: String(fd.get('kind') || 'expense'),
                    description: String(fd.get('description') || '').trim(),
                    amount,
                    date: String(fd.get('date') || todayString())
                });
                this.onToast('Lançamento adicionado ao grupo!', 'success');
                this.render();
            }
        } catch (err) {
            console.error(err);
            this.onToast(err?.message || 'Erro ao salvar.', 'error');
        }
    }
}
