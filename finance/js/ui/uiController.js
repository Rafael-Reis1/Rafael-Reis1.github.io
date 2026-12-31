import { auth, googleProvider } from '../services/firebase.js';
import { CATEGORIES, CATEGORY_NAMES, EXPENSE_COLORS, INCOME_COLORS } from '../utils/constants.js';
import { renderCategoryBadge } from '../utils/categoryIcons.js';
import { escapeHtml as escapeHtmlValue, debounce, todayString, tomorrowString, parseDateOnly } from '../utils/helpers.js';
import { StatsView } from './statsView.js';
import { HubView } from './hubView.js';
import {
    ACCOUNT_TYPE_LABELS,
    buildPersonalCsv,
    computeBillingCycle,
    computePortfolioSummary,
    evaluateFinancialHealth,
    formatYm,
    fullMonthLabel,
    isCreditCardTransaction,
    isTransactionOverdue,
    longMonthLabel,
    shortMonthLabel,
    stepYearMonth
} from '../domain/planningDomain.js';

const isIOSDevice = () => {
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
};

const isStandalonePwa = () => {
    try {
        return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    } catch (error) {
        return false;
    }
};

// Chave antiga ('privacyMode') era genérica e podia colidir com outros apps do domínio.
const PRIVACY_STORAGE_KEY = 'finance_privacyMode';
const LEGACY_PRIVACY_STORAGE_KEY = 'privacyMode';

const readPrivacyPreference = () => {
    try {
        const current = localStorage.getItem(PRIVACY_STORAGE_KEY);
        if (current !== null) return current === 'true';

        const legacy = localStorage.getItem(LEGACY_PRIVACY_STORAGE_KEY);
        if (legacy !== null) {
            // Migra silenciosamente a preferência antiga.
            localStorage.setItem(PRIVACY_STORAGE_KEY, legacy);
            localStorage.removeItem(LEGACY_PRIVACY_STORAGE_KEY);
            return legacy === 'true';
        }
    } catch (error) {
        // localStorage indisponível (modo privado): mantém o padrão.
    }
    return false;
};

const savePrivacyPreference = (isActive) => {
    try {
        localStorage.setItem(PRIVACY_STORAGE_KEY, String(isActive));
    } catch (error) {
        // Sem persistência: a preferência vale só para esta sessão.
    }
};

export class UIController {
    constructor(financeManager) {
        this.fm = financeManager;
        this.chart = null;
        const initNow = new Date();
        this.overviewScope = 'month'; // 'month' | 'all'
        this.overviewYm = formatYm(initNow.getFullYear(), initNow.getMonth() + 1);
        this.currentFilters = {
            startDate: '',
            endDate: '',
            type: '',
            category: '',
            accountId: '',
            status: '',
            search: ''
        };
        this.pendingDeleteId = null;
        this.pendingImportData = null;

        this.currentPage = 1;
        this.itemsPerPage = 300;
        this.mousedownTarget = null;

        this.btnLogin = document.getElementById('btnLogin');
        this.loginText = document.getElementById('loginText');
        this.userInfo = document.getElementById('userInfo');
        this.userAvatar = document.getElementById('userAvatar');
        this.userDropdown = document.getElementById('userDropdown');
        this.btnLogout = document.getElementById('btnLogout');
        this.userName = document.getElementById('userName');
        this.userEmail = document.getElementById('userEmail');
        this.btnImportMenu = document.getElementById('btnImportMenu');
        this.btnExportMenu = document.getElementById('btnExportMenu');
        this.btnEmailToggle = document.getElementById('btnEmailToggle');
        this.txtEmailToggle = document.getElementById('txtEmailToggle');

        this.initElements();
        this.initEventListeners();
        this.applyAccessibilityDefaults();

        this.setDefaultDate();
        this.render();
    }

    applyAccessibilityDefaults() {
        document.querySelectorAll('.modal').forEach(modal => {
            if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
            if (!modal.hasAttribute('aria-modal')) modal.setAttribute('aria-modal', 'true');
        });

        if (this.toast) {
            this.toast.setAttribute('role', 'status');
            this.toast.setAttribute('aria-live', 'polite');
        }
    }

    initElements() {
        this.balanceValue = document.getElementById('balanceValue');
        this.balanceLabel = document.querySelector('.card.balance .card-label');
        this.incomeValue = document.getElementById('incomeValue');
        this.expenseValue = document.getElementById('expenseValue');
        this.incomeLabel = document.getElementById('incomeLabel');
        this.expenseLabel = document.getElementById('expenseLabel');

        this.chartCanvas = document.getElementById('categoryChart');
        this.noChartData = document.getElementById('noChartData');
        this.incomeChartCanvas = document.getElementById('incomeChart');
        this.noIncomeData = document.getElementById('noIncomeData');

        this.searchInput = document.getElementById('searchInput');
        this.btnOpenFilters = document.getElementById('btnOpenFilters');
        this.activeFiltersContainer = document.getElementById('activeFilters');

        this.filterModal = document.getElementById('filterModal');
        this.filterForm = document.getElementById('filterForm');
        this.filterStartDate = document.getElementById('filterStartDate');
        this.filterEndDate = document.getElementById('filterEndDate');
        this.filterType = document.getElementById('filterType');
        this.filterCategory = document.getElementById('filterCategory');
        this.filterAccount = document.getElementById('filterAccount');
        this.filterStatus = document.getElementById('filterStatus');

        this.overviewMonthBar = document.getElementById('overviewMonthBar');
        this.overviewMonthLabel = document.getElementById('overviewMonthLabel');
        this.btnOverviewPrevMonth = document.getElementById('btnOverviewPrevMonth');
        this.btnOverviewNextMonth = document.getElementById('btnOverviewNextMonth');
        this.btnOverviewScopeMonth = document.getElementById('btnOverviewScopeMonth');
        this.btnOverviewScopeAll = document.getElementById('btnOverviewScopeAll');

        this.editAccount = document.getElementById('editAccount');
        this.editIsPaid = document.getElementById('editIsPaid');
        this.editIsPaidGroup = document.getElementById('editIsPaidGroup');
        this.editIsPaidLabel = document.getElementById('editIsPaidLabel');
        this.editCardPaidHint = document.getElementById('editCardPaidHint');
        this.editBillingMonthGroup = document.getElementById('editBillingMonthGroup');
        this.editBillingMonthPrev = document.getElementById('editBillingMonthPrev');
        this.editBillingMonthNext = document.getElementById('editBillingMonthNext');
        this.editBillingMonthReset = document.getElementById('editBillingMonthReset');
        this.editBillingMonthLabel = document.getElementById('editBillingMonthLabel');
        this.editBillingMonthMeta = document.getElementById('editBillingMonthMeta');
        this.editCustomBillingMonth = null;
        this.editSharedSpace = document.getElementById('editSharedSpace');
        this.editSharedSpaceGroup = document.getElementById('editSharedSpaceGroup');
        this.subsAccount = document.getElementById('subsAccount');
        this.btnClearFilters = document.getElementById('btnClearFilters');
        this.btnApplyFilters = document.getElementById('btnApplyFilters');
        this.closeFilterModal = document.getElementById('closeFilterModal');

        this.transactionsList = document.getElementById('transactionsList');
        this.transactionCount = document.getElementById('transactionCount');
        this.noTransactions = document.getElementById('noTransactions');

        this.editModal = document.getElementById('editModal');
        this.editForm = document.getElementById('editForm');
        this.modalTitle = document.getElementById('modalTitle');
        this.deleteModal = document.getElementById('deleteModal');
        this.deleteInfo = document.getElementById('deleteInfo');
        this.importModal = document.getElementById('importModal');

        this.btnExport = document.getElementById('btnExport');
        this.btnImport = document.getElementById('btnImport');
        this.btnAddTransaction = document.getElementById('btnAddTransaction');
        this.fileInput = document.getElementById('fileInput');

        this.paginationControls = document.getElementById('paginationControls');
        this.btnPrevPage = document.getElementById('btnPrevPage');
        this.btnNextPage = document.getElementById('btnNextPage');
        this.pageInfo = document.getElementById('pageInfo');
        this.loginOverlay = document.getElementById('loginOverlay');
        this.btnLoginOverlay = document.getElementById('btnLoginOverlay');

        this.toast = document.getElementById('toast');

        this.subsModal = document.getElementById('subsModal');
        this.subsForm = document.getElementById('subsForm');
        this.subsList = document.getElementById('subsList');
        this.noSubs = document.getElementById('noSubs');
        this.btnSubscriptions = document.getElementById('btnSubscriptions');
        this.subsTotalValue = document.getElementById('subsTotalValue');

        this.cancelSubModal = document.getElementById('cancelSubModal');
        this.cancelSubInfo = document.getElementById('cancelSubInfo');
        this.cancelingSubId = null;

        this.deleteSubModal = document.getElementById('deleteSubModal');
        this.deleteSubInfo = document.getElementById('deleteSubInfo');
        this.deletingSubId = null;

        this.unsubscribeModal = document.getElementById('unsubscribeModal');
        this.closeUnsubscribeModal = document.getElementById('closeUnsubscribeModal');
        this.confirmUnsubscribe = document.getElementById('confirmUnsubscribe');
        this.btnAnonymousLogin = document.getElementById('btnAnonymousLogin');

        this.isEditing = false;
        this.editingId = null;
        this.editDescription = document.getElementById('editDescription');
        this.descAutocompleteList = document.getElementById('descAutocompleteList');
        this.autocompleteActiveIndex = -1;
        this.currentAutocompleteItems = [];
        this.btnOpenStats = document.getElementById('btnOpenStats');
        this.btnStatsMenu = document.getElementById('btnStatsMenu');
        this.statsModal = document.getElementById('statsModal');
        this.statsView = new StatsView(this.fm);

        this.btnOpenHub = document.getElementById('btnOpenHub');
        this.btnHubMenu = document.getElementById('btnHubMenu');
        this.btnExportCsvMenu = document.getElementById('btnExportCsvMenu');
        this.hubOverviewStrip = document.getElementById('hubOverviewStrip');
        this.hubModal = document.getElementById('hubModal');
        this.mainPageTabs = document.getElementById('mainPageTabs');
        this.pageOverview = document.getElementById('pageOverview');
        this.pageHub = document.getElementById('pageHub');
        this.activeMainTab = 'overview';

        this.btnThemeToggle = document.getElementById('btnThemeToggle');
        this.themePillGroup = document.getElementById('themePillGroup');

        this.hubView = new HubView(
            this.fm,
            (msg, type) => this.showToast(msg, type),
            {
                statsView: this.statsView,
                onNavigateTab: (tab) => this.switchMainTab(tab),
                onOpenStats: () => this.switchMainTab('health'),
                onOpenSubscriptions: () => this.openSubsModal('expense'),
                onOpenFixedIncomes: () => this.openSubsModal('income'),
                onDataChanged: () => this.render(),
                onFilterAccountTransactions: (accountId) => {
                    this.currentFilters.accountId = accountId || '';
                    this.currentPage = 1;
                    this.switchMainTab('overview');
                    this.render();
                }
            }
        );
        this.fm.onPortfolioUpdateCallback = () => {
            this.renderHubOverviewStrip();
            if (this.activeMainTab !== 'overview' || this.hubView.isOpen()) {
                this.hubView.render();
            }
        };
        this.initThemeManager();
    }

