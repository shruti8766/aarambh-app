import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  buildFirestoreErrorInfo,
  OperationType,
} from '../lib/firestoreErrorHandler';
import { CloudNote } from '../types';

export const CLOUD_INVOICES_CACHE_KEY = 'aarambh_infra_cloud_invoices_cache';
export const EXPENSES_STORAGE_KEY = 'aarambh_infra_expenses';
export const WORKERS_STORAGE_KEY = 'aarambh_infra_workers';
export const WORKER_TX_STORAGE_KEY = 'aarambh_infra_worker_transactions';
export const VENDORS_STORAGE_KEY = 'aarambh_infra_vendors';
export const VENDOR_TX_STORAGE_KEY = 'aarambh_infra_vendor_transactions';
export const CLIENTS_STORAGE_KEY = 'aarambh_infra_clients';
export const NOTES_STORAGE_KEY = 'aarambh_infra_notes';
export const NOTES_MIGRATION_FLAG_KEY = 'aarambh_infra_notes_migrated_v1';

// Module-level StrictMode guards so initial getDocs executes strictly ONCE per app load
let initialFetchDone = false;
let inflightFetchPromise: Promise<void> | null = null;
let notesMigrationAttempted = false;

const readLocalArray = (key: string): any[] => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeLocalArray = (key: string, items: any[]): void => {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
};

const normalizeIso = (value: unknown): string => {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 64);
    return value.slice(0, 64);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (value && typeof value === 'object' && 'toDate' in value) {
    const maybeTs = value as { toDate?: () => Date };
    if (typeof maybeTs.toDate === 'function') {
      return maybeTs.toDate().toISOString();
    }
  }
  return new Date().toISOString();
};

const writeNotesLocalMirror = (notes: any[]): void => {
  try {
    const compatible = notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      createdAt: n.createdAt,
      updatedAt: Date.parse(normalizeIso(n.updatedAt)) || Date.now(),
    }));
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(compatible));
  } catch {
    // Ignore storage quota errors
  }
};

export type CollectionKey =
  | 'invoices'
  | 'expenses'
  | 'workers'
  | 'workerTransactions'
  | 'vendors'
  | 'vendorTransactions'
  | 'clients'
  | 'notes';

type StateUpdater<T> = T | ((prev: T) => T);

interface AppDataContextValue {
  // Raw cached arrays (loaded synchronously from localStorage, updated once by getDocs)
  cloudInvoices: any[];
  expensesRaw: any[];
  workersRaw: any[];
  workerTransactionsRaw: any[];
  vendorsRaw: any[];
  vendorTransactionsRaw: any[];
  clientsRaw: any[];
  notesRaw: CloudNote[];

  // Sync status metadata
  isSyncing: boolean;
  hasSyncedOnce: boolean;
  lastSyncedAt: string | null;
  syncErrors: Partial<Record<CollectionKey, string>>;

  // One-time / manual refresh using getDocs() across all collections
  refreshAllData: (force?: boolean) => Promise<void>;

  // Instant optimistic cache updaters (update React state + localStorage immediately)
  setCloudInvoices: (updater: StateUpdater<any[]>) => void;
  setExpensesRaw: (updater: StateUpdater<any[]>) => void;
  setWorkersRaw: (updater: StateUpdater<any[]>) => void;
  setWorkerTransactionsRaw: (updater: StateUpdater<any[]>) => void;
  setVendorsRaw: (updater: StateUpdater<any[]>) => void;
  setVendorTransactionsRaw: (updater: StateUpdater<any[]>) => void;
  setClientsRaw: (updater: StateUpdater<any[]>) => void;
  setNotesRaw: (updater: StateUpdater<CloudNote[]>) => void;
  markCollectionSynced: (key: CollectionKey, synced: boolean, errorMsg?: string) => void;
}

const AppDataContext = createContext<AppDataContextValue | null>(null);

const resolveUpdater = <T,>(prev: T, updater: StateUpdater<T>): T =>
  typeof updater === 'function' ? (updater as (p: T) => T)(prev) : updater;

const serializeDoc = (id: string, data: Record<string, any>) => {
  const out: Record<string, any> = { id, ...data };
  // Convert Firestore Timestamps to plain ISO strings so localStorage cache stays lossless
  if (out.createdAt && typeof out.createdAt === 'object' && 'toDate' in out.createdAt) {
    try {
      out.createdAt = out.createdAt.toDate().toISOString();
    } catch {
      // keep raw
    }
  }
  if (out.updatedAt && typeof out.updatedAt === 'object' && 'toDate' in out.updatedAt) {
    try {
      out.updatedAt = out.updatedAt.toDate().toISOString();
    } catch {
      // keep raw
    }
  }
  return out;
};

