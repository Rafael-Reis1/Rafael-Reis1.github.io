import { auth, db, firebase } from '../services/firebase.js';
import { txLocalCache } from '../services/txLocalCache.js';
import { normalize, parseDateOnly, getYearMonth, todayString, tomorrowString, toDateString } from '../utils/helpers.js';
import { computeBillingCycle, isCreditCardTransaction, isTransactionOverdue, stepYearMonth } from '../domain/planningDomain.js';

export class FinanceManager {
    constructor() {
        this.transactions = [];
        this.subscriptions = [];
        this.accounts = [];
        this.investments = [];
        this.goals = [];
        this.sharedSpaces = [];
        this.sharedEntriesBySpaceId = {};
        this._hasPendingChanges = false;
        this.unsubscribeListener = null;
        this.unsubscribeSubsListener = null;
        this.unsubscribeAccountsListener = null;
        this.unsubscribeInvestmentsListener = null;
        this.unsubscribeGoalsListener = null;
        this.unsubscribeSettingsListener = null;
        this.unsubscribeSharedSpacesListener = null;
        this.sharedEntryUnsubscribers = new Map();
        this._txMap = new Map();
        this._txCursor = null;
        this._txSyncToken = 0;
        this.onSubsUpdateCallback = null;
        this.onPortfolioUpdateCallback = null;
        this.excludedCategories = new Set();
        this.excludedIncomeCategories = new Set();
        // `emailNotifications` é consumido pelas Cloud Functions de envio (fora deste repositório).
        this.settings = { emailNotifications: true, budgetTargetPct: 80, categoryBudgets: {} };
    }

    async fetchSettings(uid) {
        try {
            const doc = await db.collection('finance_data').doc(uid).get();
            if (doc.exists && doc.data().settings) {
                this.settings = { ...this.settings, ...doc.data().settings };
                if (this.settings.budgetTargetPct) {
                    try {
                        localStorage.setItem('finance_budget_target_pct', String(this.settings.budgetTargetPct));
                    } catch (e) {}
                }
            }
        } catch (e) {
            console.error('Error fetching settings:', e);
        }
    }

    getSettings() {
        return this.settings;
    }

    getCategoryBudgets() {
        return this.settings?.categoryBudgets && typeof this.settings.categoryBudgets === 'object'
            ? this.settings.categoryBudgets
            : {};
    }

    async setCategoryBudget(categoryKey, limitAmount) {
        const cleanKey = String(categoryKey || '').trim();
        if (!cleanKey) return;
        const current = { ...this.getCategoryBudgets() };
        const cleanVal = limitAmount != null ? Math.round(Number(limitAmount) * 100) / 100 : null;
        if (!cleanVal || cleanVal <= 0) {
            delete current[cleanKey];
        } else {
            current[cleanKey] = cleanVal;
        }
        this.settings = { ...this.settings, categoryBudgets: current };

        if (this.currentUid() && db) {
            const docRef = db.collection('finance_data').doc(this.currentUid());
            if (!cleanVal || cleanVal <= 0) {
                try {
                    await docRef.update({
                        [`settings.categoryBudgets.${cleanKey}`]: firebase.firestore.FieldValue.delete()
                    });
                } catch (e) {
                    console.error('Erro ao remover limite por categoria:', e);
                }
            } else {
                await docRef.set({
                    settings: { categoryBudgets: { [cleanKey]: cleanVal } }
                }, { merge: true });
            }
        }
    }

    getBudgetTargetPct() {
        const fromSettings = Number(this.settings?.budgetTargetPct);
        if (fromSettings >= 10 && fromSettings <= 100) return fromSettings;
        try {
            const fromLocal = Number(localStorage.getItem('finance_budget_target_pct'));
            if (fromLocal >= 10 && fromLocal <= 100) return fromLocal;
        } catch (e) {}
        return 80;
    }

    async setBudgetTargetPct(pct) {
        const cleanPct = Math.max(10, Math.min(100, Math.round(Number(pct) || 80)));
        this.settings = { ...this.settings, budgetTargetPct: cleanPct };
        try {
            localStorage.setItem('finance_budget_target_pct', String(cleanPct));
        } catch (e) {}

        if (this.currentUid()) {
            try {
                await db.collection('finance_data').doc(this.currentUid()).set({
                    settings: { budgetTargetPct: cleanPct }
                }, { merge: true });
            } catch (e) {
                console.error('Erro ao salvar meta de orçamento no Firebase:', e);
            }
        }
        return cleanPct;
    }

    async toggleEmailNotifications() {
        if (!this.currentUid()) return;

        const newValue = !this.settings.emailNotifications;
        this.settings.emailNotifications = newValue;

        try {
            await db.collection('finance_data').doc(this.currentUid()).set({
                settings: { emailNotifications: newValue }
            }, { merge: true });
            return newValue;
        } catch (e) {
            console.error('Error saving settings:', e);
            this.settings.emailNotifications = !newValue;
            throw e;
        }
    }

    async setEmailNotifications(enabled) {
        if (!this.currentUid()) return;
        this.settings.emailNotifications = enabled;
        try {
            await db.collection('finance_data').doc(this.currentUid()).set({
                settings: { emailNotifications: enabled }
            }, { merge: true });
        } catch (e) {
            console.error('Error saving settings:', e);
            throw e;
        }
    }

    _serverTimestamp() {
        if (firebase?.firestore?.FieldValue?.serverTimestamp) {
            return firebase.firestore.FieldValue.serverTimestamp();
        }
        return new Date();
    }

    _extractCursor(rawTs) {
        if (!rawTs) return null;
        if (typeof rawTs.seconds === 'number') {
            return {
                seconds: rawTs.seconds,
                nanos: Number(rawTs.nanoseconds || 0)
            };
        }
        if (typeof rawTs.toMillis === 'function') {
            const ms = rawTs.toMillis();
            return {
                seconds: Math.floor(ms / 1000),
                nanos: (ms % 1000) * 1000000
            };
        }
        return null;
    }

    _compareCursors(a, b) {
        if (a.seconds !== b.seconds) return a.seconds - b.seconds;
        return (a.nanos || 0) - (b.nanos || 0);
    }

    _computeInitialCursor(maxDocCursor, nowMs = Date.now(), safetyOverlapSec = 60) {
        const floorSec = Math.max(0, Math.floor(nowMs / 1000) - safetyOverlapSec);
        if (maxDocCursor && maxDocCursor.seconds >= floorSec) {
            return maxDocCursor;
        }
        return { seconds: floorSec, nanos: 0 };
    }

    _toFirestoreTimestamp(cursor) {
        if (firebase?.firestore?.Timestamp) {
            return new firebase.firestore.Timestamp(cursor.seconds, cursor.nanos || 0);
        }
        return new Date(cursor.seconds * 1000);
    }

    _cleanDocTransaction(docId, data) {
        if (!data || data.deleted === true) return null;
        const clean = { id: docId, ...data };
        delete clean.deleted;
        delete clean.updatedAt;
        return clean;
    }

    _syncTxArrayFromMap() {
        this.transactions = Array.from(this._txMap.values());
    }

    _mirrorLocalTxDelta(upserts = [], deleteIds = []) {
        if (upserts.length === 0 && deleteIds.length === 0) return;
        for (const id of deleteIds) {
            this._txMap.delete(id);
        }
        for (const tx of upserts) {
            if (tx && tx.id) {
                const copy = { ...tx };
                delete copy.deleted;
                delete copy.updatedAt;
                this._txMap.set(tx.id, copy);
            }
        }
        this._syncTxArrayFromMap();
        const uid = this.currentUid();
        if (uid) {
            txLocalCache.applyDeltaForUid(uid, upserts, deleteIds, null).catch(() => {});
        }
    }

    _attachFullFallbackTxListener(transactionsRef, syncToken, onUpdateCallback) {
        if (this._txSyncToken !== syncToken) return;
        if (this.unsubscribeListener) {
            this.unsubscribeListener();
            this.unsubscribeListener = null;
        }
        this.unsubscribeListener = transactionsRef.onSnapshot((snapshot) => {
            if (this._txSyncToken !== syncToken) return;
            this._txMap.clear();
            snapshot.docs.forEach((doc) => {
                const clean = this._cleanDocTransaction(doc.id, doc.data());
                if (clean) this._txMap.set(clean.id, clean);
            });
            this._syncTxArrayFromMap();
            if (onUpdateCallback) onUpdateCallback();
        }, (error) => {
            console.error('Erro no Listener de Transações:', error);
        });
    }

    _attachTxDeltaListener(uid, transactionsRef, startCursor, syncToken, onUpdateCallback) {
        if (this._txSyncToken !== syncToken) return;
        if (this.unsubscribeListener) {
            this.unsubscribeListener();
            this.unsubscribeListener = null;
        }
        const startTs = this._toFirestoreTimestamp(startCursor);
        this.unsubscribeListener = transactionsRef
            .where('updatedAt', '>', startTs)
            .onSnapshot({ includeMetadataChanges: true }, (snapshot) => {
                if (this._txSyncToken !== syncToken) return;

                const upserts = [];
                const deleteIds = [];

                snapshot.docChanges().forEach((change) => {
                    const doc = change.doc;
                    if (change.type === 'removed') {
                        deleteIds.push(doc.id);
                        return;
                    }
                    const raw = doc.data();
                    if (raw && raw.deleted === true) {
                        deleteIds.push(doc.id);
                    } else {
                        const clean = this._cleanDocTransaction(doc.id, raw);
                        if (clean) upserts.push(clean);
                    }
                });

                const hasPending = Boolean(snapshot.metadata?.hasPendingWrites);
                let nextCursor = null;
                if (!hasPending) {
                    let maxTs = null;
                    snapshot.docs.forEach((doc) => {
                        const c = this._extractCursor(doc.data()?.updatedAt);
                        if (c && (!maxTs || this._compareCursors(c, maxTs) > 0)) {
                            maxTs = c;
                        }
                    });
                    if (maxTs && (!this._txCursor || this._compareCursors(maxTs, this._txCursor) > 0)) {
                        nextCursor = maxTs;
                        this._txCursor = maxTs;
                    }
                }

                if (upserts.length === 0 && deleteIds.length === 0 && !nextCursor) {
                    return;
                }

                if (upserts.length > 0 || deleteIds.length > 0) {
                    deleteIds.forEach((id) => this._txMap.delete(id));
                    upserts.forEach((tx) => this._txMap.set(tx.id, tx));
                    this._syncTxArrayFromMap();
                    if (onUpdateCallback) onUpdateCallback();
                }

                txLocalCache.applyDeltaForUid(uid, upserts, deleteIds, nextCursor).catch(() => {});
            }, (error) => {
                console.error('Erro no Delta Listener de Transações:', error);
            });
    }