    initThemeManager() {
        const stored = localStorage.getItem('finance_theme_mode') || 'system';
        this.applyTheme(stored, false);

        if (this.btnThemeToggle) {
            this.btnThemeToggle.addEventListener('click', () => {
                const order = ['system', 'light', 'dark'];
                const current = localStorage.getItem('finance_theme_mode') || 'system';
                const next = order[(order.indexOf(current) + 1) % order.length];
                this.applyTheme(next, true);
            });
        }

        if (this.themePillGroup) {
            this.themePillGroup.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-set-theme]');
                if (!btn) return;
                this.applyTheme(btn.dataset.setTheme, true);
            });
        }

        const media = window.matchMedia?.('(prefers-color-scheme: light)');
        if (media?.addEventListener) {
            media.addEventListener('change', () => {
                if ((localStorage.getItem('finance_theme_mode') || 'system') === 'system') {
                    this.applyTheme('system', false);
                }
            });
        }
    }

    applyTheme(mode = 'system', showFeedback = false) {
        const valid = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
        try {
            localStorage.setItem('finance_theme_mode', valid);
        } catch (_) {}

        if (valid === 'light' || valid === 'dark') {
            document.documentElement.setAttribute('data-theme', valid);
        } else {
            document.documentElement.removeAttribute('data-theme');
        }

        const effectiveLight = valid === 'light' ||
            (valid === 'system' && window.matchMedia?.('(prefers-color-scheme: light)').matches);

        const themeMeta = document.querySelector('meta[name="theme-color"]');
        if (themeMeta) {
            themeMeta.setAttribute('content', effectiveLight ? '#F6FAFE' : '#101417');
        }

        const iconSys = document.getElementById('themeIconSystem');
        const iconLight = document.getElementById('themeIconLight');
        const iconDark = document.getElementById('themeIconDark');
        if (iconSys) iconSys.style.display = valid === 'system' ? 'block' : 'none';
        if (iconLight) iconLight.style.display = valid === 'light' ? 'block' : 'none';
        if (iconDark) iconDark.style.display = valid === 'dark' ? 'block' : 'none';

        if (this.themePillGroup) {
            this.themePillGroup.querySelectorAll('[data-set-theme]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.setTheme === valid);
            });
        }

        if (this.chart || this.incomeChart) {
            this.refreshChartThemeColors();
        }
        if (this.statsView && typeof this.statsView.isVisible === 'function' && this.statsView.isVisible()) {
            this.statsView.render();
        }

        if (showFeedback) {
            const labels = { system: 'Tema automático (Sistema)', light: 'Tema claro ativado', dark: 'Tema escuro ativado' };
            this.showToast(labels[valid], 'info');
        }
    }

    getChartThemeColors() {
        const styles = getComputedStyle(document.documentElement);
        const textSecondary = styles.getPropertyValue('--text-secondary').trim() || '#C0C7CD';
        const surfaceLow = styles.getPropertyValue('--surface-low').trim() || '#181C20';
        const muted = styles.getPropertyValue('--outline-subtle').trim() || 'rgba(192, 199, 205, 0.14)';
        return { textSecondary, surfaceLow, muted };
    }

    refreshChartThemeColors() {
        const { textSecondary, surfaceLow } = this.getChartThemeColors();
        [this.chart, this.incomeChart].forEach(ch => {
            if (!ch) return;
            if (ch.data?.datasets?.[0]) {
                ch.data.datasets[0].borderColor = surfaceLow;
            }
            if (ch.options?.plugins?.legend?.labels) {
                ch.options.plugins.legend.labels.color = textSecondary;
            }
            ch.update('none');
        });
    }

    switchMainTab(tab = 'overview') {
        const validTabs = ['overview', 'health', 'wallet', 'goals', 'groups'];
        const target = validTabs.includes(tab) ? tab : 'overview';
        this.activeMainTab = target;

        if (this.mainPageTabs) {
            this.mainPageTabs.querySelectorAll('[data-main-tab]').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.mainTab === target);
            });
        }

        if (this.pageOverview && this.pageHub) {
            const isOverview = target === 'overview';
            this.pageOverview.hidden = !isOverview;
            this.pageHub.hidden = isOverview;
            if (!isOverview) {
                this.hubView.renderTab(target);
            }
            const scroller = document.querySelector('.app-body-wrapper');
            if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    handleAnonymousLogin() {
        if (!auth) {
            this.showToast('Login indisponível. Verifique sua conexão e recarregue a página.', 'error');
            return;
        }

        auth.signInAnonymously()
            .then(() => {
                this.showToast('Bem-vindo! Você está testando como visitante.', 'success');
            })
            .catch((error) => {
                console.error("Erro no login anônimo:", error);
                this.showToast('Erro ao acessar como visitante.', 'error');
            });
    }

    initEventListeners() {
        this.btnLogin.addEventListener('click', () => this.handleAuthClick());

        if (this.btnAnonymousLogin) {
            this.btnAnonymousLogin.addEventListener('click', () => this.handleAnonymousLogin());
        }

        this.userAvatar.addEventListener('click', (e) => {
            e.stopPropagation();
            this.userDropdown.classList.toggle('active');
        });

        this.btnLogout.addEventListener('click', () => {
            this.fm.clear();
            if (auth) auth.signOut();
            this.userDropdown.classList.remove('active');
            this.render();
            this.showToast('Você saiu com sucesso.', 'success');
        });

        this.btnLoginOverlay.addEventListener('click', () => this.handleAuthClick());

        this.btnPrevPage.addEventListener('click', () => {
            if (this.currentPage > 1) {
                this.currentPage--;
                this.render();
            }
        });

        this.btnNextPage.addEventListener('click', () => {
            const totalPages = Math.ceil(this.fm.getFilteredTransactions(this.buildFilters()).length / this.itemsPerPage);
            if (this.currentPage < totalPages) {
                this.currentPage++;
                this.render();
            }
        });

        document.addEventListener('click', (e) => {
            if (!this.userDropdown.contains(e.target) && !this.userAvatar.contains(e.target)) {
                this.userDropdown.classList.remove('active');
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (this.descAutocompleteList && this.descAutocompleteList.classList.contains('open')) {
                    this.closeDescAutocomplete();
                    e.stopImmediatePropagation();
                    e.preventDefault();
                    return;
                }
                const activeModals = Array.from(document.querySelectorAll('.modal.active'));
                if (activeModals.length > 0) {
                    activeModals.sort((a, b) => {
                        const zA = parseInt(window.getComputedStyle(a).zIndex) || 1000;
                        const zB = parseInt(window.getComputedStyle(b).zIndex) || 1000;
                        return zB - zA;
                    });

                    const topModal = activeModals[0];
                    this.closeModal(topModal);
                    e.stopImmediatePropagation();
                    e.preventDefault();

                    if (topModal.id === 'editModal') {
                        topModal.style.zIndex = '';
                    }
                }
            }
        });

        if (auth && typeof auth.getRedirectResult === 'function') {
            auth.getRedirectResult()
                .then((result) => {
                    if (result && result.user) {
                        this.showToast(`Bem-vindo, ${result.user.displayName || 'de volta'}!`, 'success');
                    }
                })
                .catch((error) => console.warn('Falha ao concluir login por redirect:', error));
        }

        if (auth) {
            auth.onAuthStateChanged(async (user) => {
                this.updateAuthUI(user);
                if (user) {
                    await this.fm.initListener(user, () => {
                        this.render();
                    });
                    await this.fm.checkRecurringExpenses();
                } else {
                    this.fm.stopListener();
                    this.fm.clear();
                    this.render();
                }
            });
        } else {
            console.error('Firebase Auth indisponível: verifique a conexão com o SDK.');
            this.updateAuthUI(null);
            this.showToast('Não foi possível conectar ao serviço de login. Recarregue a página.', 'error');
        }

        window.addEventListener('online', async () => {
            this.showToast('Conexão restabelecida!', 'success');
        });

        window.addEventListener('offline', () => {
            this.showToast('Você está offline. Alterações serão salvas localmente.', 'info');
        });

        this.btnAddTransaction.addEventListener('click', () => this.openAddModal());

        const applySearch = debounce(() => {
            const view = this.refreshView();
            this.renderDashboard(view);
            this.renderChart(view);
            this.renderIncomeChart(view);
            this.renderTransactionsList(view);
        }, 250);

        this.searchInput.addEventListener('input', () => {
            this.currentFilters.search = this.searchInput.value;
            this.currentPage = 1;
            applySearch();
        });

        this.transactionsList.addEventListener('click', (e) => {
            const button = e.target.closest('[data-action]');
            if (!button) return;

            const { action, id, groupId } = button.dataset;

            if (action === 'series' && groupId) this.openSeriesModal(groupId);
            if (action === 'paid' && id) this.togglePaid(id);
            if (action === 'edit' && id) this.openEditModal(id);
            if (action === 'delete' && id) this.openDeleteModal(id);
        });

        this.btnOpenFilters.addEventListener('click', () => this.openFilterModal());
        if (this.closeFilterModal) {
            this.closeFilterModal.addEventListener('click', () => this.closeModal(this.filterModal));
        }



        this.btnClearFilters.addEventListener('click', () => {
            this.filterForm.reset();

            this.currentFilters = {
                startDate: '',
                endDate: '',
                type: '',
                category: '',
                accountId: '',
                status: '',
                search: this.currentFilters.search
            };

            this.setDatePickerValue(this.filterStartDate, '');
            this.setDatePickerValue(this.filterEndDate, '');

            if (this.filterStartDate._flatpickr) this.filterStartDate._flatpickr.set('maxDate', null);
            if (this.filterEndDate._flatpickr) this.filterEndDate._flatpickr.set('minDate', null);

            this.filterType.dispatchEvent(new Event('change', { bubbles: true }));
            this.filterCategory.dispatchEvent(new Event('change', { bubbles: true }));
            if (this.filterAccount) {
                this.filterAccount.value = '';
                this.filterAccount.dispatchEvent(new Event('change', { bubbles: true }));
            }
            this.filterStatus.dispatchEvent(new Event('change', { bubbles: true }));

            this.updateFilterOptions();
            this.renderActiveFilters();
            this.currentPage = 1;
            this.render();
        });

        this.btnApplyFilters.addEventListener('click', () => {
            this.currentFilters.startDate = this.filterStartDate.value;
            this.currentFilters.endDate = this.filterEndDate.value;
            this.currentFilters.type = this.filterType.value;
            this.currentFilters.category = this.filterCategory.value;
            this.currentFilters.accountId = this.filterAccount ? this.filterAccount.value : '';
            this.currentFilters.status = this.filterStatus.value;

            this.currentPage = 1;
            this.closeModal(this.filterModal, true);
            this.render();
        });

        if (this.btnOverviewPrevMonth) {
            this.btnOverviewPrevMonth.addEventListener('click', () => {
                this.overviewScope = 'month';
                this.overviewYm = stepYearMonth(this.overviewYm, -1);
                this.currentPage = 1;
                this.render();
            });
        }
        if (this.btnOverviewNextMonth) {
            this.btnOverviewNextMonth.addEventListener('click', () => {
                this.overviewScope = 'month';
                this.overviewYm = stepYearMonth(this.overviewYm, 1);
                this.currentPage = 1;
                this.render();
            });
        }
        if (this.btnOverviewScopeMonth) {
            this.btnOverviewScopeMonth.addEventListener('click', () => {
                this.overviewScope = 'month';
                this.currentPage = 1;
                this.render();
            });
        }
        if (this.btnOverviewScopeAll) {
            this.btnOverviewScopeAll.addEventListener('click', () => {
                this.overviewScope = 'all';
                this.currentPage = 1;
                this.render();
            });
        }

        this.filterType.addEventListener('change', () => {
            this.updateFilterOptions();
        });

        this.btnExport.addEventListener('click', () => {
            this.handleExport();
        });

        this.btnExportMenu.addEventListener('click', () => {
            this.handleExport();
            this.userDropdown.classList.remove('active');
        });

        this.btnImport.addEventListener('click', () => this.fileInput.click());

        this.btnImportMenu.addEventListener('click', () => {
            this.fileInput.click();
            this.userDropdown.classList.remove('active');
        });

        if (this.mainPageTabs) {
            this.mainPageTabs.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-main-tab]');
                if (!btn) return;
                this.switchMainTab(btn.dataset.mainTab);
            });
        }

        if (this.btnOpenStats) {
            this.btnOpenStats.addEventListener('click', () => this.switchMainTab('health'));
        }

        if (this.btnOpenHub) {
            this.btnOpenHub.addEventListener('click', () => this.switchMainTab('health'));
        }

        if (this.btnHubMenu) {
            this.btnHubMenu.addEventListener('click', () => {
                this.userDropdown.classList.remove('active');
                this.switchMainTab('wallet');
            });
        }

        if (this.btnExportCsvMenu) {
            this.btnExportCsvMenu.addEventListener('click', () => {
                this.userDropdown.classList.remove('active');
                const view = this.refreshView();
                const accById = Object.fromEntries((this.fm.accounts || []).map(a => [a.id, a]));
                const now = new Date();
                const slug = formatYm(now.getFullYear(), now.getMonth() + 1);
                this.hubView.downloadCsv(`koban_extrato_${slug}.csv`, buildPersonalCsv(view.visible, accById));
            });
        }

        if (this.hubOverviewStrip) {
            this.hubOverviewStrip.addEventListener('click', (e) => {
                const card = e.target.closest('[data-open-hub-tab]');
                if (!card) return;
                this.switchMainTab(card.dataset.openHubTab);
            });
        }

        if (this.btnStatsMenu) {
            this.btnStatsMenu.addEventListener('click', () => {
                this.userDropdown.classList.remove('active');
                this.switchMainTab('health');
            });
        }

        this.fileInput.addEventListener('change', (e) => this.handleFileSelect(e));

        document.getElementById('closeEditModal').addEventListener('click', () => this.closeModal(this.editModal));
        document.getElementById('cancelEdit').addEventListener('click', () => this.closeModal(this.editModal));
        this.editForm.addEventListener('submit', (e) => this.handleFormSubmit(e));
        document.getElementById('editType').addEventListener('change', () => {
            this.updateEditCategoryOptions();
            this.syncEditAccountPaidUi();
        });
        if (this.editAccount) {
            this.editAccount.addEventListener('change', () => {
                this.editCustomBillingMonth = null;
                this.syncEditAccountPaidUi(true);
            });
        }
        const editDateInput = document.getElementById('editDate');
        if (editDateInput) {
            editDateInput.addEventListener('change', () => this.updateEditBillingMonthUi());
        }
        if (this.editBillingMonthPrev) {
            this.editBillingMonthPrev.addEventListener('click', () => this.shiftEditBillingMonth(-1));
        }
        if (this.editBillingMonthNext) {
            this.editBillingMonthNext.addEventListener('click', () => this.shiftEditBillingMonth(1));
        }
        if (this.editBillingMonthReset) {
            this.editBillingMonthReset.addEventListener('click', () => {
                if (this.editCustomBillingMonth) {
                    this.editCustomBillingMonth = null;
                    this.updateEditBillingMonthUi();
                }
            });
        }

        const recurringCheckbox = document.getElementById('isRecurring');
        const recurringOptions = document.getElementById('recurringOptions');
        recurringCheckbox.addEventListener('change', (e) => {
            recurringOptions.style.display = e.target.checked ? 'flex' : 'none';
            this.updateEditBillingMonthUi();
        });
        const recurringInstallmentsInput = document.getElementById('recurringInstallments');
        if (recurringInstallmentsInput) {
            recurringInstallmentsInput.addEventListener('input', () => this.updateEditBillingMonthUi());
        }

        document.getElementById('closeDeleteModal').addEventListener('click', () => this.closeModal(this.deleteModal));
        document.getElementById('cancelDelete').addEventListener('click', () => this.closeModal(this.deleteModal));
        document.getElementById('confirmDelete').addEventListener('click', () => this.handleDeleteConfirm());

        document.getElementById('deleteSingle').addEventListener('click', () => this.handleSeriesDelete('single'));
        document.getElementById('deleteFuture').addEventListener('click', () => this.handleSeriesDelete('future'));
        document.getElementById('deleteAll').addEventListener('click', () => this.handleSeriesDelete('all'));
        document.getElementById('cancelSeriesDelete').addEventListener('click', () => this.closeModal(this.deleteModal));

        document.getElementById('closeSeriesModal').addEventListener('click', () => this.closeModal(document.getElementById('seriesModal')));

        document.getElementById('closeImportModal').addEventListener('click', () => this.closeModal(this.importModal));
        document.getElementById('cancelImport').addEventListener('click', () => this.closeModal(this.importModal));
        document.getElementById('mergeImport').addEventListener('click', () => this.handleImportConfirm(false));
        document.getElementById('replaceImport').addEventListener('click', () => this.handleImportConfirm(true));

        const amountInput = document.getElementById('editAmount');
        amountInput.addEventListener('input', (e) => {
            let value = e.target.value.replace(/\D/g, '');
            if (value === '') value = '0';
            const amount = (parseInt(value) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
            e.target.value = amount;
        });

        const seriesModal = document.getElementById('seriesModal');
        const allModals = [
            this.editModal,
            this.deleteModal,
            this.importModal,
            this.filterModal,
            seriesModal,
            this.subsModal,
            this.cancelSubModal,
            this.deleteSubModal,
            this.statsModal,
            this.hubModal
        ];

        allModals.forEach(modal => {
            if (modal) {
                modal.addEventListener('mousedown', (e) => {
                    this.mousedownTarget = e.target;
                });

                modal.addEventListener('click', (e) => {
                    if (e.target === modal && this.mousedownTarget === modal) {
                        this.closeModal(modal);
                    }
                });
            }
        });

        this.initDescriptionAutocomplete();

        const btnPrivacy = document.getElementById('btnPrivacy');
        const privacyIconShow = document.getElementById('privacyIconShow');
        const privacyIconHide = document.getElementById('privacyIconHide');

        if (readPrivacyPreference()) {
            document.body.classList.add('privacy-mode');
            btnPrivacy.classList.add('active');
            privacyIconShow.style.display = 'none';
            privacyIconHide.style.display = 'block';
        }

        btnPrivacy.addEventListener('click', () => {
            const isActive = document.body.classList.toggle('privacy-mode');
            btnPrivacy.classList.toggle('active', isActive);
            privacyIconShow.style.display = isActive ? 'none' : 'block';
            privacyIconHide.style.display = isActive ? 'block' : 'none';
            savePrivacyPreference(isActive);
            this.showToast(isActive ? 'Modo privacidade ativado' : 'Modo privacidade desativado', 'success');
        });

        this.btnSubscriptions.addEventListener('click', () => {
            this.userDropdown.classList.remove('active');
            this.openSubsModal('expense');
        });
        
        const btnFixedIncomes = document.getElementById('btnFixedIncomes');
        if (btnFixedIncomes) {
            btnFixedIncomes.addEventListener('click', () => {
                this.userDropdown.classList.remove('active');
                this.openSubsModal('income');
            });
        }

        document.getElementById('closeSubsModal').addEventListener('click', () => this.closeModal(this.subsModal));
        document.getElementById('cancelSubs').addEventListener('click', () => this.closeModal(this.subsModal));

        document.getElementById('btnAddSub').addEventListener('click', () => this.showSubsFormView(false));
        document.getElementById('backToSubsList').addEventListener('click', () => this.showSubsListView());

        const subsAmountInput = document.getElementById('subsAmount');
        subsAmountInput.addEventListener('input', (e) => {
            let value = e.target.value.replace(/\D/g, '');
            if (value === '') value = '0';
            const amount = (parseInt(value) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
            e.target.value = amount;
        });

        this.subsForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const rawAmount = document.getElementById('subsAmount').value;
            const amount = parseFloat(rawAmount.replace(/\./g, '').replace(',', '.'));
            const day = parseInt(document.getElementById('subsDay').value);
            const editId = document.getElementById('subsEditId').value;

            if (amount <= 0) {
                this.showToast('O valor deve ser maior que zero', 'error');
                return;
            }

            if (day < 1 || day > 31) {
                this.showToast('Dia deve ser entre 1 e 31', 'error');
                return;
            }

            const data = {
                name: document.getElementById('subsName').value.trim(),
                amount: amount,
                day: day,
                category: document.getElementById('subsCategory').value,
                type: this.currentSubsType || 'expense',
                accountId: this.subsAccount ? (this.subsAccount.value || null) : null
            };

            const isExpense = this.currentSubsType === 'expense';
            const itemName = isExpense ? 'Despesa fixa' : 'Receita fixa';

            try {
                if (editId) {
                    await this.fm.updateSubscription(editId, data);
                    this.showToast(`${itemName} atualizada!`, 'success');
                } else {
                    await this.fm.addSubscription(data);
                    await this.fm.checkRecurringExpenses();
                    this.showToast(`${itemName} adicionada!`, 'success');
                }
                this.subsForm.reset();
                document.getElementById('subsEditId').value = '';
                this.showSubsListView();
                this.renderSubscriptionsList();
            } catch (error) {
                this.showToast(`Erro ao salvar ${itemName.toLowerCase()}`, 'error');
            }
        });

        document.getElementById('closeCancelSubModal').addEventListener('click', () => this.closeModal(this.cancelSubModal));
        document.getElementById('cancelSubNo').addEventListener('click', () => this.closeModal(this.cancelSubModal));

        document.getElementById('cancelSubYes').addEventListener('click', async () => {
            if (this.cancelingSubId) {
                await this.fm.cancelSubscription(this.cancelingSubId);
                this.closeModal(this.cancelSubModal);
                this.showToast('Despesa fixa cancelada', 'success');
                this.renderSubscriptionsList();
                this.cancelingSubId = null;
            }
        });

        document.getElementById('closeDeleteSubModal').addEventListener('click', () => this.closeModal(this.deleteSubModal));
        document.getElementById('cancelDeleteSub').addEventListener('click', () => this.closeModal(this.deleteSubModal));

        document.getElementById('confirmDeleteSub').addEventListener('click', async () => {
            if (this.deletingSubId) {
                try {
                    await this.fm.deleteSubscription(this.deletingSubId);
                    this.closeModal(this.deleteSubModal);
                    this.showToast('Assinatura excluída permanentemente', 'success');
                    this.renderSubscriptionsList();
                    this.deletingSubId = null;
                } catch (error) {
                    console.error('Erro ao excluir assinatura:', error);
                }
            }
        });

        if (this.btnEmailToggle) {
            this.btnEmailToggle.addEventListener('click', () => this.handleEmailToggle());
        }

        if (this.closeUnsubscribeModal) {
            this.closeUnsubscribeModal.addEventListener('click', () => this.closeModal(this.unsubscribeModal));
        }
        if (this.confirmUnsubscribe) {
            this.confirmUnsubscribe.addEventListener('click', () => this.closeModal(this.unsubscribeModal));
        }
    }

    setDefaultDate() {
        this.setDatePickerValue(document.getElementById('editDate'), todayString());
    }

    updateEditCategoryOptions(preserveValue = null) {
        const type = document.getElementById('editType').value;
        const categorySelect = document.getElementById('editCategory');

        const categories = CATEGORIES[type] || {};

        categorySelect.innerHTML = '';

        for (const key of Object.keys(categories)) {
            const label = CATEGORY_NAMES[key] || key;
            const option = document.createElement('option');
            option.value = key;
            option.dataset.iconKey = key;
            option.textContent = label;
            categorySelect.appendChild(option);
        }

        if (preserveValue && categories[preserveValue]) {
            categorySelect.value = preserveValue;
        }
    }

    buildFilters() {
        const hasManualDates = Boolean(this.currentFilters.startDate || this.currentFilters.endDate);
        let startDate = this.currentFilters.startDate || null;
        let endDate = this.currentFilters.endDate || null;

        if (!hasManualDates && this.overviewScope === 'month' && this.overviewYm) {
            const [y, m] = this.overviewYm.split('-').map(Number);
            const lastDay = new Date(y, m, 0).getDate();
            startDate = `${this.overviewYm}-01`;
            endDate = `${this.overviewYm}-${String(lastDay).padStart(2, '0')}`;
        }

        return {
            startDate,
            endDate,
            type: this.currentFilters.type || null,
            category: this.currentFilters.category || null,
            accountId: this.currentFilters.accountId || null,
            status: this.currentFilters.status || null,
            search: this.currentFilters.search || null
        };
    }

    populateAccountSelect(selectEl, selectedValue = '', options = {}) {
        if (!selectEl) return;
        const {
            emptyLabel = 'Sem conta vinculada',
            includeUnlinkedOption = false
        } = options;
        const active = (this.fm.accounts || [])
            .filter(a => !a.archived)
            .slice()
            .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));

        selectEl.innerHTML = '';
        const defaultOpt = document.createElement('option');
        defaultOpt.value = '';
        defaultOpt.textContent = emptyLabel;
        selectEl.appendChild(defaultOpt);

        active.forEach(acc => {
            const opt = document.createElement('option');
            opt.value = acc.id;
            const kindLabel = acc.type === 'credit_card'
                ? 'Cartão'
                : acc.type === 'benefit'
                    ? 'Benefício'
                    : (ACCOUNT_TYPE_LABELS[acc.type] || 'Conta');
            opt.textContent = `${acc.name} (${kindLabel})`;
            selectEl.appendChild(opt);
        });

        if (includeUnlinkedOption) {
            const noneOpt = document.createElement('option');
            noneOpt.value = '__none__';
            noneOpt.textContent = 'Sem conta vinculada';
            selectEl.appendChild(noneOpt);
        }

        const exists = Array.from(selectEl.options).some(o => o.value === selectedValue);
        selectEl.value = exists ? selectedValue : '';
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    }

    populateSharedSpaceSelect(selectedValue = '') {
        if (!this.editSharedSpace || !this.editSharedSpaceGroup) return;
        const spaces = this.fm.sharedSpaces || [];
        if (this.isEditing || spaces.length === 0) {
            this.editSharedSpaceGroup.style.display = 'none';
            this.editSharedSpace.value = '';
            return;
        }
        this.editSharedSpaceGroup.style.display = 'block';
        this.editSharedSpace.innerHTML = '<option value="">Apenas pessoal</option>';
        spaces.forEach(sp => {
            const opt = document.createElement('option');
            opt.value = sp.id;
            opt.textContent = sp.name;
            this.editSharedSpace.appendChild(opt);
        });
        const exists = Array.from(this.editSharedSpace.options).some(o => o.value === selectedValue);
        this.editSharedSpace.value = exists ? selectedValue : '';
        this.editSharedSpace.dispatchEvent(new Event('change', { bubbles: true }));
    }

    syncEditAccountPaidUi(autoLinkSpace = false) {
        const type = document.getElementById('editType')?.value || 'expense';
        if (this.editIsPaidLabel) {
            this.editIsPaidLabel.textContent = type === 'income' ? 'Já recebido' : 'Já pago';
        }
        const accId = this.editAccount ? this.editAccount.value : '';
        const acc = accId ? (this.fm.accounts || []).find(a => a.id === accId) || null : null;
        const isCard = acc?.type === 'credit_card';

        if (this.editIsPaidGroup) {
            this.editIsPaidGroup.style.display = isCard ? 'none' : 'flex';
        }
        if (this.editBillingMonthGroup) {
            this.editBillingMonthGroup.style.display = isCard ? 'flex' : 'none';
        }
        if (this.editCardPaidHint) {
            this.editCardPaidHint.style.display = isCard ? 'block' : 'none';
        }
        if (isCard && this.editIsPaid) {
            this.editIsPaid.checked = false;
        }
        this.updateEditBillingMonthUi();
        if (autoLinkSpace && !this.isEditing && acc?.linkedSharedSpaceId && this.editSharedSpace) {
            const exists = Array.from(this.editSharedSpace.options).some(o => o.value === acc.linkedSharedSpaceId);
            if (exists) {
                this.editSharedSpace.value = acc.linkedSharedSpaceId;
                this.editSharedSpace.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }
    }

    getAutoEditBillingMonth() {
        const accId = this.editAccount ? this.editAccount.value : '';
        const acc = accId ? (this.fm.accounts || []).find(a => a.id === accId) || null : null;
        if (acc?.type !== 'credit_card') return null;
        const dateStr = document.getElementById('editDate')?.value || todayString();
        return computeBillingCycle(dateStr, acc.closingDay);
    }

    getEffectiveEditBillingMonth() {
        const autoYm = this.getAutoEditBillingMonth();
        if (!autoYm) return null;
        return this.editCustomBillingMonth || autoYm;
    }

    shiftEditBillingMonth(delta) {
        const autoYm = this.getAutoEditBillingMonth();
        const current = this.getEffectiveEditBillingMonth();
        if (!autoYm || !current) return;
        const next = stepYearMonth(current, delta);
        const minYm = stepYearMonth(autoYm, -12);
        const maxYm = stepYearMonth(autoYm, 24);
        if (next < minYm || next > maxYm) return;
        this.editCustomBillingMonth = next === autoYm ? null : next;
        this.updateEditBillingMonthUi();
    }

    updateEditBillingMonthUi() {
        if (!this.editBillingMonthGroup || !this.editBillingMonthLabel || !this.editBillingMonthMeta) return;
        const autoYm = this.getAutoEditBillingMonth();
        if (!autoYm) {
            this.editBillingMonthGroup.style.display = 'none';
            return;
        }
        const effectiveYm = this.editCustomBillingMonth || autoYm;
        const isCustom = Boolean(this.editCustomBillingMonth && this.editCustomBillingMonth !== autoYm);
        const isRecurring = !this.isEditing && document.getElementById('isRecurring')?.checked;
        const instCount = isRecurring ? parseInt(document.getElementById('recurringInstallments')?.value || '0', 10) : 0;

        this.editBillingMonthLabel.textContent = shortMonthLabel(effectiveYm);
        this.editBillingMonthLabel.classList.toggle('is-custom', isCustom);

        if (instCount > 1) {
            const lastYm = stepYearMonth(effectiveYm, instCount - 1);
            this.editBillingMonthMeta.textContent = `${isCustom ? 'Manual' : 'Auto'} · até ${shortMonthLabel(lastYm)}`;
        } else {
            this.editBillingMonthMeta.textContent = isCustom ? 'Manual · clique p/ auto' : 'Automática';
        }
        this.editBillingMonthMeta.classList.toggle('is-custom', isCustom);

        const minYm = stepYearMonth(autoYm, -12);
        const maxYm = stepYearMonth(autoYm, 24);
        if (this.editBillingMonthPrev) this.editBillingMonthPrev.disabled = effectiveYm <= minYm;
        if (this.editBillingMonthNext) this.editBillingMonthNext.disabled = effectiveYm >= maxYm;
    }

    refreshView() {
        this.view = this.fm.getFilteredView(this.buildFilters());
        return this.view;
    }

    render() {
        const view = this.refreshView();

        this.renderActiveFilters();
        this.renderDashboard(view);
        this.renderHubOverviewStrip();

        const typeFilter = this.currentFilters.type;
        if (!typeFilter || typeFilter === 'expense') {
            this.renderChart(view);
        } else {
            if (this.chart) {
                this.chart.destroy();
                this.chart = null;
                this.noChartData.style.display = 'block';
                this.chartCanvas.style.display = 'none';
            }
        }

        if (!typeFilter || typeFilter === 'income') {
            this.renderIncomeChart(view);
        } else {
            if (this.incomeChart) {
                this.incomeChart.destroy();
                this.incomeChart = null;
                this.noIncomeData.style.display = 'block';
                this.incomeChartCanvas.style.display = 'none';
            }
        }

        this.updateFilterOptions();
        this.renderTransactionsList(view);

        if (this.statsModal && this.statsModal.classList.contains('active') && this.statsView) {
            this.statsView.render();
        }
        if (this.hubView && (this.activeMainTab !== 'overview' || this.hubView.isOpen())) {
            this.hubView.render();
        }
    }

    renderActiveFilters() {
        this.activeFiltersContainer.innerHTML = '';
        const filters = [];

        if (this.currentFilters.startDate) {
            const [y, m, d] = this.currentFilters.startDate.split('-');
            filters.push({ key: 'startDate', label: `Início: ${d}/${m}/${y}` });
        }
        if (this.currentFilters.endDate) {
            const [y, m, d] = this.currentFilters.endDate.split('-');
            filters.push({ key: 'endDate', label: `Fim: ${d}/${m}/${y}` });
        }
        if (this.currentFilters.type) {
            const label = this.currentFilters.type === 'income' ? 'Receitas' : 'Despesas';
            filters.push({ key: 'type', label: label });
        }
        if (this.currentFilters.category) {
            const name = CATEGORY_NAMES[this.currentFilters.category] || this.currentFilters.category;
            filters.push({ key: 'category', label: name });
        }
        if (this.currentFilters.accountId) {
            let accLabel = 'Sem conta';
            if (this.currentFilters.accountId !== '__none__') {
                const found = (this.fm.accounts || []).find(a => a.id === this.currentFilters.accountId);
                accLabel = found ? found.name : 'Conta';
            }
            filters.push({ key: 'accountId', label: `Conta: ${accLabel}` });
        }
        if (this.currentFilters.status) {
            let label = this.currentFilters.status;
            const type = this.currentFilters.type;
            
            if (label === 'overdue') {
                if (type === 'income') label = '🚨 Atrasadas';
                else if (type === 'expense') label = '🚨 Vencidas';
                else label = '🚨 Atrasadas/Vencidas';
            } else if (label === 'pending') {
                if (type === 'income') label = '📅 A Receber';
                else if (type === 'expense') label = '📅 A Vencer';
                else label = '📅 Pendentes';
            } else if (label === 'paid') {
                if (type === 'income') label = '✅ Recebidas';
                else if (type === 'expense') label = '✅ Pagas';
                else label = '✅ Concluídas';
            }
            filters.push({ key: 'status', label: label });
        }

        filters.forEach(filter => {
            const chip = document.createElement('div');
            chip.className = 'filter-chip';
            chip.innerHTML = `
                <span>${filter.label}</span>
                <button type="button" aria-label="Remover filtro">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            `;
            chip.querySelector('button').addEventListener('click', () => this.removeFilter(filter.key));
            this.activeFiltersContainer.appendChild(chip);
        });
    }

    removeFilter(key) {
        this.currentFilters[key] = '';

        if (key === 'startDate') {
            this.setDatePickerValue(this.filterStartDate, '');
            if (this.filterEndDate._flatpickr) {
                this.filterEndDate._flatpickr.set('minDate', null);
            }
        }
        if (key === 'endDate') {
            this.setDatePickerValue(this.filterEndDate, '');
            if (this.filterStartDate._flatpickr) {
                this.filterStartDate._flatpickr.set('maxDate', null);
            }
        }
        if (key === 'type') {
            this.filterType.value = '';
            this.filterType.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (key === 'status') {
            this.filterStatus.value = '';
            this.filterStatus.dispatchEvent(new Event('change', { bubbles: true }));
        }
        this.updateFilterOptions();
        if (key === 'category') {
            this.filterCategory.value = '';
            this.filterCategory.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (key === 'accountId' && this.filterAccount) {
            this.filterAccount.value = '';
            this.filterAccount.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (key === 'search') this.searchInput.value = '';

        this.currentPage = 1;
        this.render();
    }

    renderDashboard(view = null) {
        const filters = this.buildFilters();
        const summary = view ? view.summary : this.refreshView().summary;
        this.summary = summary;

        const hasManualDates = Boolean(this.currentFilters.startDate || this.currentFilters.endDate);
        const isFiltered = Boolean(
            hasManualDates ||
            this.currentFilters.category ||
            this.currentFilters.accountId ||
            this.currentFilters.search ||
            this.currentFilters.status ||
            this.currentFilters.type
        );
        const now = new Date();
        const activeYm = this.overviewYm || formatYm(now.getFullYear(), now.getMonth() + 1);
        const activeMonthShort = shortMonthLabel(activeYm);
        const portfolio = computePortfolioSummary(this.fm.accounts, this.fm.investments, this.fm.transactions, now);

        if (this.overviewMonthLabel) {
            this.overviewMonthLabel.textContent = hasManualDates
                ? 'Período personalizado'
                : this.overviewScope === 'month'
                    ? longMonthLabel(activeYm)
                    : 'Todo o período';
        }
        if (this.btnOverviewScopeMonth && this.btnOverviewScopeAll) {
            this.btnOverviewScopeMonth.classList.toggle('active', !hasManualDates && this.overviewScope === 'month');
            this.btnOverviewScopeAll.classList.toggle('active', !hasManualDates && this.overviewScope === 'all');
        }
        if (this.overviewMonthBar) {
            this.overviewMonthBar.classList.toggle('has-manual-dates', hasManualDates);
        }

        const incomeLabelEl = document.getElementById('incomeLabel');
        const expenseLabelEl = document.getElementById('expenseLabel');

        let displayBalance;
        let displayIncome;
        let displayExpense;

        if (isFiltered) {
            displayBalance = summary.balance;
            displayIncome = summary.income;
            displayExpense = summary.expense;
            this.balanceLabel.textContent = 'Resultado do Filtro';
            this.balanceLabel.title = 'Receitas menos despesas no período filtrado';
            if (incomeLabelEl) incomeLabelEl.textContent = 'Entradas';
            if (expenseLabelEl) expenseLabelEl.textContent = 'Despesas';
        } else {
            // Paridade 1:1 com Android e Relógio: Saldo em contas + Entradas/Despesas alinhados com os gráficos e lista
            displayBalance = portfolio.bankCashBalance;
            displayIncome = summary.income;
            displayExpense = summary.expense;
            this.balanceLabel.textContent = 'Saldo em contas';
            this.balanceLabel.title = 'Saldo disponível nas contas bancárias (mesma soma do Android e Relógio)';
            if (incomeLabelEl) {
                incomeLabelEl.textContent = this.overviewScope === 'month'
                    ? `Entradas · ${activeMonthShort}`
                    : 'Entradas';
            }
            if (expenseLabelEl) {
                expenseLabelEl.textContent = this.overviewScope === 'month'
                    ? `Despesas · ${activeMonthShort}`
                    : 'Despesas';
            }
        }

        const { futureExpenses, overdueExpenses, futureIncomes, overdueIncomes } = summary;

        this.balanceValue.textContent = this.formatCurrency(displayBalance);
        this.incomeValue.textContent = this.formatCurrency(displayIncome);
        this.expenseValue.textContent = this.formatCurrency(displayExpense);

        const openInvoicesCard = document.getElementById('openInvoicesCard');
        const openInvoicesValue = document.getElementById('openInvoicesValue');
        if (openInvoicesCard && openInvoicesValue) {
            openInvoicesValue.textContent = this.formatCurrency(portfolio.totalOpenInvoices);
            if (!isFiltered && portfolio.totalOpenInvoices > 0) {
                openInvoicesCard.style.display = 'flex';
                openInvoicesCard.onclick = () => this.switchMainTab('wallet');
            } else {
                openInvoicesCard.style.display = 'none';
            }
        }

        const futureElement = document.getElementById('futureValue');
        const futureCard = document.querySelector('.card.future');
        if (futureElement && futureCard) {
            futureElement.textContent = this.formatCurrency(futureExpenses);
            if (futureExpenses === 0) {
                futureCard.style.display = 'none';
            } else {
                futureCard.style.display = 'flex';
            }
        }

        const overdueElement = document.getElementById('overdueValue');
        const overdueCard = document.querySelector('.card.overdue');
        if (overdueElement && overdueCard) {
            overdueElement.textContent = this.formatCurrency(overdueExpenses);
            if (overdueExpenses === 0) {
                overdueCard.style.display = 'none';
            } else {
                overdueCard.style.display = 'flex';
            }
        }

        const futureIncomeElement = document.getElementById('futureIncomeValue');
        const futureIncomeCard = document.querySelector('.card.future-income');
        if (futureIncomeElement && futureIncomeCard) {
            futureIncomeElement.textContent = this.formatCurrency(futureIncomes);
            if (futureIncomes === 0) {
                futureIncomeCard.style.display = 'none';
            } else {
                futureIncomeCard.style.display = 'flex';
            }
        }

        const overdueIncomeElement = document.getElementById('overdueIncomeValue');
        const overdueIncomeCard = document.querySelector('.card.overdue-income');
        if (overdueIncomeElement && overdueIncomeCard) {
            overdueIncomeElement.textContent = this.formatCurrency(overdueIncomes);
            if (overdueIncomes === 0) {
                overdueIncomeCard.style.display = 'none';
            } else {
                overdueIncomeCard.style.display = 'flex';
            }
        }
    }

    updateDashboardFiltered() {
        const view = this.refreshView();
        this.renderDashboard(view);
        this.renderTransactionsList(view);
    }

    renderChart(view = null) {
        const expenses = view
            ? view.expenseByCategory
            : this.fm.getFilteredExpensesByCategory(this.buildFilters());
        const categories = Object.keys(expenses);
        this.expenseChartCategories = categories;

        if (categories.length === 0) {
            if (this.chart) {
                this.chart.destroy();
                this.chart = null;
            }
            this.chartCanvas.style.display = 'none';
            this.noChartData.style.display = 'block';

            const hasFilter = this.currentFilters.startDate || this.currentFilters.endDate || this.currentFilters.type || this.currentFilters.category || this.currentFilters.accountId || this.currentFilters.status || this.currentFilters.search;
            this.noChartData.textContent = hasFilter
                ? 'Sem dados para o filtro selecionado'
                : this.overviewScope === 'month'
                    ? 'Sem despesas neste mês'
                    : 'Adicione despesas para ver o gráfico';
            return;
        }

        this.chartCanvas.style.display = 'block';
        this.noChartData.style.display = 'none';

        const labels = categories.map(c => CATEGORY_NAMES[c] || c);
        const data = categories.map(c => expenses[c]);
        const colors = categories.map(c => EXPENSE_COLORS[c] || '#6b7280');

        if (this.chart) {
            this.chart.data.labels = labels;
            this.chart.data.datasets[0].data = data;
            this.chart.data.datasets[0].backgroundColor = colors;
            this.chart.update();
        } else {
            const themeColors = this.getChartThemeColors();
            this.chart = new Chart(this.chartCanvas, {
                type: 'doughnut',
                data: {
                    labels: labels,
                    datasets: [{
                        data: data,
                        backgroundColor: colors,
                        borderColor: themeColors.surfaceLow,
                        borderWidth: 3
                    }]
                },
                options: {
                    cutout: '66%',
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            onHover: (e) => e.native.target.style.cursor = 'pointer',
                            onLeave: (e) => e.native.target.style.cursor = 'default',
                            onClick: (e, legendItem, legend) => {
                                const index = legendItem.index;
                                const chart = legend.chart;
                                chart.toggleDataVisibility(index);
                                chart.update();

                                const category = this.expenseChartCategories[index];
                                if (this.fm.excludedCategories.has(category)) {
                                    this.fm.excludedCategories.delete(category);
                                } else {
                                    this.fm.excludedCategories.add(category);
                                }

                                setTimeout(() => {
                                    this.updateDashboardFiltered();
                                }, 0);
                            },
                            labels: {
                                color: themeColors.textSecondary,
                                padding: 14,
                                usePointStyle: true,
                                pointStyle: 'circle',
                                font: {
                                    family: 'Inter',
                                    size: 12
                                },
                                generateLabels: (chart) => {
                                    const data = chart.data;
                                    const currentColors = this.getChartThemeColors();
                                    if (data.labels.length && data.datasets.length) {
                                        return data.labels.map((label, i) => {
                                            const meta = chart.getDatasetMeta(0);
                                            const style = meta.controller.getStyle(i);

                                            return {
                                                text: label,
                                                fontColor: currentColors.textSecondary,
                                                fillStyle: !chart.getDataVisibility(i) ? currentColors.muted : style.backgroundColor,
                                                strokeStyle: !chart.getDataVisibility(i) ? currentColors.muted : style.borderColor,
                                                lineWidth: 0,
                                                hidden: !chart.getDataVisibility(i),
                                                index: i
                                            };
                                        });
                                    }
                                    return [];
                                }
                            }
                        },
                        tooltip: {
                            callbacks: {
                                label: (context) => {
                                    const value = context.raw;
                                    const total = context.dataset.data.reduce((acc, val, i) => {
                                        return context.chart.getDataVisibility(i) ? acc + val : acc;
                                    }, 0);
                                    const percentage = ((value / total) * 100).toFixed(1);
                                    return `${context.label}: ${this.formatCurrency(value)} (${percentage}%)`;
                                }
                            }
                        }
                    },
                    cutout: '60%'
                }
            });
        }
    }

    renderIncomeChart(view = null) {
        const incomes = view
            ? view.incomeByCategory
            : this.fm.getFilteredIncomesByCategory(this.buildFilters());
        const categories = Object.keys(incomes);
        this.incomeChartCategories = categories;

        if (categories.length === 0) {
            if (this.incomeChart) {
                this.incomeChart.destroy();
                this.incomeChart = null;
            }
            this.incomeChartCanvas.style.display = 'none';
            this.noIncomeData.style.display = 'block';

            const hasFilter = this.currentFilters.startDate || this.currentFilters.endDate || this.currentFilters.type || this.currentFilters.category || this.currentFilters.accountId || this.currentFilters.status || this.currentFilters.search;
            this.noIncomeData.textContent = hasFilter
                ? 'Sem dados para o filtro selecionado'
                : this.overviewScope === 'month'
                    ? 'Sem receitas neste mês'
                    : 'Adicione receitas para ver o gráfico';
            return;
        }

        this.incomeChartCanvas.style.display = 'block';
        this.noIncomeData.style.display = 'none';

        const labels = categories.map(c => CATEGORY_NAMES[c] || c);
        const data = categories.map(c => incomes[c]);
        const colors = categories.map(c => INCOME_COLORS[c] || '#22c55e');

        if (this.incomeChart) {
            this.incomeChart.data.labels = labels;
            this.incomeChart.data.datasets[0].data = data;
            this.incomeChart.data.datasets[0].backgroundColor = colors;
            this.incomeChart.update();
        } else {
            const themeColors = this.getChartThemeColors();
            this.incomeChart = new Chart(this.incomeChartCanvas, {
                type: 'doughnut',
                data: {
                    labels: labels,
                    datasets: [{
                        data: data,
                        backgroundColor: colors,
                        borderColor: themeColors.surfaceLow,
                        borderWidth: 3
                    }]
                },
                options: {
                    cutout: '66%',
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            onHover: (e) => e.native.target.style.cursor = 'pointer',
                            onLeave: (e) => e.native.target.style.cursor = 'default',
                            onClick: (e, legendItem, legend) => {
                                const index = legendItem.index;
                                const chart = legend.chart;
                                chart.toggleDataVisibility(index);
                                chart.update();

                                const category = this.incomeChartCategories[index];
                                if (this.fm.excludedIncomeCategories.has(category)) {
                                    this.fm.excludedIncomeCategories.delete(category);
                                } else {
                                    this.fm.excludedIncomeCategories.add(category);
                                }

                                setTimeout(() => {
                                    this.updateDashboardFiltered();
                                }, 0);
                            },
                            labels: {
                                color: themeColors.textSecondary,
                                padding: 14,
                                usePointStyle: true,
                                pointStyle: 'circle',
                                font: {
                                    family: 'Inter',
                                    size: 12
                                },
                                generateLabels: (chart) => {
                                    const data = chart.data;
                                    const currentColors = this.getChartThemeColors();
                                    if (data.labels.length && data.datasets.length) {
                                        return data.labels.map((label, i) => {
                                            const meta = chart.getDatasetMeta(0);
                                            const style = meta.controller.getStyle(i);

                                            return {
                                                text: label,
                                                fontColor: currentColors.textSecondary,
                                                fillStyle: !chart.getDataVisibility(i) ? currentColors.muted : style.backgroundColor,
                                                strokeStyle: !chart.getDataVisibility(i) ? currentColors.muted : style.borderColor,
                                                lineWidth: 0,
                                                hidden: !chart.getDataVisibility(i),
                                                index: i
                                            };
                                        });
                                    }
                                    return [];
                                }
                            }
                        },
                        tooltip: {
                            callbacks: {
                                label: (context) => {
                                    const value = context.raw;
                                    const total = context.dataset.data.reduce((acc, val, i) => {
                                        return context.chart.getDataVisibility(i) ? acc + val : acc;
                                    }, 0);
                                    const percentage = ((value / total) * 100).toFixed(1);
                                    return `${context.label}: ${this.formatCurrency(value)} (${percentage}%)`;
                                }
                            }
                        }
                    },
                    cutout: '60%'
                }
            });
        }
    }

    updateFilterOptions() {
        const selectedType = this.filterType.value;
        const previousCategory = this.filterCategory.value;

        const filterStatusContainer = this.filterStatus.closest('.form-group');
        if (filterStatusContainer) {
            const currentStatus = this.filterStatus.value;
            this.filterStatus.innerHTML = '<option value="">Todos os status</option>';
            if (selectedType === 'income') {
                this.filterStatus.innerHTML += `
                    <option value="overdue">Atrasadas</option>
                    <option value="pending">A receber</option>
                    <option value="paid">Recebidas</option>
                `;
            } else if (selectedType === 'expense') {
                this.filterStatus.innerHTML += `
                    <option value="overdue">Vencidas</option>
                    <option value="pending">A vencer</option>
                    <option value="paid">Pagas</option>
                `;
            } else {
                this.filterStatus.innerHTML += `
                    <option value="overdue">Atrasadas/Vencidas</option>
                    <option value="pending">Pendentes</option>
                    <option value="paid">Concluídas</option>
                `;
            }
            if (currentStatus) {
                this.filterStatus.value = currentStatus;
            }
            filterStatusContainer.style.display = 'block';
        }

        const categories = this.fm.getAvailableCategories();
        this.filterCategory.innerHTML = '<option value="">Todas as categorias</option>';

        const uniqueOptions = new Set();

        categories.forEach(c => {
            const isExpense = CATEGORIES.expense[c] || c === 'outros';
            const isIncome = CATEGORIES.income[c] || c === 'outros_receita';

            if (selectedType === 'expense' && !isExpense) return;
            if (selectedType === 'income' && !isIncome) return;

            let key = c;
            let name = CATEGORY_NAMES[c] || c;

            if (c === 'outros' || c === 'outros_receita') {
                key = 'outros';
                name = 'Outros';
            }

            if (!uniqueOptions.has(key)) {
                uniqueOptions.add(key);
                this.filterCategory.innerHTML += `<option value="${key}" data-icon-key="${key}">${name}</option>`;
            }
        });

        if (previousCategory && uniqueOptions.has(previousCategory)) {
            this.filterCategory.value = previousCategory;
        }

        if (this.filterAccount) {
            this.populateAccountSelect(this.filterAccount, this.currentFilters.accountId || this.filterAccount.value || '', {
                emptyLabel: 'Todas as contas',
                includeUnlinkedOption: true
            });
        }
    }

    renderHubOverviewStrip() {
        if (!this.hubOverviewStrip) return;
        const hasAnyData = (this.fm.transactions?.length || 0) > 0 ||
            (this.fm.accounts?.length || 0) > 0 ||
            (this.fm.goals?.length || 0) > 0 ||
            (this.fm.sharedSpaces?.length || 0) > 0;
        if (!hasAnyData) {
            this.hubOverviewStrip.style.display = 'none';
            return;
        }
        const now = new Date();
        const ym = this.overviewScope === 'month' && this.overviewYm
            ? this.overviewYm
            : formatYm(now.getFullYear(), now.getMonth() + 1);
        const health = evaluateFinancialHealth(
            this.fm.transactions,
            this.fm.accounts,
            this.fm.investments,
            this.fm.getBudgetTargetPct(),
            ym,
            now
        );
        const portfolio = computePortfolioSummary(this.fm.accounts, this.fm.investments, this.fm.transactions, now);
        const isPrivacy = document.body.classList.contains('privacy-mode');
        const fmt = (v) => isPrivacy ? 'R$ ••••' : this.hubView.brl(v);

        const goalsCount = this.fm.goals.length;
        const invCount = this.fm.investments.length;
        const groupsCount = this.fm.sharedSpaces.length;

        this.hubOverviewStrip.style.display = 'grid';
        this.hubOverviewStrip.innerHTML = `
            <div class="hub-strip-card" data-open-hub-tab="health">
                <div>
                    <div class="hub-kpi-label">Nota financeira</div>
                    <div class="hub-kpi-value">${isPrivacy ? '••' : health.score}/100</div>
                    <div class="hub-muted">${escapeHtmlValue(health.band)}</div>
                </div>
                <span class="hub-badge ${health.score >= 65 ? 'positive' : health.score >= 45 ? 'warning' : 'negative'}">Análise →</span>
            </div>
            <div class="hub-strip-card" data-open-hub-tab="wallet">
                <div>
                    <div class="hub-kpi-label">Carteira (${this.fm.accounts.length})</div>
                    <div class="hub-kpi-value">${fmt(portfolio.netWorth)}</div>
                    <div class="hub-muted">Faturas: ${fmt(portfolio.totalOpenInvoices)}</div>
                </div>
                <span class="hub-badge">Abrir →</span>
            </div>
            <div class="hub-strip-card" data-open-hub-tab="goals">
                <div>
                    <div class="hub-kpi-label">Metas & Investimentos</div>
                    <div class="hub-kpi-value">${goalsCount} ${goalsCount === 1 ? 'meta' : 'metas'} · ${invCount} ${invCount === 1 ? 'ativo' : 'ativos'}</div>
                    <div class="hub-muted">Investido: ${fmt(portfolio.totalInvestmentsCurrent)}</div>
                </div>
                <span class="hub-badge positive">Ver →</span>
            </div>
            <div class="hub-strip-card" data-open-hub-tab="groups">
                <div>
                    <div class="hub-kpi-label">Grupos</div>
                    <div class="hub-kpi-value">${groupsCount} ${groupsCount === 1 ? 'grupo' : 'grupos'}</div>
                    <div class="hub-muted">Contas conjuntas & Vaquinhas</div>
                </div>
                <span class="hub-badge">Abrir →</span>
            </div>
        `;
    }

    formatDayGroupHeader(dateIso, todayStr) {
        if (!dateIso || dateIso.length < 10) return dateIso || '';
        const [y, m, d] = dateIso.substring(0, 10).split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        const monthShort = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
        const nowYear = new Date().getFullYear();
        const datePretty = y === nowYear ? `${d} ${monthShort}` : `${d} ${monthShort} ${y}`;

        if (dateIso.substring(0, 10) === todayStr) return `Hoje · ${datePretty}`;
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
        if (dateIso.substring(0, 10) === yestStr) return `Ontem · ${datePretty}`;
        return datePretty;
    }

    renderTransactionsList(view = null) {
        const transactions = view
            ? view.visible
            : this.fm.getFilteredTransactions(this.buildFilters());

        if (this.transactionCount) {
            this.transactionCount.textContent = `(${transactions.length})`;
        }

        this.transactionsList.innerHTML = '';

        const hasFilter = this.currentFilters.startDate || this.currentFilters.endDate || this.currentFilters.type || this.currentFilters.category || this.currentFilters.status || this.currentFilters.search;

        if (transactions.length === 0) {
            this.noTransactions.style.display = 'flex';
            this.paginationControls.style.display = 'none';

            const title = this.noTransactions.querySelector('h3');
            const msg = this.noTransactions.querySelector('p');

            if (hasFilter) {
                title.textContent = 'Nenhuma transação encontrada';
                msg.textContent = 'Tente ajustar os filtros para ver mais resultados.';
            } else {
                title.textContent = 'Nenhuma transação ainda';
                msg.textContent = 'Clique em "+ Adicionar" para começar a controlar seus gastos!';
            }
            return;
        }

        this.noTransactions.style.display = 'none';
        this.paginationControls.style.display = 'flex';

        const totalItems = transactions.length;
        const totalPages = Math.ceil(totalItems / this.itemsPerPage);

        if (this.currentPage > totalPages) this.currentPage = totalPages || 1;
        if (this.currentPage < 1) this.currentPage = 1;

        const start = (this.currentPage - 1) * this.itemsPerPage;
        const end = start + this.itemsPerPage;
        const pageItems = transactions.slice(start, end);

        this.pageInfo.textContent = `Página ${this.currentPage} de ${totalPages}`;
        if (this.currentPage === 1) {
            this.btnPrevPage.classList.add('disabled');
        } else {
            this.btnPrevPage.classList.remove('disabled');
        }
        this.btnPrevPage.removeAttribute('disabled');

        if (this.currentPage >= totalPages) {
            this.btnNextPage.classList.add('disabled');
        } else {
            this.btnNextPage.classList.remove('disabled');
        }
        this.btnNextPage.removeAttribute('disabled');

        const now = new Date();
        const todayStr = todayString();
        const tomorrowStr = tomorrowString();
        const accountsById = new Map((this.fm.accounts || []).map(a => [a.id, a]));

        // Agrupa os lançamentos da página por dia (igual ao Extrato do Android)
        const groups = [];
        const groupMap = new Map();
        pageItems.forEach(t => {
            const key = String(t.date || '').substring(0, 10) || 'sem-data';
            let g = groupMap.get(key);
            if (!g) {
                g = { dateKey: key, items: [], net: 0 };
                groupMap.set(key, g);
                groups.push(g);
            }
            g.items.push(t);
            const amt = Number(t.amount) || 0;
            g.net += t.type === 'income' ? amt : -amt;
        });

        groups.forEach(group => {
            const groupEl = document.createElement('div');
            groupEl.className = 'tx-day-group';

            const netPrefix = group.net > 0.005 ? '+' : group.net < -0.005 ? '−' : '';
            const netClass = group.net > 0.005 ? 'positive' : '';

            const headerEl = document.createElement('div');
            headerEl.className = 'tx-day-header';
            headerEl.innerHTML = `
                <span class="tx-day-label">${this.escapeHtml(this.formatDayGroupHeader(group.dateKey, todayStr))}</span>
                <span class="tx-day-total ${netClass}">${netPrefix}${this.formatCurrency(Math.abs(group.net))}</span>
            `;
            groupEl.appendChild(headerEl);

            const itemsContainer = document.createElement('div');
            itemsContainer.className = 'tx-day-items';

            group.items.forEach(t => {
                const el = document.createElement('div');
                const account = t.accountId ? accountsById.get(t.accountId) || null : null;
                const isCardTx = isCreditCardTransaction(t, account);
                const overdue = isTransactionOverdue(t, account, now);

                let statusClass = '';
                if (t.isPaid) {
                    statusClass = 'paid';
                } else if (overdue) {
                    statusClass = 'overdue';
                } else if (!isCardTx && (t.date === todayStr || t.date === tomorrowStr)) {
                    statusClass = 'due-today';
                }
                el.className = `transaction-item ${t.type} ${statusClass}`.trim();

                const badgeHtml = renderCategoryBadge(t.category, { size: 'md', type: t.type });
                const hasSeries = t.groupId;
                const isPaid = t.isPaid === true;
                const paidClass = isPaid ? 'checked' : '';
                const signPrefix = t.type === 'income' ? '+' : '−';

                const metaParts = [];
                if (t.category) metaParts.push(this.getCategoryName(t.category));
                if (account?.name) metaParts.push(account.name);
                if (t.installmentTotal > 1 && t.installmentCurrent) {
                    metaParts.push(`${t.installmentCurrent}/${t.installmentTotal}`);
                }
                if (t.subscriptionId || t.isRecurring) metaParts.push('Fixa');

                const billingCycleYm = isCardTx
                    ? ((t.billingMonth && /^\d{4}-\d{2}$/.test(String(t.billingMonth))) ? t.billingMonth : computeBillingCycle(t.date, account?.closingDay))
                    : '';
                const billingChip = billingCycleYm
                    ? `<span class="tx-chip tx-chip-card">Fat. ${this.escapeHtml(fullMonthLabel(billingCycleYm))}</span>`
                    : '';
                const overdueChip = overdue
                    ? `<span class="tx-chip tx-chip-overdue">Vencida</span>`
                    : '';

                el.innerHTML = `
                    <div class="transaction-info">
                        ${badgeHtml}
                        <div class="transaction-details">
                            <div class="transaction-title-row">
                                <span class="transaction-desc" title="${this.escapeHtml(t.description)}">${this.escapeHtml(t.description)}</span>
                                ${billingChip}
                                ${overdueChip}
                            </div>
                            <div class="transaction-meta">
                                ${this.escapeHtml(metaParts.join(' · '))}
                            </div>
                        </div>
                    </div>
                    <div class="transaction-actions">
                        <span class="transaction-amount ${t.type}">
                            ${signPrefix}${this.formatCurrency(t.amount)}
                        </span>
                        <div class="action-buttons">
                            ${hasSeries ? `
                            <button class="action-btn series-btn" data-action="series" data-group-id="${this.escapeHtml(t.groupId)}" title="Ver Série">
                                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>
                                    <polyline points="2 17 12 22 22 17"></polyline>
                                    <polyline points="2 12 12 17 22 12"></polyline>
                                </svg>
                            </button>
                            ` : ''}
                            ${!isCardTx ? `
                            <button class="action-btn paid-btn ${paidClass}" data-action="paid" data-id="${this.escapeHtml(t.id)}" title="${isPaid ? (t.type === 'income' ? 'Marcar como não recebido' : 'Marcar como não pago') : (t.type === 'income' ? 'Marcar como recebido' : 'Marcar como pago')}">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <polyline points="20 6 9 17 4 12"></polyline>
                                </svg>
                            </button>
                            ` : ''}
                            <button class="action-btn edit" data-action="edit" data-id="${this.escapeHtml(t.id)}" title="Editar">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                                </svg>
                            </button>
                            <button class="action-btn delete" data-action="delete" data-id="${this.escapeHtml(t.id)}" title="Excluir">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <polyline points="3 6 5 6 21 6"></polyline>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                </svg>
                            </button>
                        </div>
                    </div>
                `;

                itemsContainer.appendChild(el);
            });

            groupEl.appendChild(itemsContainer);
            this.transactionsList.appendChild(groupEl);
        });
    }

    togglePaid(id) {
        this.fm.togglePaid(id);

        const seriesModal = document.getElementById('seriesModal');
        if (seriesModal && seriesModal.classList.contains('active')) {
            const t = this.fm.get(id);
            if (t && t.groupId) {
                this.openSeriesModal(t.groupId);
            }
        }
    }

    openFilterModal() {
        this.setDatePickerValue(this.filterStartDate, this.currentFilters.startDate);
        this.setDatePickerValue(this.filterEndDate, this.currentFilters.endDate);
        this.filterType.value = this.currentFilters.type;

        this.filterType.dispatchEvent(new Event('change', { bubbles: true }));
        this.updateFilterOptions();

        this.filterCategory.value = this.currentFilters.category;
        this.filterCategory.dispatchEvent(new Event('change', { bubbles: true }));

        if (this.filterAccount) {
            this.filterAccount.value = this.currentFilters.accountId || '';
            this.filterAccount.dispatchEvent(new Event('change', { bubbles: true }));
        }

        this.filterStatus.value = this.currentFilters.status;
        this.filterStatus.dispatchEvent(new Event('change', { bubbles: true }));

        this.openModal(this.filterModal);
    }

    openAddModal() {
        this.isEditing = false;
        this.editingId = null;
        this.modalTitle.textContent = 'Nova Transação';

        document.getElementById('editId').value = '';
        document.getElementById('editDescription').value = '';
        document.getElementById('editAmount').value = '';
        document.getElementById('editType').value = 'expense';
        document.getElementById('editType').dispatchEvent(new Event('change', { bubbles: true }));

        const isRecurringInput = document.getElementById('isRecurring');
        const recurringGroup = isRecurringInput.closest('.checkbox-group');

        isRecurringInput.checked = false;
        isRecurringInput.disabled = false;
        if (recurringGroup) recurringGroup.style.display = 'flex';

        document.getElementById('recurringOptions').style.display = 'none';

        document.getElementById('recurringInstallments').value = '';

        this.updateEditCategoryOptions();
        this.populateAccountSelect(this.editAccount, this.currentFilters.accountId && this.currentFilters.accountId !== '__none__' ? this.currentFilters.accountId : '', {
            emptyLabel: 'Sem conta vinculada'
        });
        if (this.editIsPaid) this.editIsPaid.checked = true;
        this.editCustomBillingMonth = null;
        this.populateSharedSpaceSelect('');
        this.setDefaultDate();
        this.syncEditAccountPaidUi(true);
        this.closeDescAutocomplete();

        this.openModal(this.editModal);
    }

    openEditModal(id) {
        const t = this.fm.get(id);
        if (!t) return;

        this.isEditing = true;
        this.editingId = id;
        this.modalTitle.textContent = 'Editar Transação';

        document.getElementById('editId').value = t.id;
        document.getElementById('editDescription').value = t.description;
        document.getElementById('editAmount').value = t.amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
        this.setDatePickerValue(document.getElementById('editDate'), t.date);
        document.getElementById('editType').value = t.type;
        document.getElementById('editType').dispatchEvent(new Event('change', { bubbles: true }));

        const isRecurringInput = document.getElementById('isRecurring');
        const recurringGroup = isRecurringInput.closest('.checkbox-group');

        if (recurringGroup) recurringGroup.style.display = 'none';

        isRecurringInput.checked = t.isRecurring || false;
        isRecurringInput.disabled = true;
        document.getElementById('recurringOptions').style.display = 'none';

        this.updateEditCategoryOptions(t.category);
        document.getElementById('editCategory').dispatchEvent(new Event('change', { bubbles: true }));
        this.populateAccountSelect(this.editAccount, t.accountId || '', {
            emptyLabel: 'Sem conta vinculada'
        });
        if (this.editIsPaid) this.editIsPaid.checked = t.isPaid === true;
        const editAcc = t.accountId ? (this.fm.accounts || []).find(a => a.id === t.accountId) || null : null;
        const autoYm = editAcc?.type === 'credit_card' ? computeBillingCycle(t.date, editAcc.closingDay) : null;
        this.editCustomBillingMonth = (t.billingMonth && autoYm && t.billingMonth !== autoYm) ? t.billingMonth : null;
        this.populateSharedSpaceSelect('');
        this.syncEditAccountPaidUi(false);
        this.closeDescAutocomplete();

        this.editModal.style.zIndex = '1010';
        this.openModal(this.editModal);
    }

    normalizeSearchText(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim();
    }

    getUniqueDescriptions(query = '') {
        const allTx = [...(this.fm.transactions || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        const map = new Map();

        allTx.forEach(t => {
            if (!t.description) return;
            const cleanDesc = t.description.replace(/\s*\(\d+\/\d+\)$/, '').trim();
            if (!cleanDesc) return;
            const key = this.normalizeSearchText(cleanDesc);
            if (!key) return;

            if (!map.has(key)) {
                map.set(key, {
                    description: cleanDesc,
                    norm: key,
                    type: t.type || 'expense',
                    category: t.category || 'outros',
                    accountId: t.accountId || '',
                    lastAmount: Number(t.amount) || 0,
                    lastDate: t.date || '',
                    count: 1
                });
            } else {
                const entry = map.get(key);
                entry.count += 1;
            }
        });

        const items = Array.from(map.values());
        const normQuery = this.normalizeSearchText(query);

        if (!normQuery) {
            return items
                .sort((a, b) => {
                    if (b.count !== a.count) return b.count - a.count;
                    return (b.lastDate || '').localeCompare(a.lastDate || '');
                })
                .slice(0, 8);
        }

        return items
            .filter(item => item.norm.includes(normQuery))
            .sort((a, b) => {
                const aStarts = a.norm.startsWith(normQuery) ? 1 : 0;
                const bStarts = b.norm.startsWith(normQuery) ? 1 : 0;
                if (bStarts !== aStarts) return bStarts - aStarts;
                if (b.count !== a.count) return b.count - a.count;
                return (b.lastDate || '').localeCompare(a.lastDate || '');
            })
            .slice(0, 8);
    }

    highlightAutocompleteMatch(text, query) {
        const safeText = String(text || '');
        const normQuery = this.normalizeSearchText(query);
        if (!normQuery) return this.escapeHtml(safeText);

        const normText = safeText
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();

        const idx = normText.indexOf(normQuery);
        if (idx === -1) return this.escapeHtml(safeText);

        const before = safeText.slice(0, idx);
        const match = safeText.slice(idx, idx + normQuery.length);
        const after = safeText.slice(idx + normQuery.length);

        return `${this.escapeHtml(before)}<span class="desc-autocomplete-match">${this.escapeHtml(match)}</span>${this.escapeHtml(after)}`;
    }

    renderDescAutocomplete(query = '') {
        if (!this.descAutocompleteList || !this.editDescription) return;

        const suggestions = this.getUniqueDescriptions(query);
        this.currentAutocompleteItems = suggestions;
        this.autocompleteActiveIndex = -1;

        if (suggestions.length === 0) {
            this.closeDescAutocomplete();
            return;
        }

        const isQueryEmpty = !this.normalizeSearchText(query);
        const headerLabel = isQueryEmpty ? 'Mais usados e recentes' : `Sugestões encontradas (${suggestions.length})`;

        this.descAutocompleteList.innerHTML = `
            <div class="desc-autocomplete-header">
                <span>${headerLabel}</span>
                <span>↑↓ Enter</span>
            </div>
            ${suggestions.map((item, idx) => {
                const badgeHtml = renderCategoryBadge(item.category, { size: 'sm', type: item.type });
                const catName = CATEGORY_NAMES[item.category] || item.category;
                return `
                    <div class="desc-autocomplete-item" data-index="${idx}">
                        <div class="desc-autocomplete-left">
                            ${badgeHtml}
                            <span class="desc-autocomplete-text">${this.highlightAutocompleteMatch(item.description, query)}</span>
                            ${item.count > 1 ? `<span class="desc-autocomplete-freq" title="Usado ${item.count} vezes">${item.count}x</span>` : ''}
                        </div>
                        <div class="desc-autocomplete-right">
                            <span class="desc-autocomplete-cat">${catName}</span>
                            <span class="desc-autocomplete-amount">${this.formatCurrency(item.lastAmount)}</span>
                        </div>
                    </div>
                `;
            }).join('')}
        `;

        this.descAutocompleteList.querySelectorAll('.desc-autocomplete-item').forEach(el => {
            el.addEventListener('mousedown', (e) => {
                // mousedown prevents input blur from firing before selection
                e.preventDefault();
                const idx = parseInt(el.getAttribute('data-index'), 10);
                if (!isNaN(idx) && this.currentAutocompleteItems[idx]) {
                    this.selectAutocompleteItem(this.currentAutocompleteItems[idx]);
                }
            });
        });

        this.descAutocompleteList.classList.add('open');
    }

    updateAutocompleteActiveItem() {
        if (!this.descAutocompleteList) return;
        const items = this.descAutocompleteList.querySelectorAll('.desc-autocomplete-item');
        items.forEach((el, idx) => {
            if (idx === this.autocompleteActiveIndex) {
                el.classList.add('active');
                el.scrollIntoView({ block: 'nearest' });
            } else {
                el.classList.remove('active');
            }
        });
    }

    selectAutocompleteItem(item) {
        if (!item || !this.editDescription) return;

        this.editDescription.value = item.description;

        const typeSelect = document.getElementById('editType');
        const catSelect = document.getElementById('editCategory');

        if (typeSelect && item.type) {
            typeSelect.value = item.type;
            typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        this.updateEditCategoryOptions(item.category);
        if (catSelect && item.category) {
            catSelect.value = item.category;
            catSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (this.editAccount && item.accountId) {
            const exists = Array.from(this.editAccount.options).some(o => o.value === item.accountId);
            if (exists) {
                this.editAccount.value = item.accountId;
                this.editAccount.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        this.closeDescAutocomplete();

        const amountInput = document.getElementById('editAmount');
        if (amountInput && !amountInput.value) {
            amountInput.focus();
        }
    }

    closeDescAutocomplete() {
        if (!this.descAutocompleteList) return;
        this.descAutocompleteList.classList.remove('open');
        this.descAutocompleteList.innerHTML = '';
        this.autocompleteActiveIndex = -1;
        this.currentAutocompleteItems = [];
    }

    initDescriptionAutocomplete() {
        if (!this.editDescription || !this.descAutocompleteList) return;

        this.editDescription.addEventListener('input', () => {
            this.renderDescAutocomplete(this.editDescription.value);
        });

        this.editDescription.addEventListener('click', () => {
            if (!this.descAutocompleteList.classList.contains('open')) {
                this.renderDescAutocomplete(this.editDescription.value);
            }
        });

        this.editDescription.addEventListener('keydown', (e) => {
            const isOpen = this.descAutocompleteList.classList.contains('open');
            const count = this.currentAutocompleteItems.length;

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!isOpen) {
                    this.renderDescAutocomplete(this.editDescription.value);
                } else if (count > 0) {
                    this.autocompleteActiveIndex = (this.autocompleteActiveIndex + 1) % count;
                    this.updateAutocompleteActiveItem();
                }
            } else if (e.key === 'ArrowUp' && isOpen && count > 0) {
                e.preventDefault();
                this.autocompleteActiveIndex = (this.autocompleteActiveIndex - 1 + count) % count;
                this.updateAutocompleteActiveItem();
            } else if (e.key === 'Enter' && isOpen && this.autocompleteActiveIndex >= 0) {
                e.preventDefault();
                this.selectAutocompleteItem(this.currentAutocompleteItems[this.autocompleteActiveIndex]);
            } else if (e.key === 'Tab' && isOpen && this.autocompleteActiveIndex >= 0) {
                this.selectAutocompleteItem(this.currentAutocompleteItems[this.autocompleteActiveIndex]);
            } else if (e.key === 'Escape' && isOpen) {
                e.preventDefault();
                e.stopPropagation();
                this.closeDescAutocomplete();
            }
        });

        document.addEventListener('click', (e) => {
            const group = this.editDescription.closest('.desc-autocomplete-group');
            if (group && !group.contains(e.target)) {
                this.closeDescAutocomplete();
            }
        });
    }

    handleFormSubmit(e) {
        e.preventDefault();

        const rawAmount = document.getElementById('editAmount').value;
        const parseAmount = parseFloat(rawAmount.replace(/\./g, '').replace(',', '.'));

        if (parseAmount <= 0) {
            this.showToast('O valor deve ser maior que zero', 'error');
            return;
        }

        const selectedAccountId = this.editAccount ? (this.editAccount.value || null) : null;
        const selectedAccount = selectedAccountId
            ? (this.fm.accounts || []).find(a => a.id === selectedAccountId) || null
            : null;
        const isCardAccount = selectedAccount?.type === 'credit_card';

        const data = {
            description: document.getElementById('editDescription').value.trim(),
            amount: parseAmount,
            date: document.getElementById('editDate').value,
            type: document.getElementById('editType').value,
            category: document.getElementById('editCategory').value,
            accountId: selectedAccountId
        };
        if (isCardAccount) {
            const chosenBilling = this.getEffectiveEditBillingMonth();
            if (chosenBilling) data.billingMonth = chosenBilling;
        } else if (this.editIsPaid) {
            data.isPaid = this.editIsPaid.checked === true;
        }

        const isRecurring = document.getElementById('isRecurring').checked;
        if (isRecurring && !this.isEditing) {
            const installments = parseInt(document.getElementById('recurringInstallments').value);
            if (!installments || installments < 2) {
                this.showToast('Informe o número de parcelas (mínimo 2)', 'error');
                document.getElementById('recurringInstallments').focus();
                return;
            }
            data.isRecurring = true;
            data.installments = installments;
        }

        const syncErrorCallback = () => {
            this.showToast('Erro ao sincronizar com a nuvem. Será sincronizado ao reconectar.', 'error');
        };

        const offlineCallback = () => {
            this.showToast('Você está offline. Será sincronizado ao reconectar.', 'info');
        };

        if (this.isEditing && this.editingId) {
            this.fm.update(this.editingId, data, syncErrorCallback, offlineCallback);
            this.showToast('Transação atualizada!', 'success');

            const seriesModal = document.getElementById('seriesModal');
            if (seriesModal && seriesModal.classList.contains('active')) {
                const t = this.fm.get(this.editingId);
                if (t && t.groupId) {
                    this.openSeriesModal(t.groupId);
                }
            }
        } else {
            this.fm.add(data, syncErrorCallback, offlineCallback);
            const sharedSpaceId = this.editSharedSpace && this.editSharedSpaceGroup?.style.display !== 'none'
                ? this.editSharedSpace.value
                : '';
            if (sharedSpaceId) {
                this.fm.mirrorTransactionToSharedSpace(sharedSpaceId, {
                    description: data.description,
                    amount: data.amount,
                    date: data.date,
                    type: data.type,
                    category: data.category
                }).catch(() => {});
            }
            this.showToast(data.installments ? 'Parcelas geradas com sucesso!' : 'Transação adicionada!', 'success');
        }

        this.closeModal(this.editModal, true);
        this.render();
    }

    openDeleteModal(id) {
        const t = this.fm.get(id);
        if (!t) return;

        this.pendingDeleteId = id;
        this.pendingDeleteGroup = t.groupId || null;
        this.pendingDeleteDate = t.date;

        const sign = t.type === 'income' ? '+' : '-';
        const safeDesc = this.escapeHtml(t.description);

        this.deleteInfo.innerHTML = `
            <span class="delete-desc" title="${safeDesc}">${safeDesc}</span>
            <span class="delete-amount">${sign} ${this.formatCurrency(t.amount)}</span>
        `;

        const defaultActions = document.getElementById('defaultDeleteActions');
        const seriesActions = document.getElementById('seriesDeleteActions');

        if (this.pendingDeleteGroup) {
            defaultActions.style.display = 'none';
            seriesActions.style.display = 'grid';
        } else {
            defaultActions.style.display = 'flex';
            seriesActions.style.display = 'none';
        }

        this.openModal(this.deleteModal);
    }

    handleDeleteConfirm() {
        if (this.pendingDeleteId) {
            this.handleSeriesDelete('single');
        }
    }

    handleSeriesDelete(mode) {
        if (!this.pendingDeleteId) return;

        const syncErrorCallback = () => {
            this.showToast('Erro ao sincronizar com a nuvem. Será sincronizado ao reconectar.', 'error');
        };

        const offlineCallback = () => {
            this.showToast('Você está offline. Será sincronizado ao reconectar.', 'info');
        };

        const success = this.fm.deleteSeries(
            this.pendingDeleteGroup,
            mode,
            this.pendingDeleteDate,
            this.pendingDeleteId,
            syncErrorCallback,
            offlineCallback
        );

        if (success) {
            this.pendingDeleteId = null;
            this.pendingDeleteGroup = null;
            this.pendingDeleteDate = null;
            this.closeModal(this.deleteModal, true);
            this.render();

            let msg = 'Transação excluída!';
            if (mode === 'future') msg = 'Transações futuras excluídas!';
            if (mode === 'all') msg = 'Série excluída com sucesso!';
            this.showToast(msg, 'success');
        }
    }

    openSeriesModal(groupId) {
        const transactions = this.fm.getGroupTransactions(groupId);
        if (!transactions || transactions.length === 0) return;

        this.seriesModal = document.getElementById('seriesModal');
        const listContainer = document.getElementById('seriesList');
        const summaryContainer = document.getElementById('seriesSummary');

        listContainer.innerHTML = '';

        const totalAmount = transactions.reduce((sum, t) => sum + t.amount, 0);
        const remainingAmount = transactions
            .filter(t => !t.isPaid)
            .reduce((sum, t) => sum + t.amount, 0);

        const totalCount = transactions.length;
        const paidCount = transactions.filter(t => t.isPaid).length;
        const progressPercent = totalCount > 0 ? Math.round((paidCount / totalCount) * 100) : 0;

        const isModalAlreadyOpen = this.seriesModal.classList.contains('active');
        const existingFill = isModalAlreadyOpen ? summaryContainer.querySelector('.series-progress-fill') : null;

        const isIncome = transactions[0] && transactions[0].type === 'income';
        const remainingLabel = isIncome ? 'Restante a Receber' : 'Restante a Pagar';
        const progressLabel = isIncome ? 'parcelas recebidas' : 'parcelas pagas';

        if (existingFill) {
            summaryContainer.querySelectorAll('.series-stat strong')[1].textContent = this.formatCurrency(remainingAmount);
            summaryContainer.querySelector('.series-progress-label').textContent = `${paidCount} de ${totalCount} ${progressLabel} (${progressPercent}%)`;
            existingFill.style.width = `${progressPercent}%`;
        } else {
            summaryContainer.innerHTML = `
                <div class="series-stat">
                    <span>Total das Parcelas</span>
                    <strong>${this.formatCurrency(totalAmount)}</strong>
                </div>
                <div class="series-stat">
                    <span>${remainingLabel}</span>
                    <strong>${this.formatCurrency(remainingAmount)}</strong>
                </div>
                <div class="series-progress">
                    <span class="series-progress-label">${paidCount} de ${totalCount} ${progressLabel} (${progressPercent}%)</span>
                    <div class="series-progress-bar">
                        <div class="series-progress-fill"></div>
                    </div>
                </div>
            `;
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    const fill = summaryContainer.querySelector('.series-progress-fill');
                    if (fill) fill.style.width = `${progressPercent}%`;
                });
            });
        }

        const now = new Date();
        const todayStr = todayString();
        const tomorrowStr = tomorrowString();
        const accountsById = new Map((this.fm.accounts || []).map(a => [a.id, a]));

        transactions.forEach(t => {
            const account = t.accountId ? accountsById.get(t.accountId) || null : null;
            const isCardTx = isCreditCardTransaction(t, account);
            const overdue = isTransactionOverdue(t, account, now);
            const isPaid = t.isPaid === true;
            let statusClass = 'future';

            if (isPaid) {
                statusClass = 'paid';
            } else if (overdue) {
                statusClass = 'overdue';
            } else if (!isCardTx && (t.date === todayStr || t.date === tomorrowStr)) {
                statusClass = 'due-today';
            }

            const div = document.createElement('div');
            div.className = `series-item ${statusClass}`;

            const badgeHtml = renderCategoryBadge(t.category, { size: 'md', type: t.type });
            const billingCycleYm = isCardTx
                ? ((t.billingMonth && /^\d{4}-\d{2}$/.test(String(t.billingMonth))) ? t.billingMonth : computeBillingCycle(t.date, account?.closingDay))
                : '';
            const billingLabel = billingCycleYm ? ` • Fat. ${fullMonthLabel(billingCycleYm)}` : '';

            div.innerHTML = `
            <div style="display: flex; align-items: center; gap: 0.85rem; flex: 1; min-width: 0; width: 100%;">
                ${badgeHtml}
                <div class="series-item-info">
                    <span class="series-desc" title="${this.escapeHtml(t.description)}">${this.escapeHtml(t.description)}</span>
                    <span class="series-date">${this.formatDate(t.date)} • ${CATEGORY_NAMES[t.category] || t.category}${this.escapeHtml(billingLabel)}</span>
                </div>
            </div>
            
            <div class="series-item-actions">
                ${!isCardTx ? `
                <button class="series-action-btn btn-pay ${isPaid ? 'checked' : ''}" title="${isPaid ? (t.type === 'income' ? 'Marcar como não recebido' : 'Marcar como não pago') : (t.type === 'income' ? 'Marcar como recebido' : 'Marcar como pago')}">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                </button>
                ` : ''}
                
                <button class="series-action-btn btn-edit" title="Editar">
                   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                    </svg>
                </button>

                <span class="series-item-amount currency-${t.type}">
                    ${this.formatCurrency(t.amount)}
                </span>
            </div>
        `;

            const payBtn = div.querySelector('.btn-pay');
            if (payBtn) {
                payBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.togglePaid(t.id);
                });
            }

            div.querySelector('.btn-edit').addEventListener('click', (e) => {
                e.stopPropagation();
                this.openEditModal(t.id);
            });

            listContainer.appendChild(div);
        });

        this.openModal(this.seriesModal);
    }

    async openSubsModal(type = 'expense') {
        this.currentSubsType = type;
        this.showSubsListView();
        this.renderSubscriptionsList();
        this.openModal(this.subsModal);

        this.fm.onSubsUpdateCallback = () => {
            if (this.subsModal.classList.contains('active')) {
                this.renderSubscriptionsList();
            }
        };
    }

    renderSubscriptionsList() {
        this.subsList.innerHTML = '';

        try {
            const subscriptions = this.fm.getSubscriptions().filter(s => (s.type || 'expense') === this.currentSubsType);

            if (subscriptions.length === 0) {
                this.noSubs.style.display = 'block';
                this.subsList.style.display = 'none';
                if (this.subsTotalValue) this.subsTotalValue.textContent = this.formatCurrency(0);
                return;
            }

            this.noSubs.style.display = 'none';
            this.subsList.style.display = '';

            const total = subscriptions
                .filter(sub => sub.active !== false)
                .reduce((sum, sub) => sum + (parseFloat(sub.amount) || 0), 0);

            if (this.subsTotalValue) {
                this.subsTotalValue.textContent = this.formatCurrency(total);
            }

            const accountsById = new Map((this.fm.accounts || []).map(a => [a.id, a]));
            subscriptions.forEach(sub => {
                const badgeHtml = renderCategoryBadge(sub.category, { size: 'md', type: this.currentSubsType || 'expense' });
                const linkedAcc = sub.accountId ? accountsById.get(sub.accountId) : null;
                const div = document.createElement('div');
                const isActive = sub.active !== false;
                div.className = `subs-item ${isActive ? '' : 'inactive'}`;

                let actionButtons = '';
                if (isActive) {
                    actionButtons = `
                        <button class="btn-edit-sub" data-id="${sub.id}" title="Editar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                        </button>
                        <button class="btn-cancel-sub" data-id="${sub.id}" title="Cancelar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    `;
                } else {
                    actionButtons = `
                         <button class="btn-edit-sub" data-id="${sub.id}" title="Editar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                        </button>
                        <button class="btn-activate-sub" data-id="${sub.id}" title="Reativar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </button>
                        <button class="btn-delete-sub" data-id="${sub.id}" title="Excluir Permanentemente">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                            </svg>
                        </button>
                    `;
                }

                div.innerHTML = `
                    <div class="subs-item-info">
                        ${badgeHtml}
                        <div class="subs-details">
                            <span class="subs-name">${this.escapeHtml(sub.name)}</span>
                            <span class="subs-meta">Dia ${sub.day} • ${CATEGORY_NAMES[sub.category] || sub.category}${linkedAcc ? ` • ${this.escapeHtml(linkedAcc.name)}` : ''}</span>
                        </div>
                    </div>
                    <div class="subs-item-actions">
                        <div class="subs-action-buttons">
                            ${actionButtons}
                        </div>
                        <span class="subs-amount ${this.currentSubsType === 'income' ? 'income' : ''}">${this.formatCurrency(sub.amount)}</span>
                    </div>
                `;

                div.querySelector('.btn-edit-sub').addEventListener('click', () => {
                    this.showSubsFormView(true, sub);
                });

                if (isActive) {
                    div.querySelector('.btn-cancel-sub').addEventListener('click', (e) => {
                        const id = e.currentTarget.dataset.id;
                        const name = sub.name;
                        const amount = this.formatCurrency(sub.amount);
                        this.openCancelSubModal(id, name, amount);
                    });
                } else {
                    div.querySelector('.btn-activate-sub').addEventListener('click', async (e) => {
                        const id = e.currentTarget.dataset.id;
                        try {
                            await this.fm.activateSubscription(id);
                            await this.fm.checkRecurringExpenses(id);
                            this.showToast('Assinatura reativada e verificada!', 'success');
                        } catch (error) {
                            console.error(error);
                            this.showToast('Erro ao reativar assinatura', 'error');
                        }
                    });

                    div.querySelector('.btn-delete-sub').addEventListener('click', (e) => {
                        const id = e.currentTarget.dataset.id;
                        const name = sub.name;
                        this.openDeleteSubModal(id, name);
                    });
                }

                this.subsList.appendChild(div);
            });
        } catch (error) {
            console.error('Erro ao carregar assinaturas:', error);
            this.showToast('Erro ao carregar assinaturas', 'error');
        }
    }

    openCancelSubModal(id, name, amount) {
        this.cancelingSubId = id;
        this.cancelSubInfo.innerHTML = `
            <span class="delete-desc">${this.escapeHtml(name)}</span>
            <span class="delete-amount">${amount}/mês</span>
        `;
        this.openModal(this.cancelSubModal);
    }

    openDeleteSubModal(id, name) {
        this.deletingSubId = id;
        this.deleteSubInfo.innerHTML = `
            <span class="delete-desc">${this.escapeHtml(name)}</span>
        `;
        this.openModal(this.deleteSubModal);
    }

    showSubsListView() {
        this.subsModal.classList.add('showing-list');
        document.getElementById('subsListView').style.display = 'flex';
        document.getElementById('subsFormView').style.display = 'none';
        
        const isExpense = this.currentSubsType === 'expense';
        document.getElementById('subsModalTitle').textContent = isExpense ? 'Despesas Fixas' : 'Receitas Fixas';
        const noSubsText = isExpense ? 'Nenhuma despesa fixa cadastrada' : 'Nenhuma receita fixa cadastrada';
        const noSubsDesc = isExpense ? 'Cadastre despesas recorrentes como Netflix, aluguel, internet...' : 'Cadastre seu salário, rendimentos ou aluguéis a receber...';
        
        const noSubsP = this.noSubs.querySelector('p');
        const noSubsSpan = this.noSubs.querySelector('span');
        if (noSubsP) noSubsP.textContent = noSubsText;
        if (noSubsSpan) noSubsSpan.textContent = noSubsDesc;

        this.subsForm.reset();
        document.getElementById('subsEditId').value = '';
    }

    showSubsFormView(isEdit = false, sub = null) {
        this.subsModal.classList.remove('showing-list');
        document.getElementById('subsListView').style.display = 'none';
        document.getElementById('subsFormView').style.display = 'block';

        const isExpense = this.currentSubsType === 'expense';
        const categorySelect = document.getElementById('subsCategory');
        
        categorySelect.innerHTML = '';
        const cats = isExpense ? CATEGORIES.expense : CATEGORIES.income;
        for (const val of Object.keys(cats)) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.dataset.iconKey = val;
            opt.textContent = CATEGORY_NAMES[val] || val;
            categorySelect.appendChild(opt);
        }

        const subsNameInput = document.getElementById('subsName');
        if (subsNameInput) {
            subsNameInput.placeholder = isExpense ? 'Ex: Netflix, Aluguel, Academia' : 'Ex: Salário, Aluguel a receber, Investimentos';
        }

        if (isEdit && sub) {
            document.getElementById('subsModalTitle').textContent = isExpense ? 'Editar Despesa Fixa' : 'Editar Receita Fixa';
            document.getElementById('subsName').value = sub.name;
            document.getElementById('subsAmount').value = (sub.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
            document.getElementById('subsDay').value = sub.day;
            categorySelect.value = sub.category;
            categorySelect.dispatchEvent(new Event('change'));
            this.populateAccountSelect(this.subsAccount, sub.accountId || '', { emptyLabel: 'Sem conta vinculada' });
            document.getElementById('subsEditId').value = sub.id;
            document.getElementById('subsSubmitBtn').textContent = 'Salvar';
        } else {
            document.getElementById('subsModalTitle').textContent = isExpense ? 'Nova Despesa Fixa' : 'Nova Receita Fixa';
            this.subsForm.reset();
            document.getElementById('subsEditId').value = '';
            document.getElementById('subsSubmitBtn').textContent = 'Adicionar';
            categorySelect.selectedIndex = 0;
            categorySelect.dispatchEvent(new Event('change'));
            this.populateAccountSelect(this.subsAccount, '', { emptyLabel: 'Sem conta vinculada' });
        }
    }

    async handleExport() {
        const data = await this.fm.export();
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `koban_backup_${new Date().toISOString().split('T')[0]}.json`;
        a.click();

        URL.revokeObjectURL(url);
        this.showToast('Backup exportado com sucesso!', 'success');
    }

    handleFileSelect(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const data = JSON.parse(event.target.result);

                if (!data || !Array.isArray(data.transactions)) {
                    this.showToast('Arquivo inválido: lista de transações ausente', 'error');
                    return;
                }

                this.pendingImportData = data;
                const importSummaryEl = document.getElementById('importSummary');
                if (importSummaryEl) {
                    const txCount = data.transactions.length;
                    const subCount = Array.isArray(data.subscriptions) ? data.subscriptions.length : 0;
                    const parts = [`${txCount} ${txCount === 1 ? 'lançamento' : 'lançamentos'}`];
                    if (subCount > 0) parts.push(`${subCount} ${subCount === 1 ? 'conta fixa' : 'contas fixas'}`);
                    importSummaryEl.textContent = `Encontramos ${parts.join(' e ')} neste backup. Como deseja importar?`;
                }
                this.openModal(this.importModal);
            } catch (err) {
                this.showToast('Arquivo inválido!', 'error');
            }
        };
        reader.readAsText(file);
        this.fileInput.value = '';
    }

    async handleImportConfirm(replace) {
        if (!this.pendingImportData) return;

        const btnMerge = document.getElementById('mergeImport');
        const btnReplace = document.getElementById('replaceImport');
        const btnCancel = document.getElementById('cancelImport');

        const originalMergeText = btnMerge.textContent;
        const originalReplaceText = btnReplace.textContent;

        btnMerge.disabled = true;
        btnReplace.disabled = true;
        btnCancel.disabled = true;

        if (replace) {
            btnReplace.textContent = 'Importando...';
        } else {
            btnMerge.textContent = 'Importando...';
        }

        try {
            const result = await this.fm.import(this.pendingImportData, replace);
            const skipped = result.skipped || 0;
            this.pendingImportData = null;
            this.closeModal(this.importModal, true);
            this.render();

            let message = replace
                ? `Dados substituídos! ${result.imported} transações gravadas.`
                : `Dados mesclados! ${result.imported} transações novas.`;
            if (result.subscriptionsImported > 0) {
                message += ` ${result.subscriptionsImported} assinatura(s).`;
            }
            if (skipped > 0) message += ` ${skipped} inválida(s) ignorada(s).`;

            this.showToast(message, skipped > 0 ? 'info' : 'success');
        } catch (err) {
            this.showToast('Erro ao importar: ' + err.message, 'error');
        } finally {
            btnMerge.disabled = false;
            btnReplace.disabled = false;
            btnCancel.disabled = false;
            btnMerge.textContent = originalMergeText;
            btnReplace.textContent = originalReplaceText;
        }
    }

    formatCurrency(value) {
        return new Intl.NumberFormat('pt-BR', {
            style: 'currency',
            currency: 'BRL'
        }).format(value);
    }

    setDatePickerValue(element, value) {
        if (!element) return;
        if (element._flatpickr) {
            element._flatpickr.setDate(value, true);
        } else {
            element.value = value;
        }
    }

    formatDate(dateString) {
        if (!dateString) return '';

        const date = parseDateOnly(dateString);
        if (!date) return dateString;

        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        return `${day}/${month}/${date.getFullYear()}`;
    }

    getCategoryName(key) {
        return CATEGORY_NAMES[key] || key;
    }

    getCategoryColor(type, key) {
        if (type === 'income') return 'var(--income-color)';
        return EXPENSE_COLORS[key] || 'var(--text-primary)';
    }

    getCategoryColorBg(type, key) {
        if (type === 'income') return 'rgba(34, 197, 94, 0.1)';
        const color = EXPENSE_COLORS[key];
        return color ? `${color}20` : 'rgba(255, 255, 255, 0.05)';
    }

    escapeHtml(text) {
        return escapeHtmlValue(text);
    }

    openModal(modal) {
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
    }

    closeModal(modal, isSubmit = false) {
        if (!modal) return;

        modal.classList.remove('active');

        if (document.querySelectorAll('.modal.active').length === 0) {
            document.body.style.overflow = '';
        }

        if (modal === this.editModal) {
            this.closeDescAutocomplete();
            this.editForm.reset();
            this.setDefaultDate();
            document.getElementById('editType').dispatchEvent(new Event('change', { bubbles: true }));
        } else if (modal === this.subsModal) {
            this.showSubsListView();
        }
        else if (modal === this.filterModal) {
            if (!isSubmit) {
                this.filterForm.reset();
            }
        } else if (modal === this.statsModal && this.statsView) {
            this.statsView.close();
        } else if (modal === this.hubModal && this.hubView) {
            this.hubView.close();
        }
    }

    handleAuthClick() {
        if (!auth || !googleProvider) {
            this.showToast('Login indisponível. Verifique sua conexão e recarregue a página.', 'error');
            return;
        }

        if (auth.currentUser) {
            auth.signOut().then(() => {
                this.fm.stopListener();
                this.showToast('Você saiu com sucesso!', 'success');
            }).catch(e => {
                this.showToast('Erro ao sair.', 'error');
            });
            return;
        }

        // Em iOS e em PWA standalone o popup costuma ser bloqueado: usa redirect.
        if (isIOSDevice() || isStandalonePwa()) {
            auth.signInWithRedirect(googleProvider).catch((error) => {
                console.error('Erro no login por redirect:', error);
                this.showToast('Erro no login Google.', 'error');
            });
            return;
        }

        auth.signInWithPopup(googleProvider).then((result) => {
            this.showToast(`Bem-vindo, ${result.user.displayName}!`, 'success');
        }).catch((error) => {
            console.error(error);
            this.showToast('Erro no login Google.', 'error');
        });
    }

    async handleEmailToggle() {
        if (!auth || !auth.currentUser) {
            this.showToast('Entre com sua conta para alterar as notificações.', 'info');
            return;
        }

        if (this.btnEmailToggle) this.btnEmailToggle.disabled = true;

        try {
            const newState = await this.fm.toggleEmailNotifications();
            if (this.txtEmailToggle) {
                this.txtEmailToggle.innerHTML = newState ? 'Notificações Email' : 'Email Desativado';
            }
            if (this.btnEmailToggle) {
                this.btnEmailToggle.style.opacity = newState ? '1' : '0.5';
                const svg = this.btnEmailToggle.querySelector('svg');
                if (svg) svg.style.color = newState ? 'inherit' : 'gray';
            }
            this.showToast(`Notificações por email ${newState ? 'ativadas' : 'desativadas'}.`, 'success');
        } catch (e) {
            this.showToast('Erro ao atualizar configurações.', 'error');
        } finally {
            if (this.btnEmailToggle) this.btnEmailToggle.disabled = false;
        }
    }

    updateAuthUI(user) {
        const authLoading = document.getElementById('authLoading');
        const authContent = document.getElementById('authContent');

        if (user) {
            this.loginOverlay.style.display = 'none';
            this.btnLogin.style.display = 'none';
            this.userInfo.style.display = 'block';
            this.userAvatar.src = user.photoURL || 'https://ui-avatars.com/api/?name=Visi+tante&background=random';
            if (this.userName) this.userName.textContent = user.displayName || 'Visitante';
            if (this.userEmail) this.userEmail.textContent = user.email || 'Conta Temporária';

            if (this.btnImport) this.btnImport.style.display = 'none';
            if (this.btnExport) this.btnExport.style.display = 'none';

            const urlParams = new URLSearchParams(window.location.search);
            if (urlParams.get('email') === 'off') {
                this.fm.setEmailNotifications(false).then(() => {
                    this.openModal(this.unsubscribeModal);
                    const newUrl = window.location.pathname;
                    window.history.replaceState({}, document.title, newUrl);
                }).catch(e => console.error(e));
            }

            setTimeout(() => {
                const settings = this.fm.getSettings();
                if (this.txtEmailToggle) {
                    this.txtEmailToggle.innerHTML = settings.emailNotifications ? 'Notificações Email' : 'Email Desativado';
                }
                if (this.btnEmailToggle) {
                    this.btnEmailToggle.style.opacity = settings.emailNotifications ? '1' : '0.5';
                    const svg = this.btnEmailToggle.querySelector('svg');
                    if (svg) svg.style.color = settings.emailNotifications ? 'inherit' : 'gray';
                }
            }, 1000);

        } else {
            this.loginOverlay.style.display = 'flex';

            if (authLoading) authLoading.style.display = 'none';
            if (authContent) authContent.style.display = 'flex';

            this.btnLogin.style.display = 'flex';
            this.btnLogin.title = 'Login com Google';
            this.loginText.textContent = 'Google Login';
            this.userInfo.style.display = 'none';
            this.userAvatar.src = '';
            if (this.userDropdown) this.userDropdown.classList.remove('active');

            if (this.btnImport) this.btnImport.style.display = 'flex';
            if (this.btnExport) this.btnExport.style.display = 'flex';
        }
    }


    showToast(message, type = '') {
        this.toast.textContent = message;
        this.toast.className = `toast show ${type}`;

        setTimeout(() => {
            this.toast.classList.remove('show');
        }, 3000);
    }
}