const normalizeLocalNote = (raw: any): CloudNote => {
  const updatedAt = normalizeIso(raw?.updatedAt);
  const createdAt = raw?.createdAt ? normalizeIso(raw.createdAt) : updatedAt;
  return {
    id: String(raw?.id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
    title: typeof raw?.title === 'string' ? raw.title.slice(0, 200) : '',
    content: typeof raw?.content === 'string' ? raw.content.slice(0, 20000) : '',
    createdAt,
    updatedAt,
  };
};

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [cloudInvoices, setCloudInvoicesState] = useState<any[]>(() =>
    readLocalArray(CLOUD_INVOICES_CACHE_KEY)
  );
  const [expensesRaw, setExpensesState] = useState<any[]>(() =>
    readLocalArray(EXPENSES_STORAGE_KEY)
  );
  const [workersRaw, setWorkersState] = useState<any[]>(() =>
    readLocalArray(WORKERS_STORAGE_KEY)
  );
  const [workerTransactionsRaw, setWorkerTxState] = useState<any[]>(() =>
    readLocalArray(WORKER_TX_STORAGE_KEY)
  );
  const [vendorsRaw, setVendorsState] = useState<any[]>(() =>
    readLocalArray(VENDORS_STORAGE_KEY)
  );
  const [vendorTransactionsRaw, setVendorTxState] = useState<any[]>(() =>
    readLocalArray(VENDOR_TX_STORAGE_KEY)
  );
  const [clientsRaw, setClientsState] = useState<any[]>(() =>
    readLocalArray(CLIENTS_STORAGE_KEY)
  );
  const [notesRaw, setNotesState] = useState<CloudNote[]>(() =>
    readLocalArray(NOTES_STORAGE_KEY)
      .map(normalizeLocalNote)
      .filter((n) => n.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  );

  const [isSyncing, setIsSyncing] = useState(false);
  const [hasSyncedOnce, setHasSyncedOnce] = useState(initialFetchDone);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncErrors, setSyncErrors] = useState<Partial<Record<CollectionKey, string>>>({});
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const setCloudInvoices = useCallback((updater: StateUpdater<any[]>) => {
    setCloudInvoicesState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(CLOUD_INVOICES_CACHE_KEY, next);
      return next;
    });
  }, []);

  const setExpensesRaw = useCallback((updater: StateUpdater<any[]>) => {
    setExpensesState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(EXPENSES_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setWorkersRaw = useCallback((updater: StateUpdater<any[]>) => {
    setWorkersState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(WORKERS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setWorkerTransactionsRaw = useCallback((updater: StateUpdater<any[]>) => {
    setWorkerTxState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(WORKER_TX_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setVendorsRaw = useCallback((updater: StateUpdater<any[]>) => {
    setVendorsState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(VENDORS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setVendorTransactionsRaw = useCallback((updater: StateUpdater<any[]>) => {
    setVendorTxState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(VENDOR_TX_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setClientsRaw = useCallback((updater: StateUpdater<any[]>) => {
    setClientsState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeLocalArray(CLIENTS_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const setNotesRaw = useCallback((updater: StateUpdater<CloudNote[]>) => {
    setNotesState((prev) => {
      const next = resolveUpdater(prev, updater);
      writeNotesLocalMirror(next);
      return next;
    });
  }, []);

  const markCollectionSynced = useCallback(
    (key: CollectionKey, synced: boolean, errorMsg?: string) => {
      setSyncErrors((prev) => {
        if (synced) {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        }
        return { ...prev, [key]: errorMsg || 'Sync failed' };
      });
    },
    []
  );

  const refreshAllData = useCallback(async (force = false): Promise<void> => {
    if (!force && initialFetchDone) {
      return;
    }
    if (inflightFetchPromise) {
      return inflightFetchPromise;
    }

    const runFetch = async () => {
      if (isMountedRef.current) setIsSyncing(true);

      const nextErrors: Partial<Record<CollectionKey, string>> = {};
      const handleErr = (key: CollectionKey, path: string, err: unknown) => {
        const info = buildFirestoreErrorInfo(err, OperationType.LIST, path);
        console.error('Firestore Error: ', JSON.stringify(info));
        nextErrors[key] = 'Showing locally saved data. Cloud sync unavailable.';
      };

      const [
        invoicesRes,
        expensesRes,
        workersRes,
        workerTxRes,
        vendorsRes,
        vendorTxRes,
        clientsRes,
        notesRes,
      ] = await Promise.allSettled([
        getDocs(query(collection(db, 'invoices'), orderBy('createdAt', 'desc'))),
        getDocs(query(collection(db, 'expenses'), orderBy('date', 'desc'), limit(500))),
        getDocs(query(collection(db, 'workers'), limit(250))),
        getDocs(query(collection(db, 'workerTransactions'), limit(1000))),
        getDocs(query(collection(db, 'vendors'), limit(250))),
        getDocs(query(collection(db, 'vendorTransactions'), limit(1500))),
        getDocs(query(collection(db, 'clients'), limit(500))),
        getDocs(query(collection(db, 'notes'), limit(500))),
      ]);

      if (invoicesRes.status === 'fulfilled') {
        const docs = invoicesRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(CLOUD_INVOICES_CACHE_KEY, docs);
        if (isMountedRef.current) setCloudInvoicesState(docs);
      } else {
        handleErr('invoices', 'invoices', invoicesRes.reason);
      }

      if (expensesRes.status === 'fulfilled') {
        const docs = expensesRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(EXPENSES_STORAGE_KEY, docs);
        if (isMountedRef.current) setExpensesState(docs);
      } else {
        handleErr('expenses', 'expenses', expensesRes.reason);
      }

      if (workersRes.status === 'fulfilled') {
        const docs = workersRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(WORKERS_STORAGE_KEY, docs);
        if (isMountedRef.current) setWorkersState(docs);
      } else {
        handleErr('workers', 'workers', workersRes.reason);
      }

      if (workerTxRes.status === 'fulfilled') {
        const docs = workerTxRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(WORKER_TX_STORAGE_KEY, docs);
        if (isMountedRef.current) setWorkerTxState(docs);
      } else {
        handleErr('workerTransactions', 'workerTransactions', workerTxRes.reason);
      }

      if (vendorsRes.status === 'fulfilled') {
        const docs = vendorsRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(VENDORS_STORAGE_KEY, docs);
        if (isMountedRef.current) setVendorsState(docs);
      } else {
        handleErr('vendors', 'vendors', vendorsRes.reason);
      }

      if (vendorTxRes.status === 'fulfilled') {
        const docs = vendorTxRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(VENDOR_TX_STORAGE_KEY, docs);
        if (isMountedRef.current) setVendorTxState(docs);
      } else {
        handleErr('vendorTransactions', 'vendorTransactions', vendorTxRes.reason);
      }

      if (clientsRes.status === 'fulfilled') {
        const docs = clientsRes.value.docs.map((snap) =>
          serializeDoc(snap.id, snap.data() as Record<string, any>)
        );
        writeLocalArray(CLIENTS_STORAGE_KEY, docs);
        if (isMountedRef.current) setClientsState(docs);
      } else {
        handleErr('clients', 'clients', clientsRes.reason);
      }

      if (notesRes.status === 'fulfilled') {
        let cloudNotes = notesRes.value.docs
          .map((snap) => normalizeLocalNote(serializeDoc(snap.id, snap.data() as Record<string, any>)))
          .filter((n) => n.id)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

        // One-time safe migration from localStorage to Firestore (guarded against StrictMode)
        if (!notesMigrationAttempted) {
          notesMigrationAttempted = true;
          const alreadyMigrated = localStorage.getItem(NOTES_MIGRATION_FLAG_KEY) === 'true';
          if (!alreadyMigrated) {
            const localNotes = readLocalArray(NOTES_STORAGE_KEY)
              .map(normalizeLocalNote)
              .filter((n) => n.id);
            const cloudIds = new Set(cloudNotes.map((n) => n.id));
            const toMigrate = localNotes.filter((n) => !cloudIds.has(n.id));
            if (toMigrate.length > 0) {
              try {
                await Promise.all(
                  toMigrate.map((note) =>
                    setDoc(doc(db, 'notes', note.id), note, { merge: true })
                  )
                );
                cloudNotes = [...toMigrate, ...cloudNotes].sort((a, b) =>
                  b.updatedAt.localeCompare(a.updatedAt)
                );
                localStorage.setItem(NOTES_MIGRATION_FLAG_KEY, 'true');
              } catch (err) {
                handleErr('notes', 'notes', err);
              }
            } else {
              localStorage.setItem(NOTES_MIGRATION_FLAG_KEY, 'true');
            }
          }
        }

        writeNotesLocalMirror(cloudNotes);
        if (isMountedRef.current) setNotesState(cloudNotes);
      } else {
        handleErr('notes', 'notes', notesRes.reason);
      }

      initialFetchDone = true;
      if (isMountedRef.current) {
        setSyncErrors(nextErrors);
        setHasSyncedOnce(true);
        if (Object.keys(nextErrors).length < 8) {
          setLastSyncedAt(new Date().toISOString());
        }
        setIsSyncing(false);
      }
    };

    inflightFetchPromise = runFetch().finally(() => {
      inflightFetchPromise = null;
    });

    return inflightFetchPromise;
  }, []);

  // Exactly ONE initial getDocs() fetch per app load (StrictMode-safe via module-level guards)
  useEffect(() => {
    void refreshAllData(false);
  }, [refreshAllData]);

  return (
    <AppDataContext.Provider
      value={{
        cloudInvoices,
        expensesRaw,
        workersRaw,
        workerTransactionsRaw,
        vendorsRaw,
        vendorTransactionsRaw,
        clientsRaw,
        notesRaw,
        isSyncing,
        hasSyncedOnce,
        lastSyncedAt,
        syncErrors,
        refreshAllData,
        setCloudInvoices,
        setExpensesRaw,
        setWorkersRaw,
        setWorkerTransactionsRaw,
        setVendorsRaw,
        setVendorTransactionsRaw,
        setClientsRaw,
        setNotesRaw,
        markCollectionSynced,
      }}
    >
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData(): AppDataContextValue {
  const ctx = useContext(AppDataContext);
  if (!ctx) {
    throw new Error('useAppData must be used inside <AppDataProvider>');
  }
  return ctx;
}
