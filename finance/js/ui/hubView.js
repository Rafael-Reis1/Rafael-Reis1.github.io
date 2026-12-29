import { CATEGORY_NAMES, CATEGORIES } from '../utils/constants.js';
import { escapeHtml, todayString } from '../utils/helpers.js';
import { renderCategoryBadge } from '../utils/categoryIcons.js';
import {
    ACCOUNT_TYPE_LABELS,
    INVESTMENT_CATEGORY_LABELS,
    SHARED_SPACE_TYPE_LABELS,
    buildPersonalCsv,
    buildSharedSpaceCsv,
    computeCardInvoices,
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

        const now = new Date();
        this.activeTab = 'health'; // 'health' | 'wallet' | 'goals' | 'groups'
        this.healthYm = formatYm(now.getFullYear(), now.getMonth() + 1);
        this.selectedGroupId = null;
        this.inspectingCardId = null;
        this.selectedInvoiceCycle = null;

        this.showAccountForm = false;
        this.editingAccountId = null;
        this.showGoalForm = false;
        this.editingGoalId = null;
        this.adjustingGoalId = null;
        this.adjustingGoalMode = 'deposit'; // 'deposit' | 'withdraw'
        this.showInvestmentForm = false;
        this.editingInvestmentId = null;
        this.showGroupForm = false;

        if (this.statsView) {
            this.statsView.onMonthChanged = (ym) => {
                if (ym && ym !== this.healthYm) {
                    this.healthYm = ym;
                    this._refreshHealthSectionsOnly();
                }
            };
        }

        if (this.closeBtn) {
            this.closeBtn.addEventListener('click', () => this.close());
        }
        if (this.tabs) {
            this.tabs.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-hub-tab]');
                if (!btn) return;
                this.activeTab = btn.dataset.hubTab;
                this.selectedGroupId = null;
                this.inspectingCardId = null;
                this.selectedInvoiceCycle = null;
                this.render();
            });
        }
        if (this.content) {
            this.content.addEventListener('click', (e) => this._handleClick(e));
            this.content.addEventListener('submit', (e) => this._handleSubmit(e));
            this.content.addEventListener('change', (e) => this._handleChange(e));
        }
    }

    open(tab = 'health') {
        this.activeTab = tab;
        this.selectedGroupId = null;
        this.inspectingCardId = null;
        this.selectedInvoiceCycle = null;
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

    _notifyDataChanged() {
        this.options.onDataChanged?.();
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
            if (this.statsView && typeof this.statsView.getActiveYearMonth === 'function') {
                this.healthYm = this.statsView.getActiveYearMonth() || this.healthYm;
            }
            this.content.innerHTML = this._renderHealthTab();
            const inlineRoot = this.content.querySelector('#inlineStatsRoot');
            if (inlineRoot && this.statsView && typeof this.statsView.mountInto === 'function') {
                this.statsView.mountInto(inlineRoot);
            }
        } else if (this.activeTab === 'wallet') {
            this.content.innerHTML = this._renderWalletTab();
        } else if (this.activeTab === 'goals') {
            this.content.innerHTML = this._renderGoalsAndInvestmentsTab();
        } else {
            this.content.innerHTML = this._renderGroupsTab();
        }
    }

    _refreshHealthSectionsOnly() {
        if (this.activeTab !== 'health' || !this.content) return;
        const headerEl = this.content.querySelector('#hubHealthHeaderSlot');
        const footerEl = this.content.querySelector('#hubHealthFooterSlot');
        if (!headerEl || !footerEl) return;
        headerEl.innerHTML = this._renderHealthHeaderCards();
        footerEl.innerHTML = this._renderHealthFooterCards();
    }

    formatDateBr(dateIso) {
        const parts = String(dateIso || '').substring(0, 10).split('-');
        if (parts.length !== 3) return String(dateIso || '');
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    _renderHealthHeaderCards() {
        const now = new Date();
        const ym = this.healthYm || formatYm(now.getFullYear(), now.getMonth() + 1);
        const ymLabel = longMonthLabel(ym);
        const health = evaluateFinancialHealth(
            this.fm.transactions,
            this.fm.accounts,
            this.fm.investments,
            this.fm.getBudgetTargetPct(),
            ym,
            now
        );
        const badgeClass = health.bandKey === 'excellent'
            ? 'positive'
            : health.bandKey === 'good'
                ? 'info'
                : health.bandKey === 'attention'
                    ? 'warning'
                    : 'negative';

        return `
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
                    <h4 class="hub-card-title">Nota financeira · ${escapeHtml(ymLabel)}</h4>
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
        `;
    }

    _renderHealthFooterCards() {
        const now = new Date();
        const ym = this.healthYm || formatYm(now.getFullYear(), now.getMonth() + 1);
        const forecast = computeCashFlowForecast(this.fm.transactions, this.fm.subscriptions, ym, 6, now);
        const catBudgets = evaluateCategoryBudgets(this.fm.transactions, this.fm.getCategoryBudgets(), ym, now);
        const expenseKeys = Object.keys(CATEGORIES.expense);

        return `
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
                        <h4 class="hub-card-title">Limites por categoria · ${escapeHtml(longMonthLabel(ym))}</h4>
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
        `;
    }

    _renderHealthTab() {
        return `
            <div class="hub-section">
                <div id="hubHealthHeaderSlot" class="hub-section">${this._renderHealthHeaderCards()}</div>
                <div id="inlineStatsRoot" class="stats-inline-root"></div>
                <div id="hubHealthFooterSlot" class="hub-section">${this._renderHealthFooterCards()}</div>
            </div>
        `;
    }

    _renderCardInvoicesView(cardAccount, portfolio) {
        const now = new Date();
        const invoices = computeCardInvoices(cardAccount, this.fm.transactions, now);
        const cardSummary = portfolio.accountSummaries.find(s => s.account.id === cardAccount.id);
        const limit = Number(cardAccount.creditLimit) || 0;
        const used = cardSummary?.usedCreditLimit || 0;
        const available = cardSummary?.availableLimit || 0;
        const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;

        // Seleciona fatura inicial: ciclo escolhido > primeira fechada não paga > fatura aberta > primeira disponível
        let activeInv = invoices.find(inv => inv.cycleKey === this.selectedInvoiceCycle);
        if (!activeInv) {
            activeInv = invoices.find(inv => inv.status === 'closed_unpaid')
                || invoices.find(inv => inv.status === 'open')
                || invoices[0]
                || null;
            this.selectedInvoiceCycle = activeInv?.cycleKey || null;
        }

        const statusMeta = (inv) => {
            if (!inv) return { label: '—', cls: '' };
            if (inv.status === 'paid') return { label: 'Paga', cls: 'positive' };
            if (inv.status === 'closed_unpaid' && inv.isOverdue) return { label: 'Vencida', cls: 'negative' };
            if (inv.status === 'closed_unpaid') return { label: 'Fechada · Em aberto', cls: 'warning' };
            if (inv.status === 'open') return { label: 'Aberta', cls: 'warning' };
            if (inv.status === 'future') return { label: 'Futura', cls: '' };
            return { label: 'Sem lançamentos', cls: '' };
        };

        const activeMeta = statusMeta(activeInv);

        return `
            <div class="hub-section">
                <div class="hub-page-header">
                    <div class="hub-actions-row">
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="close-card-invoices">← Voltar</button>
                        <div>
                            <h2 class="hub-page-title">Faturas · ${escapeHtml(cardAccount.name)}</h2>
                            <p class="hub-page-subtitle">Fecha dia ${cardAccount.closingDay || '—'} · Vence dia ${cardAccount.dueDay || '—'}</p>
                        </div>
                    </div>
                    <div class="hub-actions-row">
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="filter-account" data-id="${escapeHtml(cardAccount.id)}">Ver no Extrato</button>
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-account" data-id="${escapeHtml(cardAccount.id)}">Editar cartão</button>
                    </div>
                </div>

                ${limit > 0 ? `
                    <div class="hub-card">
                        <div class="hub-card-header">
                            <span class="hub-kpi-label">Limite comprometido (${pct}%)</span>
                            <span class="hub-muted">Disponível: <strong>${this.brl(available)}</strong> de ${this.brl(limit)}</span>
                        </div>
                        <div class="hub-progress-track">
                            <div class="hub-progress-fill ${pct >= 80 ? 'exceeded' : pct >= 55 ? 'warning' : 'ok'}" style="width:${pct}%"></div>
                        </div>
                    </div>
                ` : ''}

                <div class="invoice-cycle-strip" role="tablist" aria-label="Faturas por mês">
                    ${invoices.map(inv => {
                        const meta = statusMeta(inv);
                        const isSelected = activeInv && inv.cycleKey === activeInv.cycleKey;
                        return `
                            <button type="button"
                                class="invoice-cycle-pill ${isSelected ? 'active' : ''} status-${inv.status}"
                                data-hub-action="select-invoice-cycle"
                                data-cycle="${escapeHtml(inv.cycleKey)}">
                                <span class="invoice-pill-month">${escapeHtml(inv.label)}</span>
                                <span class="invoice-pill-amount">${this.brl(inv.netTotal)}</span>
                                <span class="invoice-pill-status ${meta.cls}">${escapeHtml(meta.label)}</span>
                            </button>
                        `;
                    }).join('')}
                </div>

                ${activeInv ? `
                    <div class="hub-card">
                        <div class="hub-card-header">
                            <div>
                                <h4 class="hub-card-title">Fatura de ${escapeHtml(activeInv.longLabel)}</h4>
                                <span class="hub-muted">
                                    ${activeInv.dueDateIso ? `Vencimento em ${this.formatDateBr(activeInv.dueDateIso)}` : 'Configure o dia de vencimento no cartão'}
                                    ${activeInv.creditsAmount > 0 ? ` · Estornos/créditos: ${this.brl(activeInv.creditsAmount)}` : ''}
                                </span>
                            </div>
                            <span class="hub-badge ${activeMeta.cls}">${escapeHtml(activeMeta.label)}</span>
                        </div>

                        <div class="hub-grid-3">
                            <div>
                                <div class="hub-kpi-label">Total da fatura</div>
                                <div class="hub-kpi-value">${this.brl(activeInv.netTotal)}</div>
                            </div>
                            <div>
                                <div class="hub-kpi-label">Em aberto</div>
                                <div class="hub-kpi-value ${activeInv.openAmount > 0 ? 'negative' : 'positive'}">${this.brl(activeInv.openAmount)}</div>
                            </div>
                            <div>
                                <div class="hub-kpi-label">Já pago</div>
                                <div class="hub-kpi-value positive">${this.brl(activeInv.paidAmount)}</div>
                            </div>
                        </div>

                        <div class="hub-actions-row">
                            ${activeInv.openTransactionIds.length > 0 ? `
                                <button type="button" class="btn btn-primary hub-btn-sm"
                                    data-hub-action="pay-invoice"
                                    data-card-id="${escapeHtml(cardAccount.id)}"
                                    data-cycle="${escapeHtml(activeInv.cycleKey)}">
                                    Marcar fatura como paga (${this.brl(activeInv.openAmount)})
                                </button>
                            ` : ''}
                            ${activeInv.status === 'paid' && activeInv.allExpenseIds.length > 0 ? `
                                <button type="button" class="btn btn-secondary hub-btn-sm"
                                    data-hub-action="reopen-invoice"
                                    data-card-id="${escapeHtml(cardAccount.id)}"
                                    data-cycle="${escapeHtml(activeInv.cycleKey)}">
                                    Reabrir fatura
                                </button>
                            ` : ''}
                        </div>
                    </div>

                    <div class="hub-card">
                        <h4 class="hub-card-title">Lançamentos nesta fatura (${activeInv.transactions.length})</h4>
                        ${activeInv.transactions.length === 0 ? `
                            <p class="hub-muted">Nenhum lançamento registrado neste ciclo.</p>
                        ` : `
                            <div class="hub-list">
                                ${activeInv.transactions.map(tx => {
                                    const badgeHtml = renderCategoryBadge(tx.category, { size: 'sm', type: tx.type });
                                    const isCredit = tx.type === 'income';
                                    return `
                                        <div class="hub-row-item">
                                            <div style="display:flex; align-items:center; gap:0.75rem; min-width:0;">
                                                ${badgeHtml}
                                                <div style="min-width:0;">
                                                    <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(tx.description)}</strong>
                                                    <div class="hub-muted">
                                                        ${escapeHtml(this.formatDateBr(tx.date))} · ${escapeHtml(CATEGORY_NAMES[tx.category] || tx.category || 'Outros')}
                                                        ${tx.isPaid ? ' · Paga' : ''}
                                                    </div>
                                                </div>
                                            </div>
                                            <strong style="color:${isCredit ? 'var(--income-color)' : 'var(--text-primary)'}; font-variant-numeric:tabular-nums; white-space:nowrap;">
                                                ${isCredit ? '+' : '−'}${this.brl(tx.amount)}
                                            </strong>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        `}
                    </div>
                ` : ''}
            </div>
        `;
    }

    _renderWalletTab() {
        const portfolio = computePortfolioSummary(this.fm.accounts, this.fm.investments, this.fm.transactions);

        if (this.inspectingCardId) {
            const card = (this.fm.accounts || []).find(a => a.id === this.inspectingCardId && a.type === 'credit_card');
            if (card) return this._renderCardInvoicesView(card, portfolio);
            this.inspectingCardId = null;
            this.selectedInvoiceCycle = null;
        }

        const bankAccounts = portfolio.accountSummaries.filter(s => s.account.type !== 'credit_card');
        const creditCards = portfolio.accountSummaries.filter(s => s.account.type === 'credit_card');
        const editingAcc = this.editingAccountId
            ? (this.fm.accounts || []).find(a => a.id === this.editingAccountId) || null
            : null;
        const formType = editingAcc?.type || 'checking';
        const isFormCard = formType === 'credit_card';
        const amountFieldVal = editingAcc
            ? (isFormCard ? (editingAcc.creditLimit ?? '') : (editingAcc.initialBalance ?? ''))
            : '';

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
                        ${portfolio.benefitBalance > 0 ? `<span class="hub-muted">Benefícios (VR/VA): ${this.brl(portfolio.benefitBalance)}</span>` : ''}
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
                    <form class="hub-inline-form" data-hub-form="save-account">
                        <input type="hidden" name="id" value="${escapeHtml(editingAcc?.id || '')}">
                        <input type="text" name="name" value="${escapeHtml(editingAcc?.name || '')}" placeholder="Nome (ex: Nubank, Mercado Pago)" required>
                        <select name="type" data-hub-role="account-type-select">
                            <option value="checking" ${formType === 'checking' ? 'selected' : ''}>Conta Corrente</option>
                            <option value="credit_card" ${formType === 'credit_card' ? 'selected' : ''}>Cartão de Crédito</option>
                            <option value="benefit" ${formType === 'benefit' ? 'selected' : ''}>VR / Benefício</option>
                            <option value="savings" ${formType === 'savings' ? 'selected' : ''}>Poupança</option>
                            <option value="cash" ${formType === 'cash' ? 'selected' : ''}>Carteira</option>
                        </select>
                        <input type="text" name="initialBalance" value="${amountFieldVal !== '' ? String(amountFieldVal).replace('.', ',') : ''}" placeholder="${isFormCard ? 'Limite total (R$)' : 'Saldo inicial (R$)'}">
                        <input type="number" name="closingDay" min="1" max="28" value="${editingAcc?.closingDay || ''}" placeholder="Dia fechamento (cartão)" style="display:${isFormCard ? '' : 'none'};">
                        <input type="number" name="dueDay" min="1" max="31" value="${editingAcc?.dueDay || ''}" placeholder="Dia vencimento (cartão)" style="display:${isFormCard ? '' : 'none'};">
                        <label class="hub-inline-check" style="display:${isFormCard ? 'none' : 'inline-flex'};">
                            <input type="checkbox" name="includeInTotalBalance" ${(editingAcc ? editingAcc.includeInTotalBalance !== false : formType !== 'benefit') ? 'checked' : ''}>
                            <span>Somar no saldo principal</span>
                        </label>
                        <div class="hub-actions-row">
                            <button type="submit" class="btn btn-primary hub-btn-sm">${editingAcc ? 'Atualizar' : 'Salvar conta'}</button>
                            ${editingAcc ? `<button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-account-form">Cancelar</button>` : ''}
                        </div>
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
                                        <div class="hub-muted">
                                            ${escapeHtml(ACCOUNT_TYPE_LABELS[s.account.type] || s.account.type)}
                                            ${s.account.includeInTotalBalance === false ? ' · Fora do saldo' : ''}
                                        </div>
                                    </div>
                                    <div class="hub-actions-row">
                                        <strong style="color:${s.currentBalance >= 0 ? 'var(--income-color)' : 'var(--expense-color)'}; font-variant-numeric:tabular-nums;">${this.brl(s.currentBalance)}</strong>
                                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="filter-account" data-id="${escapeHtml(s.account.id)}">Extrato</button>
                                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-account" data-id="${escapeHtml(s.account.id)}">Editar</button>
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
                                    <div class="hub-row-item" style="flex-direction:column; align-items:stretch; gap:0.55rem;">
                                        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
                                            <div>
                                                <strong>${escapeHtml(c.account.name)}</strong>
                                                <div class="hub-muted">Fecha dia ${c.account.closingDay || '—'} · Vence dia ${c.account.dueDay || '—'}</div>
                                            </div>
                                            <div class="hub-actions-row">
                                                <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="open-card-invoices" data-id="${escapeHtml(c.account.id)}">Faturas</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-account" data-id="${escapeHtml(c.account.id)}">Editar</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-account" data-id="${escapeHtml(c.account.id)}">Excluir</button>
                                            </div>
                                        </div>
                                        <div style="display:flex; justify-content:space-between; font-size:0.88rem;">
                                            <span>Fatura aberta: <strong style="color:${c.openInvoiceAmount > 0 ? 'var(--expense-color)' : 'var(--income-color)'};">${this.brl(c.openInvoiceAmount)}</strong></span>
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
        const bankAccounts = (this.fm.accounts || []).filter(a => !a.archived && a.type !== 'credit_card');
        const editingGoal = this.editingGoalId
            ? (this.fm.goals || []).find(g => g.id === this.editingGoalId) || null
            : null;
        const editingInv = this.editingInvestmentId
            ? (this.fm.investments || []).find(i => i.id === this.editingInvestmentId) || null
            : null;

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
                        <form class="hub-inline-form" data-hub-form="save-goal">
                            <input type="hidden" name="id" value="${escapeHtml(editingGoal?.id || '')}">
                            <input type="text" name="name" value="${escapeHtml(editingGoal?.name || '')}" placeholder="Objetivo (ex: Reserva, Viagem)" required>
                            <input type="text" name="targetAmount" value="${editingGoal ? String(editingGoal.targetAmount ?? '').replace('.', ',') : ''}" placeholder="Valor-alvo (R$)" required>
                            <input type="text" name="currentAmount" value="${editingGoal ? String(editingGoal.currentAmount ?? '').replace('.', ',') : ''}" placeholder="Já guardado (R$)">
                            <input type="date" name="targetDate" value="${escapeHtml(editingGoal?.targetDate || '')}" title="Prazo opcional">
                            <div class="hub-actions-row">
                                <button type="submit" class="btn btn-primary hub-btn-sm">${editingGoal ? 'Atualizar meta' : 'Criar meta'}</button>
                                ${editingGoal ? `<button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-goal-form">Cancelar</button>` : ''}
                            </div>
                        </form>
                    ` : ''}
                    ${goalSummaries.length === 0 ? `<p class="hub-muted">Nenhuma meta criada ainda. Crie uma caixinha acima!</p>` : `
                        <div class="hub-grid-2">
                            ${goalSummaries.map(gs => {
                                const g = gs.goal;
                                const isAdjusting = this.adjustingGoalId === g.id;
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
                                                <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="open-goal-adjust" data-mode="deposit" data-id="${escapeHtml(g.id)}">+ Aportar</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="open-goal-adjust" data-mode="withdraw" data-id="${escapeHtml(g.id)}">Resgatar</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-goal" data-id="${escapeHtml(g.id)}">Editar</button>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-goal" data-id="${escapeHtml(g.id)}">Excluir</button>
                                            </div>
                                        </div>
                                        ${isAdjusting ? `
                                            <form class="hub-inline-form" data-hub-form="adjust-goal" data-goal-id="${escapeHtml(g.id)}" data-mode="${this.adjustingGoalMode}">
                                                <input type="text" name="amount" placeholder="Valor (R$)" required>
                                                <select name="linkedAccountId">
                                                    <option value="">Não alterar saldo de conta</option>
                                                    ${bankAccounts.map(a => `<option value="${escapeHtml(a.id)}">${this.adjustingGoalMode === 'deposit' ? 'Debitar de' : 'Creditar em'}: ${escapeHtml(a.name)}</option>`).join('')}
                                                </select>
                                                <div class="hub-actions-row">
                                                    <button type="submit" class="btn btn-primary hub-btn-sm">${this.adjustingGoalMode === 'deposit' ? 'Confirmar aporte' : 'Confirmar resgate'}</button>
                                                    <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="close-goal-adjust">Cancelar</button>
                                                </div>
                                            </form>
                                        ` : ''}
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
                        <form class="hub-inline-form" data-hub-form="save-investment">
                            <input type="hidden" name="id" value="${escapeHtml(editingInv?.id || '')}">
                            <input type="text" name="name" value="${escapeHtml(editingInv?.name || '')}" placeholder="Ativo (ex: CDB Nubank)" required>
                            <select name="category">
                                ${Object.entries(INVESTMENT_CATEGORY_LABELS).map(([k, v]) => `<option value="${k}" ${(editingInv?.category || 'cdb') === k ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}
                            </select>
                            <input type="text" name="institution" value="${escapeHtml(editingInv?.institution || '')}" placeholder="Corretora / Banco (opcional)">
                            <input type="text" name="investedAmount" value="${editingInv ? String(editingInv.investedAmount ?? '').replace('.', ',') : ''}" placeholder="Aportado (R$)" required>
                            <input type="text" name="currentAmount" value="${editingInv ? String(editingInv.currentAmount ?? '').replace('.', ',') : ''}" placeholder="Valor atual (R$)" required>
                            <div class="hub-actions-row">
                                <button type="submit" class="btn btn-primary hub-btn-sm">${editingInv ? 'Atualizar' : 'Salvar'}</button>
                                ${editingInv ? `<button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-inv-form">Cancelar</button>` : ''}
                            </div>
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
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-inv" data-id="${escapeHtml(inv.id)}">Editar</button>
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
            const isOwner = activeSpace.ownerUid === uid;
            const otherMembers = summary.memberBalances
                .map(m => m.member)
                .filter(m => m.uid !== uid);

            return `
                <div class="hub-section">
                    <div class="hub-card-header">
                        <div class="hub-actions-row">
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-back">← Voltar</button>
                            <h4 class="hub-card-title">${escapeHtml(activeSpace.name)}</h4>
                            <span class="hub-badge">Código: FIN-${escapeHtml(activeSpace.inviteCode || '')}</span>
                        </div>
                        <div class="hub-actions-row">
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="export-group-csv" data-id="${escapeHtml(activeSpace.id)}">Exportar CSV</button>
                            ${isOwner ? `
                                <button type="button" class="btn btn-danger hub-btn-sm" data-hub-action="delete-group" data-id="${escapeHtml(activeSpace.id)}">Excluir grupo</button>
                            ` : `
                                <button type="button" class="btn btn-danger hub-btn-sm" data-hub-action="leave-group" data-id="${escapeHtml(activeSpace.id)}">Sair do grupo</button>
                            `}
                        </div>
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
                                            <div class="hub-actions-row">
                                                <strong>${this.brl(s.amount)}</strong>
                                                ${s.from.uid === uid ? `
                                                    <button type="button" class="btn btn-primary hub-btn-sm"
                                                        data-hub-action="quick-settle"
                                                        data-space-id="${escapeHtml(activeSpace.id)}"
                                                        data-to-uid="${escapeHtml(s.to.uid)}"
                                                        data-to-name="${escapeHtml(s.to.displayName)}"
                                                        data-amount="${s.amount}">
                                                        Quitar
                                                    </button>
                                                ` : ''}
                                            </div>
                                        </div>
                                    `).join('')}
                                </div>
                            `}
                        </div>
                    </div>

                    <div class="hub-card">
                        <h4 class="hub-card-title">Novo lançamento no grupo</h4>
                        <form class="hub-inline-form" data-hub-form="new-group-entry" data-space-id="${escapeHtml(activeSpace.id)}">
                            <select name="kind" data-hub-role="group-entry-kind">
                                <option value="expense">Despesa</option>
                                <option value="contribution">Entrada / Cota</option>
                                ${otherMembers.length > 0 ? `<option value="settlement">Acerto de contas</option>` : ''}
                            </select>
                            ${otherMembers.length > 0 ? `
                                <select name="recipientUid" style="display:none;">
                                    ${otherMembers.map(m => `<option value="${escapeHtml(m.uid)}">Para: ${escapeHtml(m.displayName)}</option>`).join('')}
                                </select>
                            ` : ''}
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
                                ${entries.slice(0, 50).map(e => {
                                    const isContrib = e.kind === 'contribution';
                                    const isSettle = e.kind === 'settlement';
                                    const subtitle = isSettle
                                        ? `${this.formatDateBr(e.date)} · Acerto: ${e.paidByName || 'Membro'} → ${e.recipientName || 'Membro'}`
                                        : `${this.formatDateBr(e.date)} · ${isContrib ? 'Entrada de' : 'Pago por'} ${e.paidByName || 'Membro'}`;
                                    return `
                                        <div class="hub-row-item">
                                            <div>
                                                <strong>${escapeHtml(e.description)}</strong>
                                                <div class="hub-muted">${escapeHtml(subtitle)}</div>
                                            </div>
                                            <div class="hub-actions-row">
                                                <strong style="color:${isContrib ? 'var(--income-color)' : isSettle ? 'var(--primary)' : 'var(--expense-color)'};">
                                                    ${isContrib ? '+' : isSettle ? '⇄ ' : '−'}${this.brl(e.amount)}
                                                </strong>
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="delete-group-entry" data-space-id="${escapeHtml(activeSpace.id)}" data-id="${escapeHtml(e.id)}">Excluir</button>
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

    _handleChange(e) {
        const typeSelect = e.target.closest('[data-hub-role="account-type-select"]');
        if (typeSelect) {
            const form = typeSelect.closest('form');
            if (!form) return;
            const isCard = typeSelect.value === 'credit_card';
            const closing = form.querySelector('[name="closingDay"]');
            const due = form.querySelector('[name="dueDay"]');
            const bal = form.querySelector('[name="initialBalance"]');
            const incWrap = form.querySelector('.hub-inline-check');
            const incCheck = form.querySelector('[name="includeInTotalBalance"]');
            if (closing) closing.style.display = isCard ? '' : 'none';
            if (due) due.style.display = isCard ? '' : 'none';
            if (bal) bal.placeholder = isCard ? 'Limite total (R$)' : 'Saldo inicial (R$)';
            if (incWrap) incWrap.style.display = isCard ? 'none' : 'inline-flex';
            if (incCheck && !form.querySelector('[name="id"]')?.value) {
                incCheck.checked = typeSelect.value !== 'benefit';
            }
            return;
        }

        const kindSelect = e.target.closest('[data-hub-role="group-entry-kind"]');
        if (kindSelect) {
            const form = kindSelect.closest('form');
            const recSelect = form?.querySelector('[name="recipientUid"]');
            const descInput = form?.querySelector('[name="description"]');
            const isSettle = kindSelect.value === 'settlement';
            if (recSelect) recSelect.style.display = isSettle ? '' : 'none';
            if (descInput) descInput.placeholder = isSettle ? 'Descrição (ex: Acerto Pix)' : 'Descrição (ex: Mercado)';
        }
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
                const ym = this.healthYm || formatYm(new Date().getFullYear(), new Date().getMonth() + 1);
                const monthTxs = this.fm.transactions.filter(t => String(t.date || '').startsWith(ym));
                const accById = Object.fromEntries((this.fm.accounts || []).map(a => [a.id, a]));
                this.downloadCsv(`koban_extrato_${ym}.csv`, buildPersonalCsv(monthTxs, accById));
            } else if (action === 'remove-cat-budget') {
                await this.fm.setCategoryBudget(btn.dataset.key, null);
                this.onToast('Limite removido.', 'success');
                this.render();
            } else if (action === 'toggle-account-form') {
                this.showAccountForm = !this.showAccountForm;
                if (!this.showAccountForm) this.editingAccountId = null;
                this.render();
            } else if (action === 'cancel-account-form') {
                this.showAccountForm = false;
                this.editingAccountId = null;
                this.render();
            } else if (action === 'edit-account') {
                this.inspectingCardId = null;
                this.editingAccountId = btn.dataset.id;
                this.showAccountForm = true;
                this.render();
            } else if (action === 'filter-account') {
                this.options.onFilterAccountTransactions?.(btn.dataset.id);
            } else if (action === 'open-card-invoices') {
                this.inspectingCardId = btn.dataset.id;
                this.selectedInvoiceCycle = null;
                this.render();
            } else if (action === 'close-card-invoices') {
                this.inspectingCardId = null;
                this.selectedInvoiceCycle = null;
                this.render();
            } else if (action === 'select-invoice-cycle') {
                this.selectedInvoiceCycle = btn.dataset.cycle;
                this.render();
            } else if (action === 'pay-invoice' || action === 'reopen-invoice') {
                const card = (this.fm.accounts || []).find(a => a.id === btn.dataset.cardId);
                if (!card) return;
                const invoices = computeCardInvoices(card, this.fm.transactions);
                const inv = invoices.find(i => i.cycleKey === btn.dataset.cycle);
                if (!inv) return;
                const markPaid = action === 'pay-invoice';
                const ids = markPaid ? inv.openTransactionIds : inv.allExpenseIds;
                await this.fm.setInvoicePaid(ids, markPaid);
                this.onToast(markPaid ? 'Fatura marcada como paga!' : 'Fatura reaberta.', 'success');
                this._notifyDataChanged();
                this.render();
            } else if (action === 'delete-account') {
                if (!window.confirm('Deseja excluir esta conta/cartão? Os lançamentos existentes serão preservados.')) return;
                await this.fm.deleteAccount(btn.dataset.id);
                if (this.editingAccountId === btn.dataset.id) {
                    this.editingAccountId = null;
                    this.showAccountForm = false;
                }
                this.onToast('Conta removida.', 'success');
                this._notifyDataChanged();
                this.render();
            } else if (action === 'toggle-goal-form') {
                this.showGoalForm = !this.showGoalForm;
                if (!this.showGoalForm) this.editingGoalId = null;
                this.render();
            } else if (action === 'cancel-goal-form') {
                this.showGoalForm = false;
                this.editingGoalId = null;
                this.render();
            } else if (action === 'edit-goal') {
                this.editingGoalId = btn.dataset.id;
                this.showGoalForm = true;
                this.render();
            } else if (action === 'open-goal-adjust') {
                this.adjustingGoalId = btn.dataset.id;
                this.adjustingGoalMode = btn.dataset.mode === 'withdraw' ? 'withdraw' : 'deposit';
                this.render();
            } else if (action === 'close-goal-adjust') {
                this.adjustingGoalId = null;
                this.render();
            } else if (action === 'delete-goal') {
                if (!window.confirm('Deseja excluir esta meta?')) return;
                await this.fm.deleteGoal(btn.dataset.id);
                this.onToast('Meta removida.', 'success');
                this.render();
            } else if (action === 'toggle-inv-form') {
                this.showInvestmentForm = !this.showInvestmentForm;
                if (!this.showInvestmentForm) this.editingInvestmentId = null;
                this.render();
            } else if (action === 'cancel-inv-form') {
                this.showInvestmentForm = false;
                this.editingInvestmentId = null;
                this.render();
            } else if (action === 'edit-inv') {
                this.editingInvestmentId = btn.dataset.id;
                this.showInvestmentForm = true;
                this.render();
            } else if (action === 'delete-inv') {
                if (!window.confirm('Deseja excluir este investimento?')) return;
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
            } else if (action === 'quick-settle') {
                const space = (this.fm.sharedSpaces || []).find(s => s.id === btn.dataset.spaceId);
                if (!space) return;
                const amt = Number(btn.dataset.amount) || 0;
                if (amt <= 0) return;
                await this.fm.saveSharedEntry(space, {
                    kind: 'settlement',
                    description: `Acerto para ${btn.dataset.toName || 'membro'}`,
                    amount: amt,
                    date: todayString(),
                    recipientUid: btn.dataset.toUid,
                    recipientName: btn.dataset.toName
                });
                this.onToast('Acerto registrado!', 'success');
                this.render();
            } else if (action === 'delete-group-entry') {
                await this.fm.deleteSharedEntry(btn.dataset.spaceId, btn.dataset.id);
                this.onToast('Lançamento removido do grupo.', 'success');
                this.render();
            } else if (action === 'leave-group') {
                if (!window.confirm('Deseja sair deste grupo compartilhado?')) return;
                await this.fm.leaveSharedSpace(btn.dataset.id);
                this.selectedGroupId = null;
                this.onToast('Você saiu do grupo.', 'success');
                this.render();
            } else if (action === 'delete-group') {
                if (!window.confirm('Excluir este grupo e todos os seus lançamentos? Essa ação não pode ser desfeita.')) return;
                await this.fm.deleteSharedSpace(btn.dataset.id);
                this.selectedGroupId = null;
                this.onToast('Grupo excluído.', 'success');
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
            } else if (kind === 'save-account') {
                const id = String(fd.get('id') || '').trim() || undefined;
                const name = String(fd.get('name') || '').trim();
                const type = String(fd.get('type') || 'checking');
                const val = this.fm._parseAmount(fd.get('initialBalance')) || 0;
                const closingDay = Number(fd.get('closingDay')) || null;
                const dueDay = Number(fd.get('dueDay')) || null;
                const includeInTotalBalance = type !== 'credit_card' && form.querySelector('[name="includeInTotalBalance"]')?.checked !== false;
                await this.fm.saveAccount({
                    id,
                    name,
                    type,
                    initialBalance: type === 'credit_card' ? 0 : val,
                    creditLimit: type === 'credit_card' && val > 0 ? val : null,
                    closingDay: type === 'credit_card' ? closingDay : null,
                    dueDay: type === 'credit_card' ? dueDay : null,
                    includeInTotalBalance
                });
                this.showAccountForm = false;
                this.editingAccountId = null;
                this.onToast(id ? 'Conta atualizada!' : 'Conta cadastrada!', 'success');
                this._notifyDataChanged();
                this.render();
            } else if (kind === 'save-goal') {
                const id = String(fd.get('id') || '').trim() || undefined;
                const name = String(fd.get('name') || '').trim();
                const targetAmount = this.fm._parseAmount(fd.get('targetAmount'));
                const currentAmount = this.fm._parseAmount(fd.get('currentAmount')) || 0;
                const targetDate = String(fd.get('targetDate') || '').trim() || null;
                if (!targetAmount || targetAmount <= 0) return this.onToast('Informe um valor-alvo válido.', 'error');
                await this.fm.saveGoal({ id, name, targetAmount, currentAmount, targetDate });
                this.showGoalForm = false;
                this.editingGoalId = null;
                this.onToast(id ? 'Meta atualizada!' : 'Meta criada!', 'success');
                this.render();
            } else if (kind === 'adjust-goal') {
                const goalId = form.dataset.goalId;
                const isDeposit = form.dataset.mode !== 'withdraw';
                const amt = this.fm._parseAmount(fd.get('amount'));
                const linkedAccountId = String(fd.get('linkedAccountId') || '').trim() || null;
                if (!amt || amt <= 0) return this.onToast('Informe um valor maior que zero.', 'error');
                await this.fm.adjustGoal(goalId, amt, isDeposit, linkedAccountId);
                this.adjustingGoalId = null;
                this.onToast(isDeposit ? 'Aporte guardado na meta!' : 'Resgate registrado!', 'success');
                this._notifyDataChanged();
                this.render();
            } else if (kind === 'save-investment') {
                const id = String(fd.get('id') || '').trim() || undefined;
                const name = String(fd.get('name') || '').trim();
                const category = String(fd.get('category') || 'cdb');
                const institution = String(fd.get('institution') || '').trim();
                const investedAmount = this.fm._parseAmount(fd.get('investedAmount')) || 0;
                const currentAmount = this.fm._parseAmount(fd.get('currentAmount')) || investedAmount;
                await this.fm.saveInvestment({ id, name, category, institution, investedAmount, currentAmount });
                this.showInvestmentForm = false;
                this.editingInvestmentId = null;
                this.onToast(id ? 'Investimento atualizado!' : 'Investimento adicionado!', 'success');
                this._notifyDataChanged();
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
                const entryKind = String(fd.get('kind') || 'expense');
                const recipientUid = entryKind === 'settlement' ? String(fd.get('recipientUid') || '').trim() || null : null;
                const recipientName = recipientUid ? (space.members?.[recipientUid]?.displayName || 'Membro') : null;
                await this.fm.saveSharedEntry(space, {
                    kind: entryKind,
                    description: String(fd.get('description') || '').trim(),
                    amount,
                    date: String(fd.get('date') || todayString()),
                    recipientUid,
                    recipientName
                });
                this.onToast(entryKind === 'settlement' ? 'Acerto registrado!' : 'Lançamento adicionado ao grupo!', 'success');
                this.render();
            }
        } catch (err) {
            console.error(err);
            this.onToast(err?.message || 'Erro ao salvar.', 'error');
        }
    }
}