    async _startTransactionsMirrorAndDeltaSync(uid, transactionsRef, syncToken, onUpdateCallback) {
        const cached = await txLocalCache.loadUserState(uid);
        if (this._txSyncToken !== syncToken) return;

        if (!cached) {
            this._attachFullFallbackTxListener(transactionsRef, syncToken, onUpdateCallback);
            return;
        }

        if (cached.cursor && cached.cursor.bootstrapped) {
            this._txMap.clear();
            cached.transactions.forEach((tx) => {
                if (tx && tx.id) this._txMap.set(tx.id, tx);
            });
            this._syncTxArrayFromMap();
            if (onUpdateCallback) onUpdateCallback();

            const startCursor = {
                seconds: Number(cached.cursor.cursorSeconds) || 0,
                nanos: Number(cached.cursor.cursorNanos) || 0
            };
            this._txCursor = startCursor;
            this._attachTxDeltaListener(uid, transactionsRef, startCursor, syncToken, onUpdateCallback);
            return;
        }

        // 1º acesso neste navegador: 1 carga completa única (traz lançamentos antigos sem updatedAt)
        try {
            const snap = await transactionsRef.get();
            if (this._txSyncToken !== syncToken) return;

            this._txMap.clear();
            let maxDocCursor = null;
            snap.docs.forEach((doc) => {
                const raw = doc.data();
                const c = this._extractCursor(raw?.updatedAt);
                if (c && (!maxDocCursor || this._compareCursors(c, maxDocCursor) > 0)) {
                    maxDocCursor = c;
                }
                const clean = this._cleanDocTransaction(doc.id, raw);
                if (clean) this._txMap.set(clean.id, clean);
            });

            this._syncTxArrayFromMap();
            const initialCursor = this._computeInitialCursor(maxDocCursor);
            this._txCursor = initialCursor;
            await txLocalCache.replaceAllForUid(uid, this.transactions, initialCursor);
            if (this._txSyncToken !== syncToken) return;

            if (onUpdateCallback) onUpdateCallback();
            this._attachTxDeltaListener(uid, transactionsRef, initialCursor, syncToken, onUpdateCallback);
        } catch (error) {
            console.warn('Fallback de transações (bootstrap offline/erro):', error);
            this._attachFullFallbackTxListener(transactionsRef, syncToken, onUpdateCallback);
        }
    }

