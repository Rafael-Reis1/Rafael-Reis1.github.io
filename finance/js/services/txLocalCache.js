/**
 * Espelho local permanente de lançamentos no IndexedDB (por `uid`) para o Koban Web.
 * Permite sincronização incremental por delta (`updatedAt > cursor`) sem reler toda a
 * coleção `transactions` no Firestore ao reabrir abas ou após >30 min fora.
 */
const DB_NAME = 'koban_tx_cache_v1';
const DB_VERSION = 1;
const STORE_TXS = 'transactions';
const STORE_CURSORS = 'cursors';

let openPromise = null;

function openDb() {
    if (typeof indexedDB === 'undefined') {
        return Promise.resolve(null);
    }
    if (openPromise) return openPromise;

    openPromise = new Promise((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(STORE_TXS)) {
                    const store = db.createObjectStore(STORE_TXS, { keyPath: 'cacheKey' });
                    store.createIndex('by_uid', 'uid', { unique: false });
                }
                if (!db.objectStoreNames.contains(STORE_CURSORS)) {
                    db.createObjectStore(STORE_CURSORS, { keyPath: 'uid' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => {
                openPromise = null;
                resolve(null);
            };
            req.onblocked = () => resolve(null);
        } catch (_) {
            openPromise = null;
            resolve(null);
        }
    });
    return openPromise;
}

function sanitizeForIdb(tx) {
    if (!tx || typeof tx !== 'object') return null;
    const copy = {};
    for (const [k, v] of Object.entries(tx)) {
        if (k === 'updatedAt' || k === 'deleted') continue;
        if (v === undefined || typeof v === 'function') continue;
        copy[k] = v;
    }
    return copy;
}

function deleteByUidFromStore(txStore, uid) {
    return new Promise((resolve, reject) => {
        const idx = txStore.index('by_uid');
        const cursorReq = idx.openKeyCursor(IDBKeyRange.only(uid));
        cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
                txStore.delete(cursor.primaryKey);
                cursor.continue();
            } else {
                resolve();
            }
        };
        cursorReq.onerror = () => reject(cursorReq.error);
    });
}

export const txLocalCache = {
    async loadUserState(uid) {
        if (!uid) return null;
        const db = await openDb();
        if (!db) return null;

        return new Promise((resolve) => {
            try {
                const idbTx = db.transaction([STORE_TXS, STORE_CURSORS], 'readonly');
                const txStore = idbTx.objectStore(STORE_TXS);
                const cursorStore = idbTx.objectStore(STORE_CURSORS);

                const allReq = txStore.index('by_uid').getAll(IDBKeyRange.only(uid));
                const cursorReq = cursorStore.get(uid);

                let rows = [];
                let cursor = null;

                allReq.onsuccess = () => {
                    rows = (allReq.result || [])
                        .map((entry) => entry && entry.data)
                        .filter(Boolean);
                };
                cursorReq.onsuccess = () => {
                    cursor = cursorReq.result || null;
                };
                idbTx.oncomplete = () => resolve({ transactions: rows, cursor });
                idbTx.onerror = () => resolve(null);
                idbTx.onabort = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
    },

    async replaceAllForUid(uid, transactions, cursor) {
        if (!uid) return false;
        const db = await openDb();
        if (!db) return false;

        return new Promise((resolve) => {
            try {
                const idbTx = db.transaction([STORE_TXS, STORE_CURSORS], 'readwrite');
                const txStore = idbTx.objectStore(STORE_TXS);
                const cursorStore = idbTx.objectStore(STORE_CURSORS);

                deleteByUidFromStore(txStore, uid).then(() => {
                    for (const item of (transactions || [])) {
                        const clean = sanitizeForIdb(item);
                        if (!clean || !clean.id) continue;
                        txStore.put({
                            cacheKey: `${uid}:${clean.id}`,
                            uid,
                            data: clean
                        });
                    }
                    if (cursor) {
                        cursorStore.put({
                            uid,
                            cursorSeconds: Number(cursor.seconds) || 0,
                            cursorNanos: Number(cursor.nanos) || 0,
                            bootstrapped: true
                        });
                    }
                }).catch(() => {});

                idbTx.oncomplete = () => resolve(true);
                idbTx.onerror = () => resolve(false);
                idbTx.onabort = () => resolve(false);
            } catch (_) {
                resolve(false);
            }
        });
    },

    async applyDeltaForUid(uid, upserts = [], deleteIds = [], newCursor = null) {
        if (!uid) return false;
        if (upserts.length === 0 && deleteIds.length === 0 && !newCursor) return true;
        const db = await openDb();
        if (!db) return false;

        return new Promise((resolve) => {
            try {
                const idbTx = db.transaction([STORE_TXS, STORE_CURSORS], 'readwrite');
                const txStore = idbTx.objectStore(STORE_TXS);
                const cursorStore = idbTx.objectStore(STORE_CURSORS);

                for (const id of deleteIds) {
                    if (id) txStore.delete(`${uid}:${id}`);
                }
                for (const item of upserts) {
                    const clean = sanitizeForIdb(item);
                    if (!clean || !clean.id) continue;
                    txStore.put({
                        cacheKey: `${uid}:${clean.id}`,
                        uid,
                        data: clean
                    });
                }
                if (newCursor) {
                    cursorStore.put({
                        uid,
                        cursorSeconds: Number(newCursor.seconds) || 0,
                        cursorNanos: Number(newCursor.nanos) || 0,
                        bootstrapped: true
                    });
                }

                idbTx.oncomplete = () => resolve(true);
                idbTx.onerror = () => resolve(false);
                idbTx.onabort = () => resolve(false);
            } catch (_) {
                resolve(false);
            }
        });
    },

    async clearUser(uid) {
        if (!uid) return false;
        const db = await openDb();
        if (!db) return false;

        return new Promise((resolve) => {
            try {
                const idbTx = db.transaction([STORE_TXS, STORE_CURSORS], 'readwrite');
                const txStore = idbTx.objectStore(STORE_TXS);
                const cursorStore = idbTx.objectStore(STORE_CURSORS);
                deleteByUidFromStore(txStore, uid).catch(() => {});
                cursorStore.delete(uid);

                idbTx.oncomplete = () => resolve(true);
                idbTx.onerror = () => resolve(false);
                idbTx.onabort = () => resolve(false);
            } catch (_) {
                resolve(false);
            }
        });
    }
};
