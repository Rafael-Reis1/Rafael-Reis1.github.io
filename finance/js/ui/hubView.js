import { CATEGORY_NAMES, CATEGORIES } from '../utils/constants.js';
import { escapeHtml, formatBrlInput, formatBrlNumber, todayString } from '../utils/helpers.js';
import { renderCategoryBadge } from '../utils/categoryIcons.js';
import {
    ACCOUNT_TYPE_LABELS,
    INVESTMENT_CATEGORY_LABELS,
    SHARED_SPACE_TYPE_LABELS,
    buildPersonalCsv,
    buildSharedChargeMessage,
    buildSharedInviteLink,
    buildSharedSpaceCsv,
    computeBillingCycle,
    computeCardInvoices,
    computeCashFlowForecast,
    computePortfolioSummary,
    evaluateCategoryBudgets,
    evaluateFinancialHealth,
    extractInviteCode,
    formatYm,
    longMonthLabel,
    stepYearMonth,
    summarizeSavingsGoals,
    summarizeSharedSpace
} from '../domain/planningDomain.js';

const ICON_ARROW_LEFT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>';
const ICON_ARROW_RIGHT_INLINE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px; margin:0 2px; opacity:0.75;"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>';
const ICON_CHEVRON_LEFT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
const ICON_CHEVRON_RIGHT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>';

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
        this.selectedGroupCycle = null;
        this.selectedGroupMonth = null;
        this.groupKindFilter = 'all';
        this.showGroupInvitePanel = false;
        this.editingGroupMemberUid = null;
        this.editingGroupEntryId = null;
        this.settlingSuggestion = null;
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
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.groupKindFilter = 'all';
                this.showGroupInvitePanel = false;
                this.editingGroupMemberUid = null;
                this.editingGroupEntryId = null;
                this.settlingSuggestion = null;
                this.inspectingCardId = null;
                this.selectedInvoiceCycle = null;
                this.render();
            });
        }
        if (this.content) {
            this.content.addEventListener('click', (e) => this._handleClick(e));
            this.content.addEventListener('submit', (e) => this._handleSubmit(e));
            this.content.addEventListener('change', (e) => this._handleChange(e));
            this.content.addEventListener('input', (e) => this._handleInput(e));
        }
    }

    open(tab = 'health') {
        this.activeTab = tab;
        this.selectedGroupId = null;
        this.selectedGroupCycle = null;
        this.selectedGroupMonth = null;
        this.groupKindFilter = 'all';
        this.showGroupInvitePanel = false;
        this.editingGroupMemberUid = null;
        this.editingGroupEntryId = null;
        this.settlingSuggestion = null;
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
                    <input type="text" name="limitAmount" inputmode="numeric" data-currency-input="brl" placeholder="Teto mensal (ex: 800,00)" required>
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
                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="close-card-invoices">${ICON_ARROW_LEFT} Voltar</button>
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
                        <input type="text" name="initialBalance" inputmode="${isFormCard ? 'numeric' : 'decimal'}" data-currency-input="${isFormCard ? 'brl' : 'brl-signed'}" value="${amountFieldVal !== '' ? escapeHtml(formatBrlNumber(amountFieldVal)) : ''}" placeholder="${isFormCard ? 'Limite total (R$)' : 'Saldo inicial (R$)'}">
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
                            <input type="text" name="targetAmount" inputmode="numeric" data-currency-input="brl" value="${editingGoal ? escapeHtml(formatBrlNumber(editingGoal.targetAmount)) : ''}" placeholder="Valor-alvo (R$)" required>
                            <input type="text" name="currentAmount" inputmode="numeric" data-currency-input="brl" value="${editingGoal ? escapeHtml(formatBrlNumber(editingGoal.currentAmount)) : ''}" placeholder="Já guardado (R$)">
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
                                                <input type="text" name="amount" inputmode="numeric" data-currency-input="brl" placeholder="Valor (R$)" required>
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
                            <input type="text" name="investedAmount" inputmode="numeric" data-currency-input="brl" value="${editingInv ? escapeHtml(formatBrlNumber(editingInv.investedAmount)) : ''}" placeholder="Aportado (R$)" required>
                            <input type="text" name="currentAmount" inputmode="numeric" data-currency-input="brl" value="${editingInv ? escapeHtml(formatBrlNumber(editingInv.currentAmount)) : ''}" placeholder="Valor atual (R$)" required>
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
        const activeAccounts = (this.fm.accounts || []).filter(a => !a.archived);
        const payAccounts = activeAccounts
            .filter(a => a.type !== 'benefit')
            .sort((a, b) => (a.type === 'credit_card' ? 1 : 0) - (b.type === 'credit_card' ? 1 : 0));
        const receiveAccounts = activeAccounts.filter(a => a.type !== 'credit_card' && a.type !== 'benefit');

        if (activeSpace) {
            const allEntries = this.fm.sharedEntriesBySpaceId[activeSpace.id] || [];
            const isSharedCard = activeSpace.type === 'shared_card';
            const activeCycle = isSharedCard
                ? (this.selectedGroupCycle || computeBillingCycle(todayString(), activeSpace.closingDay))
                : null;
            const activeMonth = !isSharedCard ? this.selectedGroupMonth : null;
            const summary = summarizeSharedSpace(activeSpace, allEntries, uid, activeCycle, activeMonth);
            const scopedEntries = summary.scopedEntries || allEntries;
            const entries = this.groupKindFilter === 'all'
                ? scopedEntries
                : scopedEntries.filter(e => (e.kind || 'expense') === this.groupKindFilter);
            const kindsPresent = Array.from(new Set(scopedEntries.map(e => e.kind || 'expense')));
            const balanceStatus = summary.poolBalance > 0.01 ? 'Positivo' : summary.poolBalance < -0.01 ? 'Negativo' : 'Zerado';
            const isOwner = activeSpace.ownerUid === uid;
            const orderedMembers = (activeSpace.memberUids || Object.keys(activeSpace.members || {}))
                .map(mUid => {
                    const m = activeSpace.members?.[mUid] || { uid: mUid, displayName: 'Membro', role: 'member' };
                    return { ...m, uid: mUid, isGuest: Boolean(m.isGuest || String(mUid).startsWith('guest_')) };
                });
            const otherMembers = orderedMembers.filter(m => m.uid !== uid);
            const editingEntry = this.editingGroupEntryId
                ? allEntries.find(e => e.id === this.editingGroupEntryId) || null
                : null;
            const editingKind = editingEntry?.kind || 'expense';
            const editingPayerUid = editingEntry?.paidByUid || uid || orderedMembers[0]?.uid || '';
            const editingSplitMode = editingEntry?.splitMode || 'equal';
            const editingParticipants = new Set(
                (Array.isArray(editingEntry?.participantUids) && editingEntry.participantUids.length > 0)
                    ? editingEntry.participantUids
                    : orderedMembers.map(m => m.uid)
            );
            const editingCustomShares = editingEntry?.customShares || {};
            const editingMember = this.editingGroupMemberUid
                ? orderedMembers.find(m => m.uid === this.editingGroupMemberUid) || null
                : null;
            const pendingSettle = this.settlingSuggestion && this.settlingSuggestion.spaceId === activeSpace.id
                ? this.settlingSuggestion
                : null;
            const settleAccounts = pendingSettle
                ? (pendingSettle.fromUid === uid ? payAccounts : pendingSettle.toUid === uid ? receiveAccounts : [])
                : [];
            const inviteLink = buildSharedInviteLink(activeSpace.inviteCode);
            const periodLabel = isSharedCard && activeCycle
                ? longMonthLabel(activeCycle)
                : (activeMonth ? longMonthLabel(activeMonth) : null);

            return `
                <div class="hub-section">
                    <div class="hub-card-header">
                        <div class="hub-actions-row">
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-back">${ICON_ARROW_LEFT} Voltar</button>
                            <h4 class="hub-card-title">${escapeHtml(activeSpace.name)}</h4>
                            <span class="hub-badge">FIN-${escapeHtml(activeSpace.inviteCode || '')}</span>
                        </div>
                        <div class="hub-actions-row">
                            <button type="button" class="btn btn-primary hub-btn-sm" data-hub-action="toggle-group-invite">
                                ${this.showGroupInvitePanel ? 'Fechar convite' : '+ Convidar / Sem conta'}
                            </button>
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="export-group-csv" data-id="${escapeHtml(activeSpace.id)}">Exportar CSV</button>
                            ${isOwner ? `
                                <button type="button" class="btn btn-danger hub-btn-sm" data-hub-action="delete-group" data-id="${escapeHtml(activeSpace.id)}">Excluir grupo</button>
                            ` : `
                                <button type="button" class="btn btn-danger hub-btn-sm" data-hub-action="leave-group" data-id="${escapeHtml(activeSpace.id)}">Sair do grupo</button>
                            `}
                        </div>
                    </div>

                    ${this.showGroupInvitePanel ? `
                        <div class="hub-card" style="display:flex; flex-direction:column; gap:12px;">
                            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
                                <div>
                                    <strong>Link direto de convite</strong>
                                    <div class="hub-muted" style="font-size:0.82rem; word-break:break-all;">${escapeHtml(inviteLink)}</div>
                                </div>
                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="copy-text" data-copy="${escapeHtml(inviteLink)}" data-toast="Link de convite copiado!">Copiar link</button>
                            </div>
                            <form class="hub-subpanel-form" style="margin-top:0;" data-hub-form="add-group-guest" data-space-id="${escapeHtml(activeSpace.id)}">
                                <div class="hub-subpanel-header">
                                    <span class="hub-subpanel-title">Adicionar pessoa sem conta no Koban</span>
                                    <span class="hub-muted">Se a pessoa instalar o Koban depois, poderá vincular este perfil à conta dela.</span>
                                </div>
                                <div class="hub-entry-grid-meta">
                                    <label class="hub-field">
                                        <span class="hub-field-label">Nome</span>
                                        <input type="text" name="guestName" placeholder="Ex.: João, Mãe..." required>
                                    </label>
                                    <label class="hub-field">
                                        <span class="hub-field-label">Chave Pix (opcional)</span>
                                        <input type="text" name="guestPix" placeholder="CPF, e-mail, celular ou aleatória">
                                    </label>
                                </div>
                                <div class="hub-subpanel-actions">
                                    <div class="hub-subpanel-actions-right">
                                        <button type="submit" class="btn btn-primary hub-btn-sm">Adicionar participante</button>
                                    </div>
                                </div>
                            </form>
                        </div>
                    ` : ''}

                    ${isSharedCard && activeCycle ? `
                        <div class="hub-card" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-cycle-step" data-delta="-1" data-cycle="${escapeHtml(activeCycle)}" aria-label="Fatura anterior">${ICON_CHEVRON_LEFT}</button>
                            <div style="text-align:center;">
                                <div class="hub-muted" style="font-size:0.78rem;">Fatura selecionada</div>
                                <strong>${escapeHtml(longMonthLabel(activeCycle))}</strong>
                            </div>
                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-cycle-step" data-delta="1" data-cycle="${escapeHtml(activeCycle)}" aria-label="Próxima fatura">${ICON_CHEVRON_RIGHT}</button>
                        </div>
                    ` : allEntries.length > 0 ? `
                        <div class="hub-card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                            <div class="hub-actions-row">
                                <button type="button" class="btn ${!activeMonth ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-month-all">Tudo</button>
                                <button type="button" class="btn ${activeMonth ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-month-enable">Por mês</button>
                            </div>
                            ${activeMonth ? `
                                <div class="hub-actions-row">
                                    <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-month-step" data-delta="-1" aria-label="Mês anterior">${ICON_CHEVRON_LEFT}</button>
                                    <strong>${escapeHtml(longMonthLabel(activeMonth))}</strong>
                                    <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="group-month-step" data-delta="1" aria-label="Próximo mês">${ICON_CHEVRON_RIGHT}</button>
                                </div>
                            ` : `<span class="hub-muted" style="font-size:0.82rem;">Mostrando todo o histórico</span>`}
                        </div>
                    ` : ''}

                    <div class="hub-grid-3">
                        ${isSharedCard ? `
                            <div class="hub-card">
                                <span class="hub-kpi-label">Total da fatura</span>
                                <span class="hub-kpi-value">${this.brl(summary.totalExpenses)}</span>
                            </div>
                            <div class="hub-card">
                                <span class="hub-kpi-label">Sua parte</span>
                                <span class="hub-kpi-value">${this.brl(summary.myShareTotal)}</span>
                            </div>
                            <div class="hub-card">
                                <span class="hub-kpi-label">Seu acerto</span>
                                <span class="hub-kpi-value ${summary.myBalance >= 0 ? 'positive' : 'negative'}">${summary.myBalance > 0 ? '+' : ''}${this.brl(summary.myBalance)}</span>
                            </div>
                        ` : `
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
                        `}
                    </div>

                    ${summary.categoryBreakdown.length >= 2 ? `
                        <div class="hub-card">
                            <h4 class="hub-card-title">Gastos por categoria</h4>
                            <div style="display:flex; height:8px; border-radius:999px; overflow:hidden; gap:2px; margin:8px 0;">
                                ${summary.categoryBreakdown.slice(0, 5).map((cat, idx) => {
                                    const palette = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#38bdf8'];
                                    return `<div style="flex:${Math.max(0.04, cat.fraction)}; background:${palette[idx % palette.length]};"></div>`;
                                }).join('')}
                            </div>
                            <div style="display:flex; flex-wrap:wrap; gap:10px; font-size:0.82rem;">
                                ${summary.categoryBreakdown.slice(0, 4).map(cat => `
                                    <span class="hub-muted">
                                        <strong>${escapeHtml(CATEGORY_NAMES[cat.categoryKey] || cat.categoryKey)}</strong> ${Math.round(cat.fraction * 100)}% · ${this.brl(cat.amount)}
                                    </span>
                                `).join('')}
                            </div>
                        </div>
                    ` : ''}

                    <div class="hub-grid-2">
                        <div class="hub-card">
                            <h4 class="hub-card-title">Balanço por membro</h4>
                            <div class="hub-list">
                                ${summary.memberBalances.map(m => {
                                    const isMe = m.member.uid === uid;
                                    const isGuest = Boolean(m.member.isGuest);
                                    const canEdit = isMe || isGuest;
                                    return `
                                        <div class="hub-row-item">
                                            <div>
                                                <span>${escapeHtml(m.member.displayName)}${isMe ? ' (você)' : isGuest ? ' · sem conta' : ''}</span>
                                                ${m.member.pixKey ? `<div class="hub-muted" style="font-size:0.76rem;">Pix: ${escapeHtml(m.member.pixKey)}</div>` : ''}
                                            </div>
                                            <div class="hub-actions-row">
                                                <span class="hub-badge ${m.netBalance > 0.01 ? 'positive' : m.netBalance < -0.01 ? 'negative' : ''}">
                                                    ${m.netBalance > 0.01 ? `A receber +${this.brl(m.netBalance)}` : m.netBalance < -0.01 ? `A pagar ${this.brl(Math.abs(m.netBalance))}` : 'Em dia'}
                                                </span>
                                                ${canEdit ? `
                                                    <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-group-member" data-uid="${escapeHtml(m.member.uid)}">
                                                        ${isMe ? (m.member.pixKey ? 'Pix' : '+ Pix') : 'Gerenciar'}
                                                    </button>
                                                ` : (m.member.pixKey ? `
                                                    <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="copy-text" data-copy="${escapeHtml(m.member.pixKey)}" data-toast="Pix copiado!">Copiar Pix</button>
                                                ` : '')}
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>

                            ${editingMember ? `
                                <form class="hub-subpanel-form" data-hub-form="save-group-member" data-space-id="${escapeHtml(activeSpace.id)}" data-uid="${escapeHtml(editingMember.uid)}">
                                    <div class="hub-subpanel-header">
                                        <span class="hub-subpanel-title">${editingMember.isGuest ? `Editar ${escapeHtml(editingMember.displayName)}` : 'Sua chave Pix neste grupo'}</span>
                                        <span class="hub-muted">${editingMember.isGuest ? 'Participante sem conta no Koban' : 'Usada no botão Copiar Pix e nas cobranças do WhatsApp'}</span>
                                    </div>
                                    <div class="hub-subpanel-fields">
                                        ${editingMember.isGuest ? `<input type="text" name="displayName" value="${escapeHtml(editingMember.displayName)}" placeholder="Nome do participante" required>` : ''}
                                        <input type="text" name="pixKey" value="${escapeHtml(editingMember.pixKey || '')}" placeholder="CPF, e-mail, celular ou chave aleatória">
                                    </div>
                                    <div class="hub-subpanel-actions">
                                        ${editingMember.isGuest ? `
                                            <div class="hub-actions-row">
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="claim-group-guest" data-space-id="${escapeHtml(activeSpace.id)}" data-uid="${escapeHtml(editingMember.uid)}">Vincular à minha conta</button>
                                                <button type="button" class="btn btn-danger hub-btn-sm" data-hub-action="remove-group-guest" data-space-id="${escapeHtml(activeSpace.id)}" data-uid="${escapeHtml(editingMember.uid)}">Remover</button>
                                            </div>
                                        ` : ''}
                                        <div class="hub-subpanel-actions-right">
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-edit-member">Cancelar</button>
                                            <button type="submit" class="btn btn-primary hub-btn-sm">Salvar</button>
                                        </div>
                                    </div>
                                </form>
                            ` : ''}
                        </div>

                        <div class="hub-card">
                            <h4 class="hub-card-title">Quem paga quem</h4>
                            ${summary.settlements.length === 0 ? `<p class="hub-muted">Tudo acertado entre os membros!</p>` : `
                                <div class="hub-list">
                                    ${summary.settlements.map(s => {
                                        const isPayingMe = s.from.uid === uid;
                                        const isReceivingMe = s.to.uid === uid;
                                        const canAct = isPayingMe || isReceivingMe || Boolean(s.from.isGuest || s.to.isGuest);
                                        const receiverPix = s.to.pixKey || '';
                                        const chargeText = buildSharedChargeMessage({
                                            spaceName: activeSpace.name,
                                            debtorName: s.from.displayName,
                                            amount: s.amount,
                                            receiverPixKey: receiverPix,
                                            periodLabel
                                        });
                                        return `
                                            <div class="hub-row-item" style="flex-wrap:wrap; gap:8px;">
                                                <span>${escapeHtml(s.from.displayName)}${ICON_ARROW_RIGHT_INLINE}${escapeHtml(s.to.displayName)} · <strong>${this.brl(s.amount)}</strong></span>
                                                <div class="hub-actions-row">
                                                    ${isPayingMe && receiverPix ? `
                                                        <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="copy-text" data-copy="${escapeHtml(receiverPix)}" data-toast="Chave Pix de ${escapeHtml(s.to.displayName)} copiada!">Copiar Pix</button>
                                                    ` : ''}
                                                    ${isReceivingMe || s.from.isGuest ? `
                                                        <a class="btn btn-secondary hub-btn-sm" href="https://wa.me/?text=${encodeURIComponent(chargeText)}" target="_blank" rel="noopener">Cobrar</a>
                                                    ` : ''}
                                                    ${canAct ? `
                                                        <button type="button" class="btn btn-primary hub-btn-sm"
                                                            data-hub-action="open-settle-confirm"
                                                            data-space-id="${escapeHtml(activeSpace.id)}"
                                                            data-from-uid="${escapeHtml(s.from.uid)}"
                                                            data-from-name="${escapeHtml(s.from.displayName)}"
                                                            data-to-uid="${escapeHtml(s.to.uid)}"
                                                            data-to-name="${escapeHtml(s.to.displayName)}"
                                                            data-to-pix="${escapeHtml(receiverPix)}"
                                                            data-amount="${s.amount}">
                                                            Acertar
                                                        </button>
                                                    ` : ''}
                                                </div>
                                            </div>
                                        `;
                                    }).join('')}
                                </div>
                            `}

                            ${pendingSettle ? `
                                <form class="hub-subpanel-form" data-hub-form="confirm-settle" data-space-id="${escapeHtml(activeSpace.id)}">
                                    <div class="hub-subpanel-header">
                                        <span class="hub-subpanel-title">Confirmar acerto · ${this.brl(pendingSettle.amount)}</span>
                                        <span class="hub-muted">
                                            ${escapeHtml(pendingSettle.fromName)}${ICON_ARROW_RIGHT_INLINE}${escapeHtml(pendingSettle.toName)}${periodLabel ? ` (${escapeHtml(periodLabel)})` : ''}
                                        </span>
                                        ${pendingSettle.fromUid === uid && pendingSettle.toPix ? `<span class="hub-muted">Pix de ${escapeHtml(pendingSettle.toName)}: <strong>${escapeHtml(pendingSettle.toPix)}</strong></span>` : ''}
                                    </div>
                                    ${settleAccounts.length > 0 ? `
                                        <div class="hub-subpanel-fields">
                                            <select name="personalAccountId">
                                                ${settleAccounts.map(acc => `
                                                    <option value="${escapeHtml(acc.id)}">
                                                        ${pendingSettle.fromUid === uid
                                                            ? (acc.type === 'credit_card' ? `Cartão (Pix no crédito): ${escapeHtml(acc.name)}` : `Descontar de: ${escapeHtml(acc.name)}`)
                                                            : `Creditar em: ${escapeHtml(acc.name)}`}
                                                    </option>
                                                `).join('')}
                                                <option value="">Apenas registrar no grupo (sem lançar no extrato)</option>
                                            </select>
                                        </div>
                                    ` : ''}
                                    <div class="hub-subpanel-actions">
                                        <div class="hub-subpanel-actions-right">
                                            <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-settle-confirm">Cancelar</button>
                                            <button type="submit" class="btn btn-primary hub-btn-sm">Confirmar</button>
                                        </div>
                                    </div>
                                </form>
                            ` : ''}
                        </div>
                    </div>

                    <div class="hub-card">
                        <div class="hub-card-header">
                            <h4 class="hub-card-title">${editingEntry ? 'Editar lançamento do grupo' : 'Novo lançamento no grupo'}</h4>
                            ${editingEntry ? `<button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="cancel-edit-group-entry">Cancelar edição</button>` : ''}
                        </div>
                        <form class="hub-entry-form" data-hub-form="new-group-entry" data-space-id="${escapeHtml(activeSpace.id)}">
                            <input type="hidden" name="entryId" value="${escapeHtml(editingEntry?.id || '')}">

                            <div class="hub-entry-grid-primary">
                                <label class="hub-field">
                                    <span class="hub-field-label">Descrição</span>
                                    <input type="text" name="description" value="${escapeHtml(editingEntry?.description || '')}" placeholder="${editingKind === 'settlement' ? 'Ex.: Acerto Pix' : 'Ex.: Mercado, Churrasco, Uber...'}" required>
                                </label>
                                <label class="hub-field">
                                    <span class="hub-field-label">Valor (R$)</span>
                                    <input type="text" name="amount" inputmode="numeric" data-currency-input="brl" value="${editingEntry ? escapeHtml(formatBrlNumber(editingEntry.amount)) : ''}" placeholder="0,00" required>
                                </label>
                                <label class="hub-field">
                                    <span class="hub-field-label">Data</span>
                                    <input type="date" name="date" value="${escapeHtml(editingEntry?.date || todayString())}" required>
                                </label>
                            </div>

                            <div class="hub-entry-grid-meta">
                                <label class="hub-field">
                                    <span class="hub-field-label">Tipo</span>
                                    <select name="kind" data-hub-role="group-entry-kind">
                                        <option value="expense" ${editingKind === 'expense' ? 'selected' : ''}>Despesa</option>
                                        ${!isSharedCard ? `<option value="contribution" ${editingKind === 'contribution' ? 'selected' : ''}>Entrada / Cota</option>` : ''}
                                        ${orderedMembers.length > 1 ? `<option value="settlement" ${editingKind === 'settlement' ? 'selected' : ''}>Acerto de contas</option>` : ''}
                                    </select>
                                </label>
                                <label class="hub-field" data-hub-role="group-category-field" style="${editingKind === 'expense' ? '' : 'display:none;'}">
                                    <span class="hub-field-label">Categoria</span>
                                    <select name="category">
                                        ${Object.keys(CATEGORIES.expense || {}).map(catKey => `
                                            <option value="${escapeHtml(catKey)}" ${(editingEntry?.category || 'outros') === catKey ? 'selected' : ''}>${escapeHtml(CATEGORY_NAMES[catKey] || catKey)}</option>
                                        `).join('')}
                                    </select>
                                </label>
                                ${orderedMembers.length > 1 ? `
                                    <label class="hub-field">
                                        <span class="hub-field-label">Quem pagou / transferiu</span>
                                        <select name="paidByUid">
                                            ${orderedMembers.map(m => `<option value="${escapeHtml(m.uid)}" ${m.uid === editingPayerUid ? 'selected' : ''}>${escapeHtml(m.displayName)}</option>`).join('')}
                                        </select>
                                    </label>
                                    <label class="hub-field" data-hub-role="group-recipient-field" style="${editingKind === 'settlement' ? '' : 'display:none;'}">
                                        <span class="hub-field-label">Recebido por</span>
                                        <select name="recipientUid">
                                            ${orderedMembers.map(m => `<option value="${escapeHtml(m.uid)}" ${m.uid === (editingEntry?.recipientUid || otherMembers[0]?.uid) ? 'selected' : ''}>${escapeHtml(m.displayName)}</option>`).join('')}
                                        </select>
                                    </label>
                                ` : ''}
                                ${!editingEntry && activeAccounts.length > 0 ? `
                                    <label class="hub-field">
                                        <span class="hub-field-label">Extrato pessoal</span>
                                        <select name="personalAccountId">
                                            <option value="">Somente no grupo</option>
                                            ${activeAccounts.map(acc => `
                                                <option value="${escapeHtml(acc.id)}">Também lançar em: ${escapeHtml(acc.name)}</option>
                                            `).join('')}
                                        </select>
                                    </label>
                                ` : ''}
                            </div>

                            ${orderedMembers.length > 1 ? `
                                <div class="hub-split-panel" data-hub-role="group-split-box" style="${editingKind === 'expense' ? '' : 'display:none;'}">
                                    <div class="hub-split-header">
                                        <span class="hub-subpanel-title">Dividir entre participantes</span>
                                        <select name="splitMode" data-hub-role="group-split-mode">
                                            <option value="equal" ${editingSplitMode === 'equal' ? 'selected' : ''}>Divisão igual</option>
                                            <option value="exact" ${editingSplitMode === 'exact' ? 'selected' : ''}>Valores exatos (R$)</option>
                                            <option value="percent" ${editingSplitMode === 'percent' ? 'selected' : ''}>Porcentagem (%)</option>
                                        </select>
                                    </div>
                                    <div class="hub-participants-row">
                                        ${orderedMembers.map(m => {
                                            const checked = editingParticipants.has(m.uid);
                                            const customVal = editingCustomShares[m.uid] != null
                                                ? (editingSplitMode === 'exact'
                                                    ? formatBrlNumber(editingCustomShares[m.uid])
                                                    : String(editingCustomShares[m.uid]).replace('.', ','))
                                                : '';
                                            return `
                                                <label class="hub-participant-chip">
                                                    <input type="checkbox" name="participantUids" value="${escapeHtml(m.uid)}" ${checked ? 'checked' : ''}>
                                                    <span>${escapeHtml(m.displayName)}</span>
                                                    <input type="text" name="share_${escapeHtml(m.uid)}" value="${escapeHtml(customVal)}" inputmode="${editingSplitMode === 'exact' ? 'numeric' : 'decimal'}" data-currency-input="brl-exact" data-hub-role="group-share-input"
                                                        placeholder="${editingSplitMode === 'percent' ? '%' : '0,00'}"
                                                        style="${editingSplitMode === 'equal' ? 'display:none;' : ''}">
                                                </label>
                                            `;
                                        }).join('')}
                                    </div>
                                </div>
                            ` : ''}

                            <div class="hub-entry-footer">
                                ${editingEntry ? `<button type="button" class="btn btn-secondary" data-hub-action="cancel-edit-group-entry">Cancelar</button>` : ''}
                                <button type="submit" class="btn btn-primary">${editingEntry ? 'Salvar alterações' : 'Lançar'}</button>
                            </div>
                        </form>
                    </div>

                    <div class="hub-card">
                        <div class="hub-card-header">
                            <h4 class="hub-card-title">Histórico (${entries.length})</h4>
                            ${kindsPresent.length >= 2 ? `
                                <div class="hub-actions-row">
                                    <button type="button" class="btn ${this.groupKindFilter === 'all' ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-kind-filter" data-kind="all">Todos</button>
                                    ${kindsPresent.includes('expense') ? `<button type="button" class="btn ${this.groupKindFilter === 'expense' ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-kind-filter" data-kind="expense">Despesas</button>` : ''}
                                    ${kindsPresent.includes('contribution') ? `<button type="button" class="btn ${this.groupKindFilter === 'contribution' ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-kind-filter" data-kind="contribution">Entradas</button>` : ''}
                                    ${kindsPresent.includes('settlement') ? `<button type="button" class="btn ${this.groupKindFilter === 'settlement' ? 'btn-primary' : 'btn-secondary'} hub-btn-sm" data-hub-action="group-kind-filter" data-kind="settlement">Acertos</button>` : ''}
                                </div>
                            ` : ''}
                        </div>
                        ${entries.length === 0 ? `<p class="hub-muted">Nenhum lançamento neste período ainda.</p>` : `
                            <div class="hub-list">
                                ${entries.slice(0, 80).map(e => {
                                    const isContrib = e.kind === 'contribution';
                                    const isSettle = e.kind === 'settlement';
                                    const splitLabel = e.splitMode === 'exact'
                                        ? ' · Personalizado'
                                        : e.splitMode === 'percent'
                                            ? ' · Por %'
                                            : (!isContrib && !isSettle ? ` · ÷${(e.participantUids?.length || orderedMembers.length || 1)}` : '');
                                    const linkedTag = (uid && Array.isArray(e.linkedPersonalByUids) && e.linkedPersonalByUids.includes(uid))
                                        ? ' · No extrato'
                                        : '';
                                    const subtitle = isSettle
                                        ? `${this.formatDateBr(e.date)} · Acerto: ${e.paidByName || 'Membro'} → ${e.recipientName || 'Membro'}${linkedTag}`
                                        : `${this.formatDateBr(e.date)} · ${isContrib ? 'Entrada de' : 'Pago por'} ${e.paidByName || 'Membro'}${splitLabel}${linkedTag}`;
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
                                                <button type="button" class="btn btn-secondary hub-btn-sm" data-hub-action="edit-group-entry" data-id="${escapeHtml(e.id)}">Editar</button>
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
                        <select name="type" data-hub-role="group-type-select">
                            <option value="joint_account">Conta conjunta</option>
                            <option value="shared_card">Cartão compartilhado</option>
                            <option value="pool_event">Vaquinha / Evento</option>
                        </select>
                        <input type="text" name="goalAmount" inputmode="numeric" data-currency-input="brl" placeholder="Meta opcional (R$)">
                        <input type="number" name="closingDay" min="1" max="28" placeholder="Dia fechamento" style="display:none; width:130px;">
                        <input type="number" name="dueDay" min="1" max="28" placeholder="Dia vencimento" style="display:none; width:130px;">
                        <input type="text" name="creditLimit" inputmode="numeric" data-currency-input="brl" placeholder="Limite opcional (R$)" style="display:none;">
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
                            const allEntries = this.fm.sharedEntriesBySpaceId[sp.id] || [];
                            const isCard = sp.type === 'shared_card';
                            const cycle = isCard ? computeBillingCycle(todayString(), sp.closingDay) : null;
                            const summary = summarizeSharedSpace(sp, allEntries, uid, cycle);
                            const memberCount = (sp.memberUids || []).length;
                            return `
                                <div class="hub-card" style="cursor:pointer;" data-hub-action="open-group" data-id="${escapeHtml(sp.id)}">
                                    <div class="hub-card-header">
                                        <strong>${escapeHtml(sp.name)}</strong>
                                        <span class="hub-badge">${escapeHtml(SHARED_SPACE_TYPE_LABELS[sp.type] || sp.type)}</span>
                                    </div>
                                    <div class="hub-muted">${memberCount} ${memberCount === 1 ? 'membro' : 'membros'} · Código FIN-${escapeHtml(sp.inviteCode || '')}</div>
                                    ${isCard ? `
                                        <div style="display:flex; justify-content:space-between; align-items:center;">
                                            <span class="hub-muted">Fatura ${escapeHtml(cycle ? longMonthLabel(cycle) : 'atual')}</span>
                                            <strong>${this.brl(summary.totalExpenses)}</strong>
                                        </div>
                                    ` : `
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
                                    `}
                                </div>
                            `;
                        }).join('')}
                    </div>
                `}
            </div>
        `;
    }

    _handleInput(e) {
        const input = e.target.closest('[data-currency-input]');
        if (!input) return;
        const mode = input.dataset.currencyInput;
        if (mode === 'brl-exact') {
            const splitSelect = input.closest('form')?.querySelector('[name="splitMode"]');
            if (!splitSelect || splitSelect.value !== 'exact') return;
        }
        const formatted = formatBrlInput(input.value, { allowNegative: mode === 'brl-signed' });
        if (input.value !== formatted) {
            input.value = formatted;
        }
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
            if (bal) {
                bal.placeholder = isCard ? 'Limite total (R$)' : 'Saldo inicial (R$)';
                bal.dataset.currencyInput = isCard ? 'brl' : 'brl-signed';
                bal.setAttribute('inputmode', isCard ? 'numeric' : 'decimal');
                if (isCard && bal.value.startsWith('-')) {
                    bal.value = formatBrlInput(bal.value, { allowNegative: false });
                }
            }
            if (incWrap) incWrap.style.display = isCard ? 'none' : 'inline-flex';
            if (incCheck && !form.querySelector('[name="id"]')?.value) {
                incCheck.checked = typeSelect.value !== 'benefit';
            }
            return;
        }

        const kindSelect = e.target.closest('[data-hub-role="group-entry-kind"]');
        if (kindSelect) {
            const form = kindSelect.closest('form');
            const recField = form?.querySelector('[data-hub-role="group-recipient-field"]') || form?.querySelector('[name="recipientUid"]');
            const catField = form?.querySelector('[data-hub-role="group-category-field"]') || form?.querySelector('[name="category"]');
            const splitBox = form?.querySelector('[data-hub-role="group-split-box"]');
            const descInput = form?.querySelector('[name="description"]');
            const isSettle = kindSelect.value === 'settlement';
            const isExp = kindSelect.value === 'expense';
            if (recField) recField.style.display = isSettle ? '' : 'none';
            if (catField) catField.style.display = isExp ? '' : 'none';
            if (splitBox) splitBox.style.display = isExp ? '' : 'none';
            if (descInput) descInput.placeholder = isSettle ? 'Ex.: Acerto Pix' : 'Ex.: Mercado, Churrasco, Uber...';
            return;
        }

        const splitModeSelect = e.target.closest('[data-hub-role="group-split-mode"]');
        if (splitModeSelect) {
            const form = splitModeSelect.closest('form');
            const mode = splitModeSelect.value;
            form?.querySelectorAll('[data-hub-role="group-share-input"]').forEach(inp => {
                inp.style.display = mode === 'equal' ? 'none' : '';
                inp.placeholder = mode === 'percent' ? '%' : '0,00';
                inp.setAttribute('inputmode', mode === 'exact' ? 'numeric' : 'decimal');
                inp.value = '';
            });
            return;
        }

        const groupTypeSelect = e.target.closest('[data-hub-role="group-type-select"]');
        if (groupTypeSelect) {
            const form = groupTypeSelect.closest('form');
            if (!form) return;
            const isCard = groupTypeSelect.value === 'shared_card';
            const goalInput = form.querySelector('[name="goalAmount"]');
            const closeInput = form.querySelector('[name="closingDay"]');
            const dueInput = form.querySelector('[name="dueDay"]');
            const limitInput = form.querySelector('[name="creditLimit"]');
            if (goalInput) goalInput.style.display = isCard ? 'none' : '';
            if (closeInput) closeInput.style.display = isCard ? '' : 'none';
            if (dueInput) dueInput.style.display = isCard ? '' : 'none';
            if (limitInput) limitInput.style.display = isCard ? '' : 'none';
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
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.groupKindFilter = 'all';
                this.showGroupInvitePanel = false;
                this.editingGroupMemberUid = null;
                this.editingGroupEntryId = null;
                this.settlingSuggestion = null;
                this.render();
            } else if (action === 'group-back') {
                this.selectedGroupId = null;
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.groupKindFilter = 'all';
                this.showGroupInvitePanel = false;
                this.editingGroupMemberUid = null;
                this.editingGroupEntryId = null;
                this.settlingSuggestion = null;
                this.render();
            } else if (action === 'toggle-group-invite') {
                this.showGroupInvitePanel = !this.showGroupInvitePanel;
                this.render();
            } else if (action === 'copy-text') {
                const txt = btn.dataset.copy || '';
                if (txt && navigator.clipboard) {
                    await navigator.clipboard.writeText(txt);
                    this.onToast(btn.dataset.toast || 'Copiado!', 'success');
                }
            } else if (action === 'group-month-all') {
                this.selectedGroupMonth = null;
                this.settlingSuggestion = null;
                this.render();
            } else if (action === 'group-month-enable') {
                const now = new Date();
                this.selectedGroupMonth = this.selectedGroupMonth || formatYm(now.getFullYear(), now.getMonth() + 1);
                this.settlingSuggestion = null;
                this.render();
            } else if (action === 'group-month-step') {
                const delta = Number(btn.dataset.delta) || 0;
                const now = new Date();
                const base = this.selectedGroupMonth || formatYm(now.getFullYear(), now.getMonth() + 1);
                if (delta) {
                    this.selectedGroupMonth = stepYearMonth(base, delta);
                    this.settlingSuggestion = null;
                    this.render();
                }
            } else if (action === 'group-kind-filter') {
                this.groupKindFilter = btn.dataset.kind || 'all';
                this.render();
            } else if (action === 'edit-group-member') {
                this.editingGroupMemberUid = btn.dataset.uid;
                this.render();
            } else if (action === 'cancel-edit-member') {
                this.editingGroupMemberUid = null;
                this.render();
            } else if (action === 'claim-group-guest') {
                const space = (this.fm.sharedSpaces || []).find(s => s.id === btn.dataset.spaceId);
                if (!space) return;
                if (!window.confirm('Transferir todo o histórico deste participante sem conta para sua conta Google neste grupo?')) return;
                await this.fm.claimSharedGuestMember(space, btn.dataset.uid);
                this.editingGroupMemberUid = null;
                this.onToast('Participante vinculado à sua conta!', 'success');
                this.render();
            } else if (action === 'remove-group-guest') {
                if (!window.confirm('Remover este participante das próximas divisões? O histórico antigo será mantido.')) return;
                await this.fm.removeSharedGuestMember(btn.dataset.spaceId, btn.dataset.uid);
                this.editingGroupMemberUid = null;
                this.onToast('Participante removido.', 'success');
                this.render();
            } else if (action === 'edit-group-entry') {
                this.editingGroupEntryId = btn.dataset.id;
                this.render();
            } else if (action === 'cancel-edit-group-entry') {
                this.editingGroupEntryId = null;
                this.render();
            } else if (action === 'group-cycle-step') {
                const delta = Number(btn.dataset.delta) || 0;
                const current = btn.dataset.cycle;
                if (current && delta) {
                    this.selectedGroupCycle = stepYearMonth(current, delta);
                    this.settlingSuggestion = null;
                    this.render();
                }
            } else if (action === 'open-settle-confirm') {
                const amt = Number(btn.dataset.amount) || 0;
                if (amt <= 0) return;
                this.settlingSuggestion = {
                    spaceId: btn.dataset.spaceId,
                    fromUid: btn.dataset.fromUid,
                    fromName: btn.dataset.fromName || 'Membro',
                    toUid: btn.dataset.toUid,
                    toName: btn.dataset.toName || 'Membro',
                    toPix: btn.dataset.toPix || '',
                    amount: amt
                };
                this.render();
            } else if (action === 'cancel-settle-confirm') {
                this.settlingSuggestion = null;
                this.render();
            } else if (action === 'delete-group-entry') {
                if (!window.confirm('Deseja excluir este lançamento do grupo?')) return;
                await this.fm.deleteSharedEntry(btn.dataset.spaceId, btn.dataset.id);
                if (this.editingGroupEntryId === btn.dataset.id) this.editingGroupEntryId = null;
                this.onToast('Lançamento removido do grupo.', 'success');
                this.render();
            } else if (action === 'leave-group') {
                if (!window.confirm('Deseja sair deste grupo compartilhado?')) return;
                await this.fm.leaveSharedSpace(btn.dataset.id);
                this.selectedGroupId = null;
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.settlingSuggestion = null;
                this.onToast('Você saiu do grupo.', 'success');
                this.render();
            } else if (action === 'delete-group') {
                if (!window.confirm('Excluir este grupo e todos os seus lançamentos? Essa ação não pode ser desfeita.')) return;
                await this.fm.deleteSharedSpace(btn.dataset.id);
                this.selectedGroupId = null;
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.settlingSuggestion = null;
                this.onToast('Grupo excluído.', 'success');
                this.render();
            } else if (action === 'export-group-csv') {
                const space = (this.fm.sharedSpaces || []).find(s => s.id === btn.dataset.id);
                if (!space) return;
                const allEntries = this.fm.sharedEntriesBySpaceId[space.id] || [];
                const cycle = space.type === 'shared_card'
                    ? (this.selectedGroupCycle || computeBillingCycle(todayString(), space.closingDay))
                    : null;
                const month = space.type !== 'shared_card' ? this.selectedGroupMonth : null;
                const summary = summarizeSharedSpace(space, allEntries, this.fm.currentUid(), cycle, month);
                const slug = String(space.name || 'grupo').replace(/[^a-zA-Z0-9_-]/g, '_');
                this.downloadCsv(`koban_grupo_${slug}.csv`, buildSharedSpaceCsv(space, summary.scopedEntries || allEntries, summary));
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
                const goalAmount = type !== 'shared_card' ? (this.fm._parseAmount(fd.get('goalAmount')) || null) : null;
                const closingDay = type === 'shared_card' ? (Number(fd.get('closingDay')) || null) : null;
                const dueDay = type === 'shared_card' ? (Number(fd.get('dueDay')) || null) : null;
                const creditLimit = type === 'shared_card' ? (this.fm._parseAmount(fd.get('creditLimit')) || null) : null;
                await this.fm.createSharedSpace({ name, type, goalAmount, closingDay, dueDay, creditLimit });
                this.showGroupForm = false;
                this.onToast('Grupo criado!', 'success');
                this.render();
            } else if (kind === 'join-group') {
                const rawInput = String(fd.get('inviteCode') || '').trim();
                const code = extractInviteCode(rawInput) || rawInput;
                const joined = await this.fm.joinSharedSpaceByCode(code);
                this.onToast(`Você entrou em '${joined.name}'!`, 'success');
                this.selectedGroupId = joined.id;
                this.selectedGroupCycle = null;
                this.selectedGroupMonth = null;
                this.settlingSuggestion = null;
                this.render();
            } else if (kind === 'add-group-guest') {
                const spaceId = form.dataset.spaceId;
                const guestName = String(fd.get('guestName') || '').trim();
                const guestPix = String(fd.get('guestPix') || '').trim() || null;
                if (!guestName) return this.onToast('Informe o nome do participante.', 'error');
                await this.fm.addSharedGuestMember(spaceId, guestName, guestPix);
                this.showGroupInvitePanel = false;
                this.onToast(`${guestName} adicionado(a) ao grupo!`, 'success');
                this.render();
            } else if (kind === 'save-group-member') {
                const spaceId = form.dataset.spaceId;
                const memberUid = form.dataset.uid;
                const displayName = fd.has('displayName') ? String(fd.get('displayName') || '').trim() : null;
                const pixKey = String(fd.get('pixKey') || '').trim();
                await this.fm.updateSharedMember(spaceId, memberUid, { displayName, pixKey });
                this.editingGroupMemberUid = null;
                this.onToast('Dados atualizados!', 'success');
                this.render();
            } else if (kind === 'confirm-settle') {
                const pending = this.settlingSuggestion;
                const space = (this.fm.sharedSpaces || []).find(s => s.id === form.dataset.spaceId);
                if (!pending || !space) return;
                const personalAccountId = String(fd.get('personalAccountId') || '').trim() || null;
                const activeCycle = space.type === 'shared_card'
                    ? (this.selectedGroupCycle || computeBillingCycle(todayString(), space.closingDay))
                    : null;
                await this.fm.saveSharedEntry(space, {
                    kind: 'settlement',
                    description: `Acerto ${pending.fromName} → ${pending.toName}`,
                    amount: pending.amount,
                    date: todayString(),
                    paidByUid: pending.fromUid,
                    paidByName: pending.fromName,
                    recipientUid: pending.toUid,
                    recipientName: pending.toName,
                    billingMonth: activeCycle,
                    personalAccountId
                });
                this.settlingSuggestion = null;
                this.onToast(personalAccountId ? 'Acerto registrado no grupo e no seu extrato!' : 'Acerto registrado no grupo!', 'success');
                if (personalAccountId) this._notifyDataChanged();
                this.render();
            } else if (kind === 'new-group-entry') {
                const spaceId = form.dataset.spaceId;
                const space = (this.fm.sharedSpaces || []).find(s => s.id === spaceId);
                if (!space) return;
                const entryId = String(fd.get('entryId') || '').trim() || null;
                const amount = this.fm._parseAmount(fd.get('amount'));
                if (!amount || amount <= 0) return this.onToast('Informe um valor válido.', 'error');
                const entryKind = String(fd.get('kind') || 'expense');
                const paidByUid = String(fd.get('paidByUid') || '').trim() || this.fm.currentUid();
                const recipientUid = entryKind === 'settlement' ? String(fd.get('recipientUid') || '').trim() || null : null;
                if (entryKind === 'settlement' && (!recipientUid || recipientUid === paidByUid)) {
                    return this.onToast('Escolha quem recebeu o acerto.', 'error');
                }
                const recipientName = recipientUid ? (space.members?.[recipientUid]?.displayName || 'Membro') : null;
                const category = String(fd.get('category') || 'outros');
                const participantUids = fd.getAll('participantUids').map(String).filter(Boolean);
                const splitMode = entryKind === 'expense' ? String(fd.get('splitMode') || 'equal') : 'equal';
                let customShares = null;
                if (entryKind === 'expense' && (splitMode === 'exact' || splitMode === 'percent')) {
                    customShares = {};
                    const targets = participantUids.length > 0 ? participantUids : (space.memberUids || [paidByUid]);
                    let sum = 0;
                    targets.forEach(pUid => {
                        const val = this.fm._parseAmount(fd.get(`share_${pUid}`));
                        if (Number.isFinite(val) && val > 0) {
                            customShares[pUid] = val;
                            sum += val;
                        }
                    });
                    if (splitMode === 'exact' && Math.abs(sum - amount) > 0.01) {
                        return this.onToast(`A soma dos valores individuais deve ser igual a ${this.brl(amount)}.`, 'error');
                    }
                    if (splitMode === 'percent' && Math.abs(sum - 100) > 0.1) {
                        return this.onToast('A soma das porcentagens precisa fechar em 100%.', 'error');
                    }
                }
                const personalAccountId = !entryId ? (String(fd.get('personalAccountId') || '').trim() || null) : null;
                const activeCycle = (space.type === 'shared_card' && entryKind === 'settlement')
                    ? (this.selectedGroupCycle || computeBillingCycle(todayString(), space.closingDay))
                    : null;
                await this.fm.saveSharedEntry(space, {
                    id: entryId,
                    kind: entryKind,
                    description: String(fd.get('description') || '').trim(),
                    amount,
                    date: String(fd.get('date') || todayString()),
                    category,
                    paidByUid,
                    recipientUid,
                    recipientName,
                    participantUids: participantUids.length > 0 ? participantUids : null,
                    splitMode,
                    customShares,
                    billingMonth: activeCycle,
                    personalAccountId
                });
                this.editingGroupEntryId = null;
                this.onToast(
                    entryId
                        ? 'Lançamento atualizado!'
                        : personalAccountId
                            ? 'Lançamento salvo no grupo e no seu extrato!'
                            : (entryKind === 'settlement' ? 'Acerto registrado!' : 'Lançamento adicionado ao grupo!'),
                    'success'
                );
                if (personalAccountId) this._notifyDataChanged();
                this.render();
            }
        } catch (err) {
            console.error(err);
            this.onToast(err?.message || 'Erro ao salvar.', 'error');
        }
    }
}