    async initListener(user, onUpdateCallback) {
        if (!user) return;

        await this.migrateLegacyData(user);

        this.stopListener();
        const syncToken = ++this._txSyncToken;

        await this.fetchSettings(user.uid);
        if (this._txSyncToken !== syncToken) return;

        const transactionsRef = db.collection('finance_data').doc(user.uid).collection('transactions');

        this._startTransactionsMirrorAndDeltaSync(user.uid, transactionsRef, syncToken, onUpdateCallback);

        const subsRef = db.collection('finance_data').doc(user.uid).collection('subscriptions');

        this.unsubscribeSubsListener = subsRef.onSnapshot((snapshot) => {
            this.subscriptions = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));

            if (this.onSubsUpdateCallback) this.onSubsUpdateCallback();
            if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
        }, (error) => {
            console.error('Erro no Listener de Assinaturas:', error);
        });

        const userDocRef = db.collection('finance_data').doc(user.uid);
        this.unsubscribeSettingsListener = userDocRef.onSnapshot((doc) => {
            if (doc.exists && doc.data()?.settings) {
                this.settings = {
                    emailNotifications: true,
                    budgetTargetPct: 80,
                    categoryBudgets: {},
                    ...doc.data().settings
                };
                if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
            }
        }, () => {});

        this.unsubscribeAccountsListener = userDocRef.collection('accounts').onSnapshot((snapshot) => {
            this.accounts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            if (onUpdateCallback) onUpdateCallback();
            if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
        }, (error) => console.error('Erro no Listener de Contas:', error));

        this.unsubscribeInvestmentsListener = userDocRef.collection('investments').onSnapshot((snapshot) => {
            this.investments = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
        }, (error) => console.error('Erro no Listener de Investimentos:', error));

        this.unsubscribeGoalsListener = userDocRef.collection('goals').onSnapshot((snapshot) => {
            this.goals = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
        }, (error) => console.error('Erro no Listener de Metas:', error));

        this.unsubscribeSharedSpacesListener = db.collection('shared_spaces')
            .where('memberUids', 'array-contains', user.uid)
            .onSnapshot((snapshot) => {
                const spaces = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
                this.sharedSpaces = spaces;
                const activeIds = new Set(spaces.map(s => s.id));

                for (const [sid, unsub] of this.sharedEntryUnsubscribers.entries()) {
                    if (!activeIds.has(sid)) {
                        unsub();
                        this.sharedEntryUnsubscribers.delete(sid);
                        delete this.sharedEntriesBySpaceId[sid];
                    }
                }
                spaces.forEach(sp => {
                    this._syncSharedMemberProfileIfChanged(sp, user);
                    if (!this.sharedEntryUnsubscribers.has(sp.id)) {
                        const unsub = db.collection('shared_spaces').doc(sp.id).collection('entries')
                            .onSnapshot((entrySnap) => {
                                this.sharedEntriesBySpaceId[sp.id] = entrySnap.docs
                                    .map(d => ({ id: d.id, ...d.data() }))
                                    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
                                if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
                            }, () => {});
                        this.sharedEntryUnsubscribers.set(sp.id, unsub);
                    }
                });
                if (this.onPortfolioUpdateCallback) this.onPortfolioUpdateCallback();
            }, () => {});
    }

    stopListener() {
        this._txSyncToken++;
        this._txCursor = null;
        if (this.unsubscribeListener) {
            this.unsubscribeListener();
            this.unsubscribeListener = null;
        }
        if (this.unsubscribeAccountsListener) {
            this.unsubscribeAccountsListener();
            this.unsubscribeAccountsListener = null;
        }
        if (this.unsubscribeInvestmentsListener) {
            this.unsubscribeInvestmentsListener();
            this.unsubscribeInvestmentsListener = null;
        }
        if (this.unsubscribeGoalsListener) {
            this.unsubscribeGoalsListener();
            this.unsubscribeGoalsListener = null;
        }
        if (this.unsubscribeSettingsListener) {
            this.unsubscribeSettingsListener();
            this.unsubscribeSettingsListener = null;
        }
        if (this.unsubscribeSharedSpacesListener) {
            this.unsubscribeSharedSpacesListener();
            this.unsubscribeSharedSpacesListener = null;
        }
        for (const unsub of this.sharedEntryUnsubscribers.values()) unsub();
        this.sharedEntryUnsubscribers.clear();
        this.stopSubscriptionsListener();
    }

    stopSubscriptionsListener() {
        if (this.unsubscribeSubsListener) {
            this.unsubscribeSubsListener();
            this.unsubscribeSubsListener = null;
        }
    }

    get hasPendingChanges() {
        return this._hasPendingChanges;
    }

    set hasPendingChanges(value) {
        this._hasPendingChanges = value;
    }

    load() {
        this.transactions = [];
    }

    clear() {
        this._txMap.clear();
        this._txCursor = null;
        this.transactions = [];
        this.subscriptions = [];
        this.accounts = [];
        this.investments = [];
        this.goals = [];
        this.sharedSpaces = [];
        this.sharedEntriesBySpaceId = {};
        this.settings = { emailNotifications: true, budgetTargetPct: 80, categoryBudgets: {} };
        this.hasPendingChanges = false;
    }

    async migrateLegacyData(user) {
        if (!user) return;
        const userRef = db.collection('finance_data').doc(user.uid);

        try {
            const doc = await userRef.get();
            if (doc.exists && doc.data().transactions && Array.isArray(doc.data().transactions)) {
                const legacyTransactions = doc.data().transactions;
                const total = legacyTransactions.length;

                if (total === 0) return;

                for (let i = 0; i < total; i += 500) {
                    const chunk = legacyTransactions.slice(i, i + 500);
                    const batch = db.batch();

                    chunk.forEach(t => {
                        if (!t || typeof t !== 'object') return;

                        const data = { ...t };
                        delete data.id;
                        Object.keys(data).forEach(key => {
                            if (data[key] === undefined) delete data[key];
                        });

                        const docId = (typeof t.id === 'string' && t.id) ? t.id : this.generateId();
                        const ref = userRef.collection('transactions').doc(docId);
                        batch.set(ref, {
                            ...data,
                            deleted: false,
                            updatedAt: this._serverTimestamp()
                        });
                    });

                    await batch.commit();
                }

                await userRef.update({
                    transactions: firebase.firestore.FieldValue.delete(),
                    migratedAt: firebase.firestore.FieldValue.serverTimestamp()
                });
            }
        } catch (e) {
            console.error('Erro na migração:', e);
        }
    }



    getAll() {
        return [...this.transactions].sort((a, b) => {
            const dateCompare = String(b.date || '').localeCompare(String(a.date || ''));
            if (dateCompare !== 0) return dateCompare;
            return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        });
    }

    get(id) {
        return this.transactions.find(t => t.id === id);
    }

    _derivePaymentMethod(account, fallback = null) {
        if (!account) return fallback || null;
        if (account.type === 'credit_card') return 'credit_card';
        if (account.type === 'benefit') return 'benefit';
        if (account.type === 'cash') return 'cash';
        return 'debit';
    }

    _stripUndefined(obj) {
        const clean = { ...obj };
        Object.keys(clean).forEach(k => {
            if (clean[k] === undefined) delete clean[k];
        });
        return clean;
    }

    add(transaction, onSyncError = null, onOffline = null) {
        let transactionsToAdd = [];
        const installments = transaction.installments || 1;
        const groupId = installments > 1 ? this.generateId() : null;
        const account = transaction.accountId
            ? (this.accounts || []).find(a => a.id === transaction.accountId) || null
            : null;
        const isCard = account?.type === 'credit_card' || transaction.paymentMethod === 'credit_card';
        const paymentMethod = this._derivePaymentMethod(account, transaction.paymentMethod);
        const firstIsPaid = isCard ? false : (transaction.isPaid === true);
        const createdAt = new Date().toISOString();

        const basePayload = { ...transaction };
        delete basePayload.installments;
        if (account) basePayload.accountId = account.id;
        else if (!basePayload.accountId) delete basePayload.accountId;
        if (paymentMethod) basePayload.paymentMethod = paymentMethod;
        else delete basePayload.paymentMethod;

        const explicitBillingMonth = /^\d{4}-\d{2}$/.test(String(transaction.billingMonth || '').trim())
            ? String(transaction.billingMonth).trim()
            : null;

        if (installments > 1) {
            const baseDate = parseDateOnly(transaction.date) || new Date();
            const installmentValue = Math.round((transaction.amount / installments) * 100) / 100;
            const totalCalculated = installmentValue * installments;
            const diff = Math.round((transaction.amount - totalCalculated) * 100) / 100;
            const firstBillingCycle = isCard
                ? (explicitBillingMonth || computeBillingCycle(transaction.date, account?.closingDay))
                : null;

            for (let i = 0; i < installments; i++) {
                const originalDay = baseDate.getDate();
                const currentMonth = baseDate.getMonth();
                const targetMonth = currentMonth + i;

                const y = baseDate.getFullYear() + Math.floor(targetMonth / 12);
                const m = targetMonth % 12;

                const daysInMonth = new Date(y, m + 1, 0).getDate();

                const targetDay = Math.min(originalDay, daysInMonth);

                const mFormatted = String(m + 1).padStart(2, '0');
                const dFormatted = String(targetDay).padStart(2, '0');
                const dateStr = `${y}-${mFormatted}-${dFormatted}`;

                let amount = installmentValue;
                if (i === 0 && diff !== 0) amount += diff;
                // Evita artefatos de ponto flutuante (ex.: 33.339999999999996).
                amount = Math.round(amount * 100) / 100;

                const item = this._stripUndefined({
                    id: this.generateId(),
                    ...basePayload,
                    amount: amount,
                    description: `${transaction.description} (${i + 1}/${installments})`,
                    date: dateStr,
                    groupId: groupId,
                    installmentCurrent: i + 1,
                    installmentTotal: installments,
                    isPaid: i === 0 ? firstIsPaid : false,
                    createdAt
                });
                if (firstBillingCycle) {
                    item.billingMonth = stepYearMonth(firstBillingCycle, i);
                } else {
                    delete item.billingMonth;
                }
                transactionsToAdd.push(item);
            }
        } else {
            const item = this._stripUndefined({
                id: this.generateId(),
                ...basePayload,
                isPaid: firstIsPaid,
                createdAt
            });
            if (isCard) {
                item.billingMonth = explicitBillingMonth || computeBillingCycle(item.date, account?.closingDay) || undefined;
                if (!item.billingMonth) delete item.billingMonth;
            } else {
                delete item.billingMonth;
            }
            transactionsToAdd.push(item);
        }

        this._mirrorLocalTxDelta(transactionsToAdd, []);

        if (this.currentUid()) {
            const batch = db.batch();
            const userRef = db.collection('finance_data').doc(this.currentUid()).collection('transactions');

            transactionsToAdd.forEach(t => {
                const ref = userRef.doc(t.id);
                batch.set(ref, {
                    ...t,
                    deleted: false,
                    updatedAt: this._serverTimestamp()
                });
            });

            if (navigator.onLine) {
                batch.commit().catch(() => {
                    this.hasPendingChanges = true;
                    if (onSyncError) onSyncError();
                });
            } else {
                batch.commit().catch(() => {
                    this.hasPendingChanges = true;
                });
                if (onOffline) onOffline();
            }
        }

        return transactionsToAdd[0];
    }

    update(id, data, onSyncError = null, onOffline = null) {
        const index = this.transactions.findIndex(t => t.id === id);
        if (index !== -1) {
            const prev = this.transactions[index];
            const patch = { ...data };
            const effectiveAccountId = 'accountId' in patch ? (patch.accountId || null) : (prev.accountId || null);
            const effectiveDate = patch.date || prev.date;
            const account = effectiveAccountId
                ? (this.accounts || []).find(a => a.id === effectiveAccountId) || null
                : null;
            const isCard = account?.type === 'credit_card';

            const explicitBilling = 'billingMonth' in patch
                ? (/^\d{4}-\d{2}$/.test(String(patch.billingMonth || '').trim()) ? String(patch.billingMonth).trim() : null)
                : undefined;

            if ('accountId' in patch || 'date' in patch || 'billingMonth' in patch) {
                if (isCard) {
                    patch.paymentMethod = 'credit_card';
                    patch.billingMonth = (explicitBilling !== undefined && explicitBilling)
                        ? explicitBilling
                        : (computeBillingCycle(effectiveDate, account.closingDay) || null);
                } else if ('accountId' in patch) {
                    patch.paymentMethod = this._derivePaymentMethod(account, null);
                    patch.billingMonth = null;
                } else if (prev.paymentMethod === 'credit_card' || prev.billingMonth) {
                    patch.billingMonth = (explicitBilling !== undefined && explicitBilling)
                        ? explicitBilling
                        : (computeBillingCycle(effectiveDate, account?.closingDay) || null);
                }
            }

            const localMerged = { ...prev, ...patch };
            if (!localMerged.accountId) delete localMerged.accountId;
            if (!localMerged.paymentMethod) delete localMerged.paymentMethod;
            if (!localMerged.billingMonth) delete localMerged.billingMonth;
            this._mirrorLocalTxDelta([localMerged], []);

            if (this.currentUid()) {
                const ref = db.collection('finance_data').doc(this.currentUid())
                    .collection('transactions').doc(id);

                const firestorePatch = {
                    deleted: false,
                    updatedAt: this._serverTimestamp()
                };
                const del = firebase?.firestore?.FieldValue?.delete ? () => firebase.firestore.FieldValue.delete() : () => null;
                Object.entries(patch).forEach(([k, v]) => {
                    if (v === undefined) return;
                    if ((k === 'accountId' || k === 'paymentMethod' || k === 'billingMonth') && !v) {
                        firestorePatch[k] = del();
                    } else {
                        firestorePatch[k] = v;
                    }
                });

                ref.update(firestorePatch).catch((e) => {
                    console.error(e);
                    if (onSyncError) onSyncError();
                });

                if (!navigator.onLine && onOffline) onOffline();
            }
            return localMerged;
        }
        return null;
    }

    async setInvoicePaid(txIds = [], paid = true) {
        const cleanIds = Array.from(new Set((txIds || []).filter(Boolean)));
        if (cleanIds.length === 0) return 0;
        const idSet = new Set(cleanIds);

        const localUpdated = [];
        this.transactions.forEach(t => {
            if (idSet.has(t.id)) {
                const updated = { ...t, isPaid: paid === true };
                localUpdated.push(updated);
            }
        });
        this._mirrorLocalTxDelta(localUpdated, []);

        const uid = this.currentUid();
        if (uid && db) {
            const col = db.collection('finance_data').doc(uid).collection('transactions');
            for (let i = 0; i < cleanIds.length; i += 450) {
                const batch = db.batch();
                cleanIds.slice(i, i + 450).forEach(id => {
                    batch.update(col.doc(id), {
                        isPaid: paid === true,
                        updatedAt: this._serverTimestamp()
                    });
                });
                await batch.commit();
            }
        }
        return cleanIds.length;
    }

    delete(id, onSyncError = null, onOffline = null) {
        return this.deleteSeries(null, 'single', null, id, onSyncError, onOffline);
    }

    deleteSeries(groupId, mode, referenceDate = null, id = null, onSyncError = null, onOffline = null) {
        let transactionsToDelete = [];

        if (mode === 'single') {
            const t = this.get(id);
            if (t) transactionsToDelete.push(t);
        } else if (mode === 'future') {
            transactionsToDelete = this.transactions.filter(t => t.groupId === groupId && t.date >= referenceDate);
        } else if (mode === 'all') {
            transactionsToDelete = this.transactions.filter(t => t.groupId === groupId);
        }

        if (transactionsToDelete.length === 0) return false;

        const idsToDelete = new Set(transactionsToDelete.map(t => t.id));

        let remainingTransactions = [];
        if (groupId && mode !== 'all') {
            remainingTransactions = this.transactions
                .filter(t => t.groupId === groupId && !idsToDelete.has(t.id))
                .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
        }

        const updatesToRemaining = [];
        const localUpdatedRemaining = [];
        if (remainingTransactions.length > 0) {
            const newTotal = remainingTransactions.length;
            remainingTransactions.forEach((t, index) => {
                const newCurrent = index + 1;
                
                const baseDescription = t.description.replace(/\s*\(\d+\/\d+\)$/, '');
                const newDescription = `${baseDescription} (${newCurrent}/${newTotal})`;

                const updatedTx = {
                    ...t,
                    description: newDescription,
                    installmentCurrent: newCurrent,
                    installmentTotal: newTotal
                };
                localUpdatedRemaining.push(updatedTx);

                updatesToRemaining.push({
                    id: t.id,
                    description: newDescription,
                    installmentCurrent: newCurrent,
                    installmentTotal: newTotal
                });
            });
        }

        this._mirrorLocalTxDelta(localUpdatedRemaining, Array.from(idsToDelete));

        if (this.currentUid()) {
            const batch = db.batch();
            const userRef = db.collection('finance_data').doc(this.currentUid()).collection('transactions');
            const tombstone = {
                deleted: true,
                isPaid: true,
                updatedAt: this._serverTimestamp()
            };

            transactionsToDelete.forEach(t => {
                const ref = userRef.doc(t.id);
                batch.set(ref, tombstone, { merge: true });
            });

            updatesToRemaining.forEach(updateData => {
                const ref = userRef.doc(updateData.id);
                batch.update(ref, {
                    description: updateData.description,
                    installmentCurrent: updateData.installmentCurrent,
                    installmentTotal: updateData.installmentTotal,
                    updatedAt: this._serverTimestamp()
                });
            });

            if (navigator.onLine) {
                batch.commit().catch(() => {
                    this.hasPendingChanges = true;
                    if (onSyncError) onSyncError();
                });
            } else {
                batch.commit().catch(() => {
                    this.hasPendingChanges = true;
                });
                if (onOffline) onOffline();
            }
        }
        return true;
    }

    getGroupTransactions(groupId) {
        return this.transactions
            .filter(t => t.groupId === groupId)
            .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    }

    generateId() {
        return Date.now().toString(36) + Math.random().toString(36).substr(2);
    }

    /** UID do usuário logado (ou null quando o SDK não carregou/está deslogado). */
    currentUid() {
        return auth && auth.currentUser ? auth.currentUser.uid : null;
    }

    getBalance() {
        const todayStr = todayString();

        return this.transactions.reduce((acc, t) => {
            if (!t || typeof t.date !== 'string' || t.date > todayStr) return acc;

            const amount = Number(t.amount) || 0;

            if (t.type === 'income') return acc + amount;
            if (t.type !== 'expense') return acc;

            if (!t.isPaid && t.date < todayStr) return acc;

            return acc - amount;
        }, 0);
    }

    _searchTerms(filters = {}) {
        return normalize(filters.search || '').split(/\s+/).filter(Boolean);
    }

    _matchesCommon(t, filters, searchTerms) {
        if (filters.startDate && t.date < filters.startDate) return false;
        if (filters.endDate && t.date > filters.endDate) return false;

        if (filters.accountId) {
            if (filters.accountId === '__none__') {
                if (t.accountId) return false;
            } else if (t.accountId !== filters.accountId) {
                return false;
            }
        }

        if (filters.category) {
            if (filters.category === 'outros') {
                if (t.category !== 'outros' && t.category !== 'outros_receita') return false;
            } else if (t.category !== filters.category) {
                return false;
            }
        }

        if (searchTerms.length > 0) {
            const description = normalize(t.description || '');
            if (!searchTerms.every(term => description.includes(term))) return false;
        }

        return true;
    }

    _effectiveEndDate(filters = {}) {
        if (filters.endDate || filters.status || filters.search) return filters.endDate || '';

        const tomorrowStr = tomorrowString();
        if (!filters.startDate || filters.startDate <= tomorrowStr) return tomorrowStr;

        return '';
    }

    _matchesStatus(t, status, todayStr, account = null, today = new Date()) {
        if (!status) return true;

        if (status === 'paid') return t.isPaid === true;
        if (status === 'overdue') return isTransactionOverdue(t, account, today);
        if (status === 'pending') return !t.isPaid && !isTransactionOverdue(t, account, today);

        return true;
    }

    getFilteredView(filters = {}) {
        const today = new Date();
        const todayStr = todayString();
        const searchTerms = this._searchTerms(filters);
        const effectiveEndDate = this._effectiveEndDate(filters);
        const typeFilter = filters.type || '';
        const statusFilter = filters.status || '';
        const accountsById = new Map((this.accounts || []).map(a => [a.id, a]));

        const all = [];
        const visible = [];
        const expenseByCategory = {};
        const incomeByCategory = {};

        const summary = {
            income: 0,
            expense: 0,
            balance: 0,
            futureExpenses: 0,
            futureIncomes: 0,
            overdueExpenses: 0,
            overdueIncomes: 0
        };

        const countsFutureExpenses = !typeFilter || typeFilter === 'expense';
        const countsFutureIncomes = !typeFilter || typeFilter === 'income';
        const allowsPending = !statusFilter || statusFilter === 'pending';
        const allowsOverdue = !statusFilter || statusFilter === 'overdue';

        this.transactions.forEach(t => {
            if (!t || typeof t.date !== 'string') return;
            if (t.type !== 'income' && t.type !== 'expense') return;

            const account = t.accountId ? accountsById.get(t.accountId) || null : null;
            const tDate = t.date.substring(0, 10);
            const withinEndDate = !effectiveEndDate || tDate <= effectiveEndDate;

            if (!this._matchesCommon(t, filters, searchTerms)) return;
            if (!this._matchesStatus(t, statusFilter, todayStr, account, today)) return;

            const amount = Number(t.amount) || 0;

            if (withinEndDate) {
                all.push(t);

                if (t.type === 'expense') {
                    expenseByCategory[t.category] = (expenseByCategory[t.category] || 0) + amount;
                } else {
                    incomeByCategory[t.category] = (incomeByCategory[t.category] || 0) + amount;
                }
            }

            if (typeFilter && t.type !== typeFilter) return;

            const isCardTx = isCreditCardTransaction(t, account);
            const overdue = isTransactionOverdue(t, account, today);

            if (t.isPaid !== true) {
                if (t.type === 'expense') {
                    if (overdue && countsFutureExpenses && allowsOverdue) {
                        summary.overdueExpenses += amount;
                    } else if (!overdue && !isCardTx && t.date >= todayStr && countsFutureExpenses && allowsPending) {
                        summary.futureExpenses += amount;
                    }
                } else {
                    if (overdue && countsFutureIncomes && allowsOverdue) {
                        summary.overdueIncomes += amount;
                    } else if (!overdue && t.date >= todayStr && countsFutureIncomes && allowsPending) {
                        summary.futureIncomes += amount;
                    }
                }
            }

            if (!withinEndDate) return;

            const isExcluded = t.type === 'expense'
                ? this.excludedCategories.has(t.category)
                : this.excludedIncomeCategories.has(t.category);

            if (isExcluded) return;

            visible.push(t);
            if (t.type === 'income') summary.income += amount;
            else summary.expense += amount;
        });

        const sortByDate = (a, b) => {
            const dateCompare = b.date.localeCompare(a.date);
            if (dateCompare !== 0) return dateCompare;
            return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
        };

        all.sort(sortByDate);
        visible.sort(sortByDate);

        summary.balance = summary.income - summary.expense;

        return { all, visible, summary, expenseByCategory, incomeByCategory };
    }

    togglePaid(id, onSyncError = null, onOffline = null) {
        const index = this.transactions.findIndex(t => t.id === id);
        if (index !== -1) {
            const currentPaid = this.transactions[index].isPaid || false;
            const updatedTx = { ...this.transactions[index], isPaid: !currentPaid };
            this._mirrorLocalTxDelta([updatedTx], []);

            if (this.currentUid()) {
                const ref = db.collection('finance_data').doc(this.currentUid())
                    .collection('transactions').doc(id);

                ref.update({
                    isPaid: !currentPaid,
                    updatedAt: this._serverTimestamp()
                }).catch((e) => {
                    console.error(e);
                    if (onSyncError) onSyncError();
                });

                if (!navigator.onLine && onOffline) onOffline();
            }
            return updatedTx;
        }
        return null;
    }

    getMonthlyIncome(year, month, filters = {}) {
        const today = new Date();
        const todayStr = todayString();
        const accountsById = new Map((this.accounts || []).map(a => [a.id, a]));

        return this.transactions
            .filter(t => {
                const ym = getYearMonth(t.date);
                if (t.type !== 'income' || !ym || ym.year !== year || ym.month !== month) return false;

                const account = t.accountId ? accountsById.get(t.accountId) || null : null;
                if (filters.status === 'overdue') return false;
                if (filters.status && !this._matchesStatus(t, filters.status, todayStr, account, today)) return false;

                if (filters.category && t.category !== filters.category) return false;
                if (filters.search && !this._matchesCommon(t, { search: filters.search }, this._searchTerms(filters))) return false;

                return true;
            })
            .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    }

    getMonthlyExpense(year, month, filters = {}) {
        const today = new Date();
        const todayStr = todayString();
        const accountsById = new Map((this.accounts || []).map(a => [a.id, a]));

        return this.transactions
            .filter(t => {
                const ym = getYearMonth(t.date);
                if (t.type !== 'expense' || !ym || ym.year !== year || ym.month !== month) return false;

                const account = t.accountId ? accountsById.get(t.accountId) || null : null;
                if (filters.status && !this._matchesStatus(t, filters.status, todayStr, account, today)) return false;
                if (filters.category && !this._matchesCommon(t, { category: filters.category }, [])) return false;
                if (filters.search && !this._matchesCommon(t, { search: filters.search }, this._searchTerms(filters))) return false;

                return true;
            })
            .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    }

    getExpensesByCategory(year, month) {
        return this._groupByCategory('expense', year, month);
    }

    getIncomesByCategory(year, month) {
        return this._groupByCategory('income', year, month);
    }

    _groupByCategory(type, year, month) {
        const byCategory = {};

        this.transactions.forEach(t => {
            if (t.type !== type) return;

            const ym = getYearMonth(t.date);
            if (!ym || ym.year !== year || ym.month !== month) return;

            byCategory[t.category] = (byCategory[t.category] || 0) + (Number(t.amount) || 0);
        });

        return byCategory;
    }

    getFilteredTransactions(filters = {}, ignoreExclusions = false) {
        const today = new Date();
        const todayStr = todayString();
        const searchTerms = this._searchTerms(filters);
        const effectiveEndDate = this._effectiveEndDate(filters);
        const accountsById = new Map((this.accounts || []).map(a => [a.id, a]));

        return this.transactions.filter(t => {
            if (!t || typeof t.date !== 'string') return false;

            const tDate = t.date.substring(0, 10);
            const account = t.accountId ? accountsById.get(t.accountId) || null : null;

            if (filters.startDate && tDate < filters.startDate) return false;
            if (effectiveEndDate && tDate > effectiveEndDate) return false;
            if (filters.type && t.type !== filters.type) return false;
            if (!this._matchesStatus(t, filters.status, todayStr, account, today)) return false;
            if (!this._matchesCommon(t, filters, searchTerms)) return false;

            if (!ignoreExclusions) {
                if (t.type === 'expense' && this.excludedCategories.has(t.category)) return false;
                if (t.type === 'income' && this.excludedIncomeCategories.has(t.category)) return false;
            }

            return true;
        }).sort((a, b) => {
            const dateParams = b.date.localeCompare(a.date);
            if (dateParams !== 0) return dateParams;
            return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
    }

    getFilteredTotals(filters = {}) {
        const transactions = this.getFilteredTransactions(filters);

        let income = 0;
        let expense = 0;

        transactions.forEach(t => {
            const amount = Number(t.amount) || 0;
            if (t.type === 'income') income += amount;
            else if (t.type === 'expense') expense += amount;
        });

        return { income, expense, balance: income - expense };
    }

    _sumByCategory(filters, type) {
        const transactions = this.getFilteredTransactions({ ...filters, type }, true);
        const byCategory = {};

        transactions.forEach(t => {
            byCategory[t.category] = (byCategory[t.category] || 0) + (Number(t.amount) || 0);
        });

        return byCategory;
    }

    getFilteredExpensesByCategory(filters = {}) {
        return this._sumByCategory(filters, 'expense');
    }

    getFilteredIncomesByCategory(filters = {}) {
        return this._sumByCategory(filters, 'income');
    }

    getAvailableMonths() {
        const months = new Set();

        this.transactions.forEach(t => {
            const ym = getYearMonth(t.date);
            if (!ym) return;
            months.add(`${ym.year}-${String(ym.month + 1).padStart(2, '0')}`);
        });

        return Array.from(months).sort().reverse();
    }

    getAvailableCategories() {
        const categories = new Set();
        this.transactions.forEach(t => categories.add(t.category));
        return Array.from(categories);
    }

    async export() {
        let subscriptions = [];
        if (this.currentUid()) {
            const subsSnapshot = await db.collection('finance_data')
                .doc(this.currentUid())
                .collection('subscriptions')
                .get();
            subscriptions = subsSnapshot.docs.map(doc => doc.data());
        }

        return {
            version: '1.2',
            exportedAt: new Date().toISOString(),
            transactions: this.transactions,
            subscriptions: subscriptions,
            settings: {
                budgetTargetPct: this.getBudgetTargetPct(),
                emailNotifications: this.settings?.emailNotifications !== false
            }
        };
    }

    _sanitizeImportedSettings(raw) {
        if (!raw || typeof raw !== 'object') return null;

        const settings = {};

        const pct = Number(raw.budgetTargetPct);
        if (Number.isFinite(pct) && pct >= 10 && pct <= 100) {
            settings.budgetTargetPct = Math.round(pct);
        }

        if (typeof raw.emailNotifications === 'boolean') {
            settings.emailNotifications = raw.emailNotifications;
        }

        return Object.keys(settings).length > 0 ? settings : null;
    }

    async _applyImportedSettings(rawSettings) {
        const settings = this._sanitizeImportedSettings(rawSettings);
        if (!settings) return;

        this.settings = { ...this.settings, ...settings };

        if (typeof settings.budgetTargetPct === 'number') {
            try {
                localStorage.setItem('finance_budget_target_pct', String(settings.budgetTargetPct));
            } catch (e) {}
        }

        if (this.currentUid()) {
            try {
                await db.collection('finance_data').doc(this.currentUid()).set({
                    settings
                }, { merge: true });
            } catch (e) {
                console.error('Erro ao restaurar configurações:', e);
            }
        }
    }

    _sanitizeId(value) {
        if (typeof value !== 'string') return this.generateId();

        const id = value.trim();
        if (!id || id === '.' || id === '..' || id.includes('/')) return this.generateId();

        return id;
    }

    _parseAmount(value) {
        if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
        if (typeof value !== 'string') return NaN;

        let text = value.replace(/[^\d,.-]/g, '').trim();
        if (!text) return NaN;

        if (text.includes(',')) {
            text = text.replace(/\./g, '').replace(',', '.');
        }

        const parsed = Number(text);
        return Number.isFinite(parsed) ? parsed : NaN;
    }

    _sanitizeImportedTransaction(raw) {
        if (!raw || typeof raw !== 'object') return null;

        const description = String(raw.description ?? '').trim();
        const amount = this._parseAmount(raw.amount);
        const date = parseDateOnly(raw.date);
        const type = raw.type === 'income' ? 'income' : raw.type === 'expense' ? 'expense' : null;

        if (!description || !Number.isFinite(amount) || amount <= 0 || !date || !type) return null;

        const category = (typeof raw.category === 'string' && raw.category.trim())
            ? raw.category.trim()
            : (type === 'income' ? 'outros_receita' : 'outros');

        const transaction = {
            id: this._sanitizeId(raw.id),
            description,
            amount,
            date: toDateString(date),
            type,
            category,
            isPaid: raw.isPaid === true,
            createdAt: (typeof raw.createdAt === 'string' && raw.createdAt) ? raw.createdAt : new Date().toISOString()
        };

        if (typeof raw.groupId === 'string' && raw.groupId.trim()) transaction.groupId = raw.groupId.trim();
        if (Number.isInteger(raw.installmentCurrent) && raw.installmentCurrent > 0) {
            transaction.installmentCurrent = raw.installmentCurrent;
        }
        if (Number.isInteger(raw.installmentTotal) && raw.installmentTotal > 1) {
            transaction.installmentTotal = raw.installmentTotal;
        }
        if (typeof raw.subscriptionId === 'string' && raw.subscriptionId.trim()) {
            transaction.subscriptionId = raw.subscriptionId.trim();
        }
        if (raw.isRecurring === true) transaction.isRecurring = true;
        if (Number.isInteger(raw.installments) && raw.installments > 1) transaction.installments = raw.installments;
        if (typeof raw.accountId === 'string' && raw.accountId.trim()) transaction.accountId = raw.accountId.trim();
        if (typeof raw.paymentMethod === 'string' && raw.paymentMethod.trim()) transaction.paymentMethod = raw.paymentMethod.trim();
        if (typeof raw.billingMonth === 'string' && /^\d{4}-\d{2}$/.test(raw.billingMonth.trim())) {
            transaction.billingMonth = raw.billingMonth.trim();
        }
        if (typeof raw.source === 'string' && raw.source.trim()) transaction.source = raw.source.trim();
        if (Number.isFinite(Number(raw.latitude)) && Number.isFinite(Number(raw.longitude))) {
            transaction.latitude = Number(raw.latitude);
            transaction.longitude = Number(raw.longitude);
        }
        if (typeof raw.locationLabel === 'string' && raw.locationLabel.trim()) {
            transaction.locationLabel = raw.locationLabel.trim();
        }

        return transaction;
    }

    _sanitizeImportedSubscription(raw) {
        if (!raw || typeof raw !== 'object') return null;

        const name = String(raw.name ?? '').trim();
        const amount = this._parseAmount(raw.amount);
        const day = Number(raw.day);

        if (!name || !Number.isFinite(amount) || amount <= 0) return null;
        if (!Number.isInteger(day) || day < 1 || day > 31) return null;

        const type = raw.type === 'income' ? 'income' : 'expense';

        const sub = {
            id: this._sanitizeId(raw.id),
            name,
            amount,
            day,
            type,
            category: (typeof raw.category === 'string' && raw.category.trim())
                ? raw.category.trim()
                : (type === 'income' ? 'outros_receita' : 'outros'),
            active: raw.active !== false,
            lastGenerated: typeof raw.lastGenerated === 'string' ? raw.lastGenerated : '',
            createdAt: (typeof raw.createdAt === 'string' && raw.createdAt) ? raw.createdAt : new Date().toISOString()
        };
        if (typeof raw.accountId === 'string' && raw.accountId.trim()) {
            sub.accountId = raw.accountId.trim();
        }
        return sub;
    }

    async _writeTransactionChunks(items) {
        const uid = this.currentUid();
        if (!uid || items.length === 0) return items.length;

        const collectionRef = db.collection('finance_data').doc(uid).collection('transactions');
        let written = 0;

        for (let i = 0; i < items.length; i += 500) {
            const chunk = items.slice(i, i + 500);
            const batch = db.batch();
            chunk.forEach(t => batch.set(collectionRef.doc(t.id), {
                ...t,
                deleted: false,
                updatedAt: this._serverTimestamp()
            }));

            try {
                await batch.commit();
            } catch (error) {
                console.error('Falha ao gravar transações importadas:', error);
                throw new Error(
                    `Falha ao gravar as transações (${written} de ${items.length}). ` +
                    'Nada foi apagado — verifique a conexão e tente novamente.'
                );
            }

            written += chunk.length;
        }

        this._mirrorLocalTxDelta(items, []);
        return written;
    }

    async _deleteTransactionsNotIn(keepIds) {
        const uid = this.currentUid();
        if (!uid) return 0;

        let deleted = 0;
        try {
            const collectionRef = db.collection('finance_data').doc(uid).collection('transactions');
            const snapshot = await collectionRef.get();
            const obsolete = snapshot.docs.filter(doc => !keepIds.has(doc.id) && doc.data()?.deleted !== true);
            const tombstone = {
                deleted: true,
                isPaid: true,
                updatedAt: this._serverTimestamp()
            };

            for (let i = 0; i < obsolete.length; i += 500) {
                const batch = db.batch();
                obsolete.slice(i, i + 500).forEach(doc => batch.set(doc.ref, tombstone, { merge: true }));
                await batch.commit();
                deleted += Math.min(500, obsolete.length - i);
            }
            this._mirrorLocalTxDelta([], obsolete.map(d => d.id));
        } catch (error) {
            console.error('Limpeza de transações antigas incompleta:', error);
        }

        return deleted;
    }

    async _writeSubscriptionChunks(items) {
        const uid = this.currentUid();
        if (!uid || items.length === 0) return items.length;

        const subsRef = db.collection('finance_data').doc(uid).collection('subscriptions');
        let written = 0;

        for (let i = 0; i < items.length; i += 500) {
            const chunk = items.slice(i, i + 500);
            const batch = db.batch();
            chunk.forEach(s => batch.set(subsRef.doc(s.id), s));

            try {
                await batch.commit();
            } catch (error) {
                console.error('Falha ao gravar assinaturas importadas:', error);
                throw new Error(
                    `Falha ao gravar as assinaturas (${written} de ${items.length}). ` +
                    'Nada foi apagado — verifique a conexão e tente novamente.'
                );
            }

            written += chunk.length;
        }

        return written;
    }

    async _deleteSubscriptionsNotIn(keepIds) {
        const uid = this.currentUid();
        if (!uid) return 0;

        let deleted = 0;
        try {
            const subsRef = db.collection('finance_data').doc(uid).collection('subscriptions');
            const snapshot = await subsRef.get();
            const obsolete = snapshot.docs.filter(doc => !keepIds.has(doc.id));

            for (let i = 0; i < obsolete.length; i += 500) {
                const batch = db.batch();
                obsolete.slice(i, i + 500).forEach(doc => batch.delete(doc.ref));
                await batch.commit();
                deleted += Math.min(500, obsolete.length - i);
            }
        } catch (error) {
            console.error('Limpeza de assinaturas antigas incompleta:', error);
        }

        return deleted;
    }

    /**
     * Importa um backup de forma segura: valida tudo, grava os registros novos
     * e só então remove o que ficou de fora (modo `replace`). Se a gravação
     * falhar, nenhum dado existente é apagado.
     */
    async import(data, replace = false) {
        if (!data || !Array.isArray(data.transactions)) {
            throw new Error('Formato de dados inválido: lista de transações ausente');
        }

        const seenIds = new Set();
        const sanitized = data.transactions.map(t => this._sanitizeImportedTransaction(t));
        const newImportedData = sanitized.filter(t => {
            if (!t) return false;

            if (seenIds.has(t.id)) t.id = this.generateId();
            seenIds.add(t.id);

            return true;
        });
        const skipped = sanitized.length - newImportedData.length;

        if (newImportedData.length === 0) {
            throw new Error('Nenhuma transação válida encontrada no arquivo');
        }

        let importedCount = 0;
        let deletedTransactions = 0;

        if (replace) {
            importedCount = await this._writeTransactionChunks(newImportedData);
            deletedTransactions = await this._deleteTransactionsNotIn(new Set(newImportedData.map(t => t.id)));
            this.transactions = newImportedData;
        } else {
            const existingIds = new Set(this.transactions.map(t => t.id));
            const distinctNew = newImportedData.filter(t => !existingIds.has(t.id));

            importedCount = await this._writeTransactionChunks(distinctNew);
            this.transactions = [...this.transactions, ...distinctNew];
        }

        let subscriptionsImported = 0;

        if (Array.isArray(data.subscriptions)) {
            const subsToImport = data.subscriptions
                .map(s => this._sanitizeImportedSubscription(s))
                .filter(Boolean);

            if (replace) {
                subscriptionsImported = await this._writeSubscriptionChunks(subsToImport);
                await this._deleteSubscriptionsNotIn(new Set(subsToImport.map(s => s.id)));
                this.subscriptions = subsToImport;
            } else {
                let existingIds = new Set(this.subscriptions.map(s => s.id));
                if (this.currentUid()) {
                    try {
                        const snap = await db.collection('finance_data').doc(this.currentUid())
                            .collection('subscriptions').get();
                        existingIds = new Set(snap.docs.map(doc => doc.id));
                    } catch (error) {
                        console.warn('Não foi possível conferir assinaturas existentes:', error);
                    }
                }

                const distinctSubs = subsToImport.filter(s => !existingIds.has(s.id));
                subscriptionsImported = await this._writeSubscriptionChunks(distinctSubs);
                if (distinctSubs.length > 0) {
                    this.subscriptions = [...this.subscriptions, ...distinctSubs];
                }
            }
        }

        await this._applyImportedSettings(data.settings);

        this.lastImportSkipped = skipped;
        this.lastImportDeleted = deletedTransactions;

        return {
            imported: importedCount,
            skipped,
            subscriptionsImported,
            deletedTransactions,
            total: this.transactions.length
        };
    }

    async addSubscription(data) {
        if (!this.currentUid()) return null;

        const subscription = {
            id: this.generateId(),
            name: data.name,
            amount: data.amount,
            category: data.category,
            day: data.day,
            type: data.type || 'expense',
            active: true,
            lastGenerated: '',
            createdAt: new Date().toISOString()
        };
        if (data.accountId) subscription.accountId = String(data.accountId).trim();

        const subRef = db.collection('finance_data')
            .doc(this.currentUid())
            .collection('subscriptions')
            .doc(subscription.id);

        await subRef.set(subscription);
        return subscription;
    }

    getSubscriptions() {
        return this.subscriptions;
    }

    async cancelSubscription(id) {
        if (!this.currentUid()) return;

        const subRef = db.collection('finance_data')
            .doc(this.currentUid())
            .collection('subscriptions')
            .doc(id);

        await subRef.update({ active: false });
    }

    async activateSubscription(id) {
        if (!this.currentUid()) return;

        const subRef = db.collection('finance_data')
            .doc(this.currentUid())
            .collection('subscriptions')
            .doc(id);

        await subRef.update({ active: true });
    }

    async deleteSubscription(id) {
        if (!this.currentUid()) return;

        const subRef = db.collection('finance_data')
            .doc(this.currentUid())
            .collection('subscriptions')
            .doc(id);

        await subRef.delete();
    }

    async updateSubscription(id, data) {
        if (!this.currentUid()) return;

        const subRef = db.collection('finance_data')
            .doc(this.currentUid())
            .collection('subscriptions')
            .doc(id);

        const payload = {
            name: data.name,
            amount: data.amount,
            day: data.day,
            category: data.category,
            type: data.type || 'expense'
        };
        if ('accountId' in data) {
            payload.accountId = data.accountId
                ? String(data.accountId).trim()
                : (firebase?.firestore?.FieldValue?.delete ? firebase.firestore.FieldValue.delete() : null);
        }

        await subRef.update(payload);
    }

    /** Converte 'YYYY-MM' em { year, month } (month 0-11) ou null. */
    _parseMonthKey(key) {
        if (typeof key !== 'string') return null;
        const match = key.match(/^(\d{4})-(\d{2})$/);
        if (!match) return null;

        const year = Number(match[1]);
        const month = Number(match[2]) - 1;
        if (month < 0 || month > 11) return null;

        return { year, month };
    }

    _monthKey(year, month) {
        return `${year}-${String(month + 1).padStart(2, '0')}`;
    }

    /**
     * Calcula as cobranças que faltam para uma assinatura, do mês seguinte ao
     * último gerado (ou da criação) até o mês de referência. Não grava nada.
     * Meses que já têm lançamento daquela assinatura são ignorados, e o
     * backfill é limitado a `maxMonths` para não criar uma dívida artificial.
     */
    buildMissingSubscriptionCharges(sub, existingTransactions = [], referenceDate = new Date(), maxMonths = 24, accounts = this.accounts) {
        if (!sub || sub.active === false) return { transactions: [], lastGenerated: null };

        const amount = Number(sub.amount);
        if (!Number.isFinite(amount) || amount <= 0) return { transactions: [], lastGenerated: null };

        const refYear = referenceDate.getFullYear();
        const refMonth = referenceDate.getMonth();
        const currentKey = this._monthKey(refYear, refMonth);
        const endIndex = refYear * 12 + refMonth;

        let startIndex;
        const lastGenerated = this._parseMonthKey(sub.lastGenerated);
        if (lastGenerated) {
            startIndex = lastGenerated.year * 12 + lastGenerated.month + 1;
        } else {
            const createdAt = sub.createdAt ? new Date(sub.createdAt) : null;
            if (createdAt && !Number.isNaN(createdAt.getTime())) {
                startIndex = createdAt.getFullYear() * 12 + createdAt.getMonth();
            } else {
                startIndex = endIndex;
            }
        }

        if (startIndex > endIndex) return { transactions: [], lastGenerated: currentKey };

        const firstIndex = Math.max(startIndex, endIndex - (maxMonths - 1));

        const existingMonths = new Set(
            (existingTransactions || [])
                .filter(t => t && t.subscriptionId === sub.id && typeof t.date === 'string')
                .map(t => t.date.slice(0, 7))
        );

        const day = Math.max(1, Math.min(31, parseInt(sub.day, 10) || 1));
        const type = sub.type === 'income' ? 'income' : 'expense';
        const category = sub.category || (type === 'income' ? 'outros_receita' : 'outros');
        const createdAtIso = new Date().toISOString();
        const linkedAccount = sub.accountId
            ? (accounts || []).find(a => a && a.id === sub.accountId) || null
            : null;
        const paymentMethod = this._derivePaymentMethod(linkedAccount, null);

        const transactions = [];
        for (let index = firstIndex; index <= endIndex; index++) {
            const year = Math.floor(index / 12);
            const month = index % 12;
            const key = this._monthKey(year, month);
            if (existingMonths.has(key)) continue;

            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(day, daysInMonth)).padStart(2, '0')}`;

            const tx = {
                id: this.generateId(),
                description: sub.name,
                amount,
                date,
                type,
                category,
                subscriptionId: sub.id,
                isPaid: false,
                isRecurring: true,
                createdAt: createdAtIso
            };
            if (linkedAccount?.id || sub.accountId) tx.accountId = linkedAccount?.id || sub.accountId;
            if (paymentMethod) tx.paymentMethod = paymentMethod;
            if (linkedAccount?.type === 'credit_card' && type === 'expense') {
                const cycle = computeBillingCycle(date, linkedAccount.closingDay);
                if (cycle) tx.billingMonth = cycle;
            }

            transactions.push(tx);
        }

        return { transactions, lastGenerated: currentKey };
    }

    async checkRecurringExpenses(specificSubId = null) {
        const uid = this.currentUid();
        if (!uid) return 0;

        const now = new Date();
        const currentKey = this._monthKey(now.getFullYear(), now.getMonth());

        try {
            const userRef = db.collection('finance_data').doc(uid);

            // Garante que contas/cartões já foram carregados antes de materializar fixas
            let accountsForSubs = this.accounts || [];
            if (accountsForSubs.length === 0) {
                try {
                    const accSnap = await userRef.collection('accounts').get();
                    accountsForSubs = accSnap.docs.map(d => ({ id: d.id, ...d.data() }));
                    if (this.accounts.length === 0 && accountsForSubs.length > 0) {
                        this.accounts = accountsForSubs;
                    }
                } catch (_) {}
            }

            let subscriptionsToCheck = [];
            
            if (specificSubId) {
                const subRef = userRef
                    .collection('subscriptions')
                    .doc(specificSubId);
                const subDoc = await subRef.get();
                if (subDoc.exists) {
                    subscriptionsToCheck = [{ id: subDoc.id, ...subDoc.data() }];
                }
            } else {
                const subsSnapshot = await userRef
                    .collection('subscriptions')
                    .get();
                subscriptionsToCheck = subsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            }

            let generated = 0;

            for (const sub of subscriptionsToCheck) {
                // Assinatura cancelada: só avança o marcador para não cobrar o período inativo
                // caso ela seja reativada depois.
                if (sub.active === false) {
                    if (sub.lastGenerated !== currentKey) {
                        await userRef.collection('subscriptions').doc(sub.id)
                            .update({ lastGenerated: currentKey });
                    }
                    continue;
                }

                const { transactions, lastGenerated } = this.buildMissingSubscriptionCharges(
                    sub,
                    this.transactions,
                    now,
                    24,
                    accountsForSubs
                );
                if (!lastGenerated) continue;

                const pointerNeedsUpdate = sub.lastGenerated !== lastGenerated;
                if (transactions.length === 0 && !pointerNeedsUpdate) continue;

                const batch = db.batch();
                const transactionsRef = userRef.collection('transactions');

                transactions.forEach(t => batch.set(transactionsRef.doc(t.id), {
                    ...t,
                    deleted: false,
                    updatedAt: this._serverTimestamp()
                }));
                batch.update(userRef.collection('subscriptions').doc(sub.id), { lastGenerated });

                await batch.commit();

                if (transactions.length > 0) {
                    this._mirrorLocalTxDelta(transactions, []);
                    generated += transactions.length;
                }
            }

            return generated;
        } catch (error) {
            console.error('Erro ao verificar assinaturas:', error);
            return 0;
        }
    }

    // --- Contas, Investimentos, Metas e Grupos Compartilhados (sincronizados com Android) ---

    async saveAccount(data) {
        const uid = this.currentUid();
        const now = new Date().toISOString();
        const existing = data.id ? (this.accounts || []).find(a => a.id === data.id) : null;
        const item = {
            ...(existing || {}),
            id: data.id || this.generateId(),
            name: String(data.name || '').trim(),
            type: data.type || existing?.type || 'checking',
            initialBalance: Math.round((Number(data.initialBalance) || 0) * 100) / 100,
            includeInTotalBalance: data.includeInTotalBalance !== false,
            creditLimit: data.creditLimit != null ? Math.round(Number(data.creditLimit) * 100) / 100 : null,
            closingDay: data.closingDay || null,
            dueDay: data.dueDay || null,
            colorHex: data.colorHex || existing?.colorHex || 0xFF5C8CE6,
            archived: existing?.archived || false,
            createdAt: data.createdAt || existing?.createdAt || now
        };
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('accounts').doc(item.id).set(item);
        } else {
            this.accounts = [...this.accounts.filter(a => a.id !== item.id), item];
        }
        return item;
    }

    async deleteAccount(id) {
        const uid = this.currentUid();
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('accounts').doc(id).delete();
        } else {
            this.accounts = this.accounts.filter(a => a.id !== id);
        }
    }

    async saveInvestment(data) {
        const uid = this.currentUid();
        const now = new Date().toISOString();
        const existing = data.id ? (this.investments || []).find(i => i.id === data.id) : null;
        const item = {
            ...(existing || {}),
            id: data.id || this.generateId(),
            name: String(data.name || '').trim(),
            category: data.category || existing?.category || 'cdb',
            institution: String(data.institution ?? existing?.institution ?? '').trim(),
            investedAmount: Math.round((Number(data.investedAmount) || 0) * 100) / 100,
            currentAmount: Math.round((Number(data.currentAmount) || 0) * 100) / 100,
            goalAmount: data.goalAmount != null
                ? (Number(data.goalAmount) > 0 ? Math.round(Number(data.goalAmount) * 100) / 100 : null)
                : (existing?.goalAmount ?? null),
            annualYieldPct: data.annualYieldPct != null
                ? (Number(data.annualYieldPct) > 0 ? Number(data.annualYieldPct) : null)
                : (existing?.annualYieldPct ?? null),
            colorHex: data.colorHex || existing?.colorHex || 0xFF2FA877,
            createdAt: data.createdAt || existing?.createdAt || now,
            updatedAt: now
        };
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('investments').doc(item.id).set(item);
        } else {
            this.investments = [...this.investments.filter(i => i.id !== item.id), item];
        }
        return item;
    }

    async deleteInvestment(id) {
        const uid = this.currentUid();
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('investments').doc(id).delete();
        } else {
            this.investments = this.investments.filter(i => i.id !== id);
        }
    }

    async saveGoal(data) {
        const uid = this.currentUid();
        const now = new Date().toISOString();
        const existing = data.id ? (this.goals || []).find(g => g.id === data.id) : null;
        const goal = {
            ...(existing || {}),
            id: data.id || this.generateId(),
            name: String(data.name || '').trim(),
            targetAmount: Math.round((Number(data.targetAmount) || 0) * 100) / 100,
            currentAmount: Math.round((Number(data.currentAmount) || 0) * 100) / 100,
            targetDate: 'targetDate' in data ? (data.targetDate || null) : (existing?.targetDate || null),
            iconKey: data.iconKey || existing?.iconKey || 'savings',
            colorHex: data.colorHex || existing?.colorHex || 0xFF5C8CE6,
            notes: String(data.notes ?? existing?.notes ?? '').trim(),
            createdAt: data.createdAt || existing?.createdAt || now,
            updatedAt: now
        };
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('goals').doc(goal.id).set(goal);
        } else {
            this.goals = [...this.goals.filter(g => g.id !== goal.id), goal];
        }
        return goal;
    }

    async deleteGoal(id) {
        const uid = this.currentUid();
        if (uid && db) {
            await db.collection('finance_data').doc(uid).collection('goals').doc(id).delete();
        } else {
            this.goals = this.goals.filter(g => g.id !== id);
        }
    }

    async adjustGoal(goalId, amount, isDeposit = true, linkedAccountId = null) {
        const uid = this.currentUid();
        const goal = this.goals.find(g => g.id === goalId);
        if (!goal) return;
        const clean = Math.round(Math.max(0, Number(amount) || 0) * 100) / 100;
        if (clean <= 0) return;
        const newCurrent = Math.max(0, Math.round((goal.currentAmount + (isDeposit ? clean : -clean)) * 100) / 100);
        if (uid && db) {
            const batch = db.batch();
            batch.update(db.collection('finance_data').doc(uid).collection('goals').doc(goalId), {
                currentAmount: newCurrent,
                updatedAt: new Date().toISOString()
            });
            if (linkedAccountId) {
                const acc = this.accounts.find(a => a.id === linkedAccountId);
                if (acc) {
                    const accDelta = isDeposit ? -clean : clean;
                    batch.update(db.collection('finance_data').doc(uid).collection('accounts').doc(acc.id), {
                        initialBalance: Math.round(((Number(acc.initialBalance) || 0) + accDelta) * 100) / 100
                    });
                }
            }
            await batch.commit();
        } else {
            goal.currentAmount = newCurrent;
        }
    }

    _syncSharedMemberProfileIfChanged(space, user) {
        if (!db || !space?.id || !user?.uid) return;
        const current = space.members?.[user.uid];
        if (!current) return;
        const latestName = String(user.displayName || '').trim()
            || (user.email ? user.email.split('@')[0] : '')
            || current.displayName
            || 'Membro';
        const latestPhoto = user.photoURL || null;
        const latestEmail = user.email || current.email || '';
        if (current.displayName === latestName && (current.photoUrl || null) === latestPhoto && (current.email || '') === latestEmail) {
            return;
        }
        db.collection('shared_spaces').doc(space.id).update({
            [`members.${user.uid}`]: {
                ...current,
                uid: user.uid,
                displayName: latestName,
                email: latestEmail,
                photoUrl: latestPhoto
            }
        }).catch(() => {});
    }

    _getSavedPixKey() {
        try {
            const v = localStorage.getItem('koban_user_pix_key');
            return v && v.trim() ? v.trim() : null;
        } catch {
            return null;
        }
    }

    _setSavedPixKey(pixKey) {
        try {
            const clean = String(pixKey || '').trim();
            if (clean) localStorage.setItem('koban_user_pix_key', clean);
            else localStorage.removeItem('koban_user_pix_key');
        } catch {}
    }

    async createSharedSpace({
        name,
        type = 'joint_account',
        description = '',
        goalAmount = null,
        colorHex = 0xFF5C8CE6,
        closingDay = null,
        dueDay = null,
        creditLimit = null
    }) {
        const user = auth?.currentUser;
        if (!user || !db) throw new Error('Faça login com o Google para criar um grupo.');
        const now = new Date().toISOString();
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let inviteCode = '';
        for (let i = 0; i < 6; i++) inviteCode += alphabet[Math.floor(Math.random() * alphabet.length)];
        const savedPix = this._getSavedPixKey();

        const ownerObj = {
            uid: user.uid,
            displayName: user.displayName || user.email?.split('@')[0] || 'Você',
            email: user.email || '',
            photoUrl: user.photoURL || null,
            role: 'owner',
            joinedAt: now
        };
        if (savedPix) ownerObj.pixKey = savedPix;

        const space = {
            id: this.generateId(),
            name: String(name || '').trim(),
            type,
            description: String(description || '').trim(),
            colorHex: Number(colorHex) || 0xFF5C8CE6,
            ownerUid: user.uid,
            inviteCode,
            memberUids: [user.uid],
            members: {
                [user.uid]: ownerObj
            },
            goalAmount: goalAmount && Number(goalAmount) > 0 ? Math.round(Number(goalAmount) * 100) / 100 : null,
            createdAt: now,
            updatedAt: now
        };
        if (type === 'shared_card') {
            const cDay = Number(closingDay);
            const dDay = Number(dueDay);
            const limit = Number(creditLimit);
            if (Number.isInteger(cDay) && cDay >= 1 && cDay <= 28) space.closingDay = cDay;
            if (Number.isInteger(dDay) && dDay >= 1 && dDay <= 28) space.dueDay = dDay;
            if (Number.isFinite(limit) && limit > 0) space.creditLimit = Math.round(limit * 100) / 100;
        }
        await db.collection('shared_spaces').doc(space.id).set(space);
        return space;
    }

    async joinSharedSpaceByCode(rawCode) {
        const user = auth?.currentUser;
        if (!user || !db) throw new Error('Faça login com o Google para entrar em um grupo.');
        const cleanCode = String(rawCode || '').trim().toUpperCase().replace(/^FIN[-\s]*/, '').replace(/[^A-Z0-9]/g, '');
        if (cleanCode.length < 4) throw new Error('Informe um código válido (ex: FIN-A1B2C3).');
        const snap = await db.collection('shared_spaces').where('inviteCode', '==', cleanCode).limit(1).get();
        if (snap.empty) throw new Error('Nenhum grupo encontrado com este código.');
        const doc = snap.docs[0];
        const data = { id: doc.id, ...doc.data() };
        if (Array.isArray(data.memberUids) && data.memberUids.includes(user.uid)) {
            return data;
        }
        const now = new Date().toISOString();
        const savedPix = this._getSavedPixKey();
        const memberObj = {
            uid: user.uid,
            displayName: user.displayName || user.email?.split('@')[0] || 'Membro',
            email: user.email || '',
            photoUrl: user.photoURL || null,
            role: 'member',
            joinedAt: now
        };
        if (savedPix) memberObj.pixKey = savedPix;
        await doc.ref.update({
            memberUids: firebase.firestore.FieldValue.arrayUnion(user.uid),
            [`members.${user.uid}`]: memberObj,
            updatedAt: now
        });
        return data;
    }

    async addSharedGuestMember(spaceId, displayName, pixKey = null) {
        const user = auth?.currentUser;
        if (!user || !db || !spaceId) throw new Error('Faça login para adicionar participante.');
        const cleanName = String(displayName || '').trim();
        if (!cleanName) throw new Error('Informe o nome do participante.');
        const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
        let suffix = '';
        for (let i = 0; i < 8; i++) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
        const guestUid = `guest_${suffix}`;
        const now = new Date().toISOString();
        const guestObj = {
            uid: guestUid,
            displayName: cleanName,
            email: '',
            role: 'member',
            joinedAt: now,
            isGuest: true
        };
        const cleanPix = String(pixKey || '').trim();
        if (cleanPix) guestObj.pixKey = cleanPix;
        await db.collection('shared_spaces').doc(spaceId).update({
            memberUids: firebase.firestore.FieldValue.arrayUnion(guestUid),
            [`members.${guestUid}`]: guestObj,
            updatedAt: now
        });
        return guestObj;
    }

    async updateSharedMember(spaceId, memberUid, { displayName = null, pixKey = null } = {}) {
        const user = auth?.currentUser;
        if (!user || !db || !spaceId || !memberUid) return;
        const updates = { updatedAt: new Date().toISOString() };
        const cleanName = displayName != null ? String(displayName).trim() : '';
        if (cleanName) updates[`members.${memberUid}.displayName`] = cleanName;
        if (pixKey !== undefined) {
            const cleanPix = String(pixKey || '').trim();
            updates[`members.${memberUid}.pixKey`] = cleanPix
                ? cleanPix
                : firebase.firestore.FieldValue.delete();
            if (memberUid === user.uid) this._setSavedPixKey(cleanPix);
        }
        await db.collection('shared_spaces').doc(spaceId).update(updates);
    }

    async removeSharedGuestMember(spaceId, guestUid) {
        const user = auth?.currentUser;
        if (!user || !db || !spaceId || !guestUid) return;
        await db.collection('shared_spaces').doc(spaceId).update({
            memberUids: firebase.firestore.FieldValue.arrayRemove(guestUid),
            [`members.${guestUid}`]: firebase.firestore.FieldValue.delete(),
            updatedAt: new Date().toISOString()
        });
    }

    async claimSharedGuestMember(space, guestUid) {
        const user = auth?.currentUser;
        if (!user || !db || !space?.id || !guestUid || guestUid === user.uid) return;
        const spaceRef = db.collection('shared_spaces').doc(space.id);
        const entriesSnap = await spaceRef.collection('entries').get();
        const userName = space.members?.[user.uid]?.displayName || user.displayName || user.email?.split('@')[0] || 'Membro';

        const toRewrite = [];
        entriesSnap.docs.forEach(doc => {
            const e = doc.data() || {};
            const pList = Array.isArray(e.participantUids) ? e.participantUids : [];
            const shares = (e.customShares && typeof e.customShares === 'object') ? e.customShares : null;
            const touches = e.paidByUid === guestUid || e.recipientUid === guestUid || pList.includes(guestUid) || (shares && Object.prototype.hasOwnProperty.call(shares, guestUid));
            if (!touches) return;

            const next = { ...e };
            if (next.paidByUid === guestUid) {
                next.paidByUid = user.uid;
                next.paidByName = userName;
            }
            if (next.recipientUid === guestUid) {
                next.recipientUid = user.uid;
                next.recipientName = userName;
            }
            if (pList.length > 0) {
                next.participantUids = Array.from(new Set(pList.map(u => (u === guestUid ? user.uid : u))));
            }
            if (shares && Object.prototype.hasOwnProperty.call(shares, guestUid)) {
                const nextShares = {};
                Object.entries(shares).forEach(([k, v]) => {
                    const tk = k === guestUid ? user.uid : k;
                    nextShares[tk] = Math.round(((Number(nextShares[tk]) || 0) + (Number(v) || 0)) * 100) / 100;
                });
                next.customShares = nextShares;
            }
            toRewrite.push([doc.ref, next]);
        });

        for (let i = 0; i < toRewrite.length; i += 400) {
            const batch = db.batch();
            toRewrite.slice(i, i + 400).forEach(([ref, payload]) => batch.set(ref, payload));
            await batch.commit();
        }

        const spaceUpdates = {
            memberUids: firebase.firestore.FieldValue.arrayRemove(guestUid),
            [`members.${guestUid}`]: firebase.firestore.FieldValue.delete(),
            updatedAt: new Date().toISOString()
        };
        const guestPix = space.members?.[guestUid]?.pixKey;
        if (!space.members?.[user.uid]?.pixKey && guestPix) {
            spaceUpdates[`members.${user.uid}.pixKey`] = guestPix;
        }
        await spaceRef.update(spaceUpdates);
    }

    async saveSharedEntry(space, {
        id = null,
        kind = 'expense',
        description,
        amount,
        date,
        category = 'outros',
        paidByUid = null,
        paidByName = null,
        recipientUid = null,
        recipientName = null,
        participantUids = null,
        splitMode = 'equal',
        customShares = null,
        billingMonth = null,
        personalAccountId = null,
        linkedPersonal = false
    }) {
        const user = auth?.currentUser;
        if (!user || !db || !space?.id) throw new Error('Faça login para lançar no grupo.');
        const existing = id ? (this.sharedEntriesBySpaceId[space.id] || []).find(e => e.id === id) : null;
        const entryDate = date || todayString();
        const effectivePayerUid = paidByUid || user.uid;
        const effectivePayerName = paidByName
            || space.members?.[effectivePayerUid]?.displayName
            || (effectivePayerUid === user.uid ? (user.displayName || 'Você') : 'Membro');
        const cleanAmount = Math.round((Number(amount) || 0) * 100) / 100;
        const cleanDesc = String(description || '').trim();

        const targetPersonalAcc = (!id && personalAccountId)
            ? (this.accounts || []).find(a => a.id === personalAccountId && !a.archived) || null
            : null;
        const willRecordPersonal = Boolean(targetPersonalAcc) && (() => {
            const isCard = targetPersonalAcc.type === 'credit_card';
            const isReceiving = kind === 'settlement' && recipientUid === user.uid;
            const isPaying = !isReceiving && effectivePayerUid === user.uid;
            return (isReceiving && !isCard) || isPaying;
        })();

        const linkedSet = new Set(Array.isArray(existing?.linkedPersonalByUids) ? existing.linkedPersonalByUids : []);
        if (willRecordPersonal || linkedPersonal) linkedSet.add(user.uid);

        const effectiveSplitMode = (kind === 'expense' && (splitMode === 'exact' || splitMode === 'percent')) ? splitMode : 'equal';
        const cleanCustomShares = {};
        if (effectiveSplitMode !== 'equal' && customShares && typeof customShares === 'object') {
            Object.entries(customShares).forEach(([uid, val]) => {
                const n = Number(val);
                if (uid && Number.isFinite(n) && n > 0) cleanCustomShares[uid] = Math.round(n * 100) / 100;
            });
        }
        const hasCustomShares = Object.keys(cleanCustomShares).length > 0;
        const effectiveParticipants = kind === 'expense'
            ? (hasCustomShares
                ? Object.keys(cleanCustomShares)
                : (Array.isArray(participantUids) && participantUids.length > 0 ? participantUids : (space.memberUids || [effectivePayerUid])))
            : [];

        const entry = {
            id: id || this.generateId(),
            spaceId: space.id,
            description: cleanDesc,
            amount: cleanAmount,
            date: entryDate,
            kind,
            category: category || 'outros',
            paidByUid: effectivePayerUid,
            paidByName: effectivePayerName,
            participantUids: effectiveParticipants,
            createdByUid: existing?.createdByUid || user.uid,
            createdAt: existing?.createdAt || new Date().toISOString()
        };
        if (effectiveSplitMode !== 'equal' && hasCustomShares) {
            entry.splitMode = effectiveSplitMode;
            entry.customShares = cleanCustomShares;
        }
        if (linkedSet.size > 0) {
            entry.linkedPersonalByUids = Array.from(linkedSet);
        }
        if (kind === 'settlement' && recipientUid) {
            entry.recipientUid = recipientUid;
            entry.recipientName = recipientName || space.members?.[recipientUid]?.displayName || 'Membro';
        }
        if (space.type === 'shared_card' && (kind === 'expense' || kind === 'settlement')) {
            const explicit = typeof billingMonth === 'string' && /^\d{4}-\d{2}$/.test(billingMonth.trim())
                ? billingMonth.trim()
                : (existing?.billingMonth || null);
            entry.billingMonth = explicit || computeBillingCycle(entryDate, space.closingDay) || null;
        }
        await db.collection('shared_spaces').doc(space.id).collection('entries').doc(entry.id).set(entry);

        if (targetPersonalAcc && willRecordPersonal) {
            const isCard = targetPersonalAcc.type === 'credit_card';
            const isReceivingSettlement = kind === 'settlement' && recipientUid === user.uid;
            const txType = isReceivingSettlement ? 'income' : 'expense';
            const txCategory = isReceivingSettlement
                ? 'outros_receita'
                : (kind === 'expense' ? (category || 'outros') : 'outros');
            const txDesc = (kind === 'settlement' || kind === 'contribution')
                ? `${cleanDesc} · ${space.name}`
                : cleanDesc;
            this.add({
                description: txDesc,
                amount: cleanAmount,
                date: entryDate,
                type: txType,
                category: txCategory,
                accountId: targetPersonalAcc.id,
                isPaid: !isCard
            });
        }
        return entry;
    }

    async mirrorTransactionToSharedSpace(spaceId, { description, amount, date, type = 'expense', category = 'outros' }) {
        const space = (this.sharedSpaces || []).find(s => s.id === spaceId);
        if (!space) return null;
        const kind = (type === 'income' && space.type !== 'shared_card') ? 'contribution' : 'expense';
        return this.saveSharedEntry(space, { kind, description, amount, date, category, linkedPersonal: true });
    }

    async deleteSharedEntry(spaceId, entryId) {
        if (!db || !spaceId || !entryId) return;
        await db.collection('shared_spaces').doc(spaceId).collection('entries').doc(entryId).delete();
    }

    async leaveSharedSpace(spaceId) {
        const user = auth?.currentUser;
        if (!user || !db || !spaceId) return;
        const ref = db.collection('shared_spaces').doc(spaceId);
        await ref.update({
            memberUids: firebase.firestore.FieldValue.arrayRemove(user.uid),
            [`members.${user.uid}`]: firebase.firestore.FieldValue.delete(),
            updatedAt: new Date().toISOString()
        });
    }

    async deleteSharedSpace(spaceId) {
        const user = auth?.currentUser;
        if (!user || !db || !spaceId) return;
        const ref = db.collection('shared_spaces').doc(spaceId);
        const entriesSnap = await ref.collection('entries').get();
        if (!entriesSnap.empty) {
            for (let i = 0; i < entriesSnap.docs.length; i += 450) {
                const batch = db.batch();
                entriesSnap.docs.slice(i, i + 450).forEach(d => batch.delete(d.ref));
                await batch.commit();
            }
        }
        await ref.delete();
    }
}

