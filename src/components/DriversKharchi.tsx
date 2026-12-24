import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Search,
  HardHat,
  Users,
  Wallet,
  Gift,
  IndianRupee,
  Phone,
  Truck,
  Calendar,
  Download,
  Edit2,
  Trash2,
  X,
  AlertCircle,
  BookOpen,
  Banknote,
  Clock,
} from 'lucide-react';
import { format, parseISO, isValid } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import { motion, AnimatePresence } from 'motion/react';
import { doc, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAppData } from '../context/AppDataContext';
import {
  buildFirestoreErrorInfo,
  OperationType,
} from '../lib/firestoreErrorHandler';
import {
  Worker,
  WorkerRole,
  WorkerWageType,
  WorkerStatus,
  WorkerTransaction,
  WorkerTransactionType,
  WorkerPaymentMode,
} from '../types';
import { useBackLayer } from '../lib/backButton';

const WORKERS_COLLECTION = 'workers';
const TX_COLLECTION = 'workerTransactions';
const WORKERS_STORAGE_KEY = 'aarambh_infra_workers';
const TX_STORAGE_KEY = 'aarambh_infra_worker_transactions';

const ROLES: WorkerRole[] = ['Operator', 'Driver', 'Helper', 'Supervisor', 'Other'];
const WAGE_TYPES: WorkerWageType[] = ['Monthly', 'Daily'];
const STATUSES: WorkerStatus[] = ['Active', 'Inactive'];
const TX_TYPES: WorkerTransactionType[] = [
  'Kharchi / Advance',
  'Bhatta',
  'Salary Paid',
  'Bonus',
  'Deduction',
];
const PAYMENT_MODES: WorkerPaymentMode[] = ['Cash', 'UPI', 'Bank Transfer'];
const KHARCHI_PRESETS = [500, 1000, 2000, 5000];

const ROLE_BADGE_STYLES: Record<WorkerRole, string> = {
  Operator: 'bg-amber-50 text-amber-800 border border-amber-200/80',
  Driver: 'bg-blue-50 text-blue-800 border border-blue-200/80',
  Helper: 'bg-emerald-50 text-emerald-800 border border-emerald-200/80',
  Supervisor: 'bg-purple-50 text-purple-800 border border-purple-200/80',
  Other: 'bg-zinc-100 text-zinc-700 border border-zinc-200/80',
};

const TX_BADGE_STYLES: Record<WorkerTransactionType, string> = {
  'Kharchi / Advance': 'bg-amber-50 text-amber-800 border border-amber-200/80',
  Bhatta: 'bg-teal-50 text-teal-800 border border-teal-200/80',
  'Salary Paid': 'bg-blue-50 text-blue-800 border border-blue-200/80',
  Bonus: 'bg-emerald-50 text-emerald-800 border border-emerald-200/80',
  Deduction: 'bg-red-50 text-red-700 border border-red-200/80',
};

const getTodayISO = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;
};

const getCurrentMonthKey = (): string => getTodayISO().slice(0, 7);

const formatCurrency = (val: number): string => {
  const safe = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-₹${formatted}` : `₹${formatted}`;
};

const formatDateLabel = (dateStr: string): string => {
  try {
    const parsed = parseISO(dateStr);
    if (isValid(parsed)) return format(parsed, 'MMM dd, yyyy');
  } catch {
    // Fallback
  }
  return dateStr || '—';
};

const formatMonthLabel = (monthKey: string): string => {
  try {
    const parsed = parseISO(`${monthKey}-01`);
    if (isValid(parsed)) return format(parsed, 'MMMM yyyy');
  } catch {
    // Fallback
  }
  return monthKey;
};

const normalizeCreatedAt = (value: unknown): string => {
  if (typeof value === 'string' && value.trim()) return value.slice(0, 64);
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

const normalizeWorker = (raw: any, fallbackId?: string): Worker => {
  const role: WorkerRole = ROLES.includes(raw?.role) ? raw.role : 'Driver';
  const wageType: WorkerWageType = WAGE_TYPES.includes(raw?.wageType)
    ? raw.wageType
    : 'Monthly';
  const status: WorkerStatus = STATUSES.includes(raw?.status)
    ? raw.status
    : 'Active';
  const baseWageNum = Number(raw?.baseWage);

  return {
    id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
    name: typeof raw?.name === 'string' ? raw.name.slice(0, 120) : '',
    role,
    phone: typeof raw?.phone === 'string' ? raw.phone.slice(0, 25) : '',
    assignedVehicle:
      typeof raw?.assignedVehicle === 'string'
        ? raw.assignedVehicle.slice(0, 50)
        : '',
    wageType,
    baseWage: Number.isFinite(baseWageNum) ? Math.max(0, baseWageNum) : 0,
    status,
    createdAt: normalizeCreatedAt(raw?.createdAt),
    ...(typeof raw?.updatedAt === 'string'
      ? { updatedAt: raw.updatedAt.slice(0, 64) }
      : {}),
  };
};

const normalizeTransaction = (
  raw: any,
  fallbackId?: string
): WorkerTransaction => {
  const dateStr =
    typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      ? raw.date
      : getTodayISO();
  const monthKey =
    typeof raw?.monthKey === 'string' && /^\d{4}-\d{2}$/.test(raw.monthKey)
      ? raw.monthKey
      : dateStr.slice(0, 7);
  const type: WorkerTransactionType = TX_TYPES.includes(raw?.type)
    ? raw.type
    : 'Kharchi / Advance';
  const paymentMode: WorkerPaymentMode = PAYMENT_MODES.includes(
    raw?.paymentMode
  )
    ? raw.paymentMode
    : 'Cash';
  const daysVal =
    raw?.daysWorked !== null &&
    raw?.daysWorked !== undefined &&
    raw?.daysWorked !== ''
      ? Number(raw.daysWorked)
      : null;

  return {
    id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
    workerId: typeof raw?.workerId === 'string' ? raw.workerId.slice(0, 128) : '',
    date: dateStr,
    monthKey,
    type,
    daysWorked:
      daysVal !== null && Number.isFinite(daysVal) && daysVal >= 0
        ? Math.min(31, daysVal)
        : null,
    amount: Number.isFinite(Number(raw?.amount))
      ? Math.max(0, Number(raw.amount))
      : 0,
    paymentMode,
    notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, 500) : '',
    createdAt: normalizeCreatedAt(raw?.createdAt),
    ...(typeof raw?.updatedAt === 'string'
      ? { updatedAt: raw.updatedAt.slice(0, 64) }
      : {}),
  };
};

const loadLocal = <T,>(key: string, normalizer: (item: any) => T): T[] => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => normalizer(item)) : [];
  } catch {
    return [];
  }
};

const saveLocal = <T,>(key: string, items: T[]): void => {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
};

const escapeCsvField = (value: string | number | null | undefined): string => {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

interface WorkerStats {
  daysWorked: number;
  earned: number;
  kharchi: number;
  bhatta: number;
  bonus: number;
  deduction: number;
  salaryPaid: number;
  paidSoFar: number; // kharchi + salaryPaid
  netPayable: number; // earned + bhatta + bonus - kharchi - salaryPaid - deduction
  transactions: WorkerTransaction[];
}

interface WorkerFormState {
  name: string;
  role: WorkerRole;
  phone: string;
  assignedVehicle: string;
  wageType: WorkerWageType;
  baseWage: string;
  status: WorkerStatus;
}

interface TxFormState {
  workerId: string;
  date: string;
  type: WorkerTransactionType;
  daysWorked: string;
  amount: string;
  paymentMode: WorkerPaymentMode;
  notes: string;
}

const createEmptyWorkerForm = (): WorkerFormState => ({
  name: '',
  role: 'Driver',
  phone: '',
  assignedVehicle: '',
  wageType: 'Monthly',
  baseWage: '',
  status: 'Active',
});

const getDefaultDateForMonth = (monthKey: string): string => {
  const today = getTodayISO();
  if (today.startsWith(monthKey)) return today;
  return `${monthKey}-01`;
};

export function DriversKharchi() {
  const {
    workersRaw,
    workerTransactionsRaw,
    setWorkersRaw,
    setWorkerTransactionsRaw,
    syncErrors,
    markCollectionSynced,
  } = useAppData();
  const workers = useMemo(() => {
    const list = workersRaw.map((raw) => normalizeWorker(raw, raw?.id));
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [workersRaw]);
  const transactions = useMemo(() => {
    const list = workerTransactionsRaw.map((raw) =>
      normalizeTransaction(raw, raw?.id)
    );
    list.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.createdAt.localeCompare(a.createdAt);
    });
    return list;
  }, [workerTransactionsRaw]);
  const setWorkers = setWorkersRaw;
  const setTransactions = setWorkerTransactionsRaw;
  const isLoadingWorkers = false;
  const isLoadingTx = false;
  const [localSyncNotice, setLocalSyncNotice] = useState<string | null>(null);
  const syncNotice =
    localSyncNotice ?? syncErrors.workers ?? syncErrors.workerTransactions ?? null;
  const setSyncNotice = (msg: string | null) => {
    setLocalSyncNotice(msg);
    markCollectionSynced('workers', msg === null, msg || undefined);
    markCollectionSynced('workerTransactions', msg === null, msg || undefined);
  };

  // Filters
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthKey);
  const [statusFilter, setStatusFilter] = useState<'All' | WorkerStatus>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Worker Add/Edit Modal
  const [isWorkerModalOpen, setIsWorkerModalOpen] = useState<boolean>(false);
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null);
  const [workerForm, setWorkerForm] = useState<WorkerFormState>(
    createEmptyWorkerForm
  );
  const [workerFormError, setWorkerFormError] = useState<string | null>(null);
  const [isSavingWorker, setIsSavingWorker] = useState<boolean>(false);

  // Transaction Add/Edit Modal
  const [isTxModalOpen, setIsTxModalOpen] = useState<boolean>(false);
  const [editingTx, setEditingTx] = useState<WorkerTransaction | null>(null);
  const [txForm, setTxForm] = useState<TxFormState>({
    workerId: '',
    date: getTodayISO(),
    type: 'Kharchi / Advance',
    daysWorked: '',
    amount: '',
    paymentMode: 'Cash',
    notes: '',
  });
  const [txFormError, setTxFormError] = useState<string | null>(null);
  const [isSavingTx, setIsSavingTx] = useState<boolean>(false);

  // Ledger Drawer
  const [ledgerWorkerId, setLedgerWorkerId] = useState<string | null>(null);

  // Delete confirmation modals
  const [workerToDelete, setWorkerToDelete] = useState<Worker | null>(null);
  const [txToDelete, setTxToDelete] = useState<WorkerTransaction | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);


  // Close overlays with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (workerToDelete && !isDeleting) setWorkerToDelete(null);
      else if (txToDelete && !isDeleting) setTxToDelete(null);
      else if (isTxModalOpen && !isSavingTx) closeTxModal();
      else if (isWorkerModalOpen && !isSavingWorker) closeWorkerModal();
      else if (ledgerWorkerId) setLedgerWorkerId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    workerToDelete,
    txToDelete,
    isDeleting,
    isTxModalOpen,
    isSavingTx,
    isWorkerModalOpen,
    isSavingWorker,
    ledgerWorkerId,
  ]);

  // Close overlays via browser/Android Back button (LIFO order)
  useBackLayer(ledgerWorkerId !== null, () => {
    setLedgerWorkerId(null);
  });
  useBackLayer(isWorkerModalOpen, () => {
    if (!isSavingWorker) closeWorkerModal();
  });
  useBackLayer(isTxModalOpen, () => {
    if (!isSavingTx) closeTxModal();
  });
  useBackLayer(txToDelete !== null, () => {
    if (!isDeleting) setTxToDelete(null);
  });
  useBackLayer(workerToDelete !== null, () => {
    if (!isDeleting) setWorkerToDelete(null);
  });

  // Month selector options (recent 12 months + any months present in transactions)
  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      set.add(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      );
    }
    transactions.forEach((tx) => {
      if (tx.monthKey && /^\d{4}-\d{2}$/.test(tx.monthKey)) {
        set.add(tx.monthKey);
      }
    });
    if (/^\d{4}-\d{2}$/.test(selectedMonth)) {
      set.add(selectedMonth);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions, selectedMonth]);

  // Vehicle suggestions from existing workers
  const vehicleSuggestions = useMemo(() => {
    const set = new Set<string>();
    workers.forEach((w) => {
      if (w.assignedVehicle.trim()) set.add(w.assignedVehicle.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [workers]);

  // Transactions in the currently selected month
  const monthTransactions = useMemo(
    () => transactions.filter((tx) => tx.monthKey === selectedMonth),
    [transactions, selectedMonth]
  );

  // Per-worker stats for the selected month
  const workerStatsMap = useMemo(() => {
    const map = new Map<string, WorkerStats>();
    const txByWorker = new Map<string, WorkerTransaction[]>();

    monthTransactions.forEach((tx) => {
      const arr = txByWorker.get(tx.workerId) || [];
      arr.push(tx);
      txByWorker.set(tx.workerId, arr);
    });

    workers.forEach((w) => {
      const wTxs = txByWorker.get(w.id) || [];
      let daysWorked = 0;
      let kharchi = 0;
      let bhatta = 0;
      let bonus = 0;
      let deduction = 0;
      let salaryPaid = 0;

      wTxs.forEach((tx) => {
        if (tx.daysWorked !== null && Number.isFinite(tx.daysWorked)) {
          daysWorked += tx.daysWorked;
        }
        const amt = Number(tx.amount) || 0;
        switch (tx.type) {
          case 'Kharchi / Advance':
            kharchi += amt;
            break;
          case 'Bhatta':
            bhatta += amt;
            break;
          case 'Bonus':
            bonus += amt;
            break;
          case 'Deduction':
            deduction += amt;
            break;
          case 'Salary Paid':
            salaryPaid += amt;
            break;
        }
      });

      const earned =
        w.wageType === 'Monthly' ? w.baseWage : daysWorked * w.baseWage;
      const paidSoFar = kharchi + salaryPaid;
      const netPayable = earned + bhatta + bonus - paidSoFar - deduction;

      map.set(w.id, {
        daysWorked,
        earned,
        kharchi,
        bhatta,
        bonus,
        deduction,
        salaryPaid,
        paidSoFar,
        netPayable,
        transactions: wTxs,
      });
    });

    return map;
  }, [workers, monthTransactions]);

  // Top KPI summary cards (selected month)
  const summary = useMemo(() => {
    const activeWorkers = workers.filter((w) => w.status === 'Active');
    const activeIds = new Set(activeWorkers.map((w) => w.id));
    const allWorkerIds = new Set(workers.map((w) => w.id));

    let totalKharchi = 0;
    let totalBhattaBonus = 0;
    let kharchiCount = 0;

    monthTransactions.forEach((tx) => {
      // Only count transactions belonging to existing workers
      if (!allWorkerIds.has(tx.workerId)) {
        return;
      }
      const amt = Number(tx.amount) || 0;
      if (tx.type === 'Kharchi / Advance') {
        totalKharchi += amt;
        kharchiCount += 1;
      } else if (tx.type === 'Bhatta' || tx.type === 'Bonus') {
        totalBhattaBonus += amt;
      }
    });

    let netRemainingPayable = 0;
    activeWorkers.forEach((w) => {
      if (!activeIds.has(w.id)) return;
      const st = workerStatsMap.get(w.id);
      if (st) netRemainingPayable += st.netPayable;
    });

    return {
      activeCount: activeWorkers.length,
      totalWorkers: workers.length,
      totalKharchi,
      kharchiCount,
      totalBhattaBonus,
      netRemainingPayable,
    };
  }, [workers, monthTransactions, workerStatsMap]);

  // Filtered workers list
  const filteredWorkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workers.filter((w) => {
      if (statusFilter !== 'All' && w.status !== statusFilter) return false;
      if (q) {
        const hay = [w.name, w.role, w.phone, w.assignedVehicle]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workers, statusFilter, searchQuery]);

  const ledgerWorker = useMemo(
    () => workers.find((w) => w.id === ledgerWorkerId) || null,
    [workers, ledgerWorkerId]
  );

  const ledgerStats = ledgerWorker
    ? workerStatsMap.get(ledgerWorker.id) || null
    : null;

  const selectedTxWorker = useMemo(
    () => workers.find((w) => w.id === txForm.workerId) || null,
    [workers, txForm.workerId]
  );

  // Worker Modal handlers
  const openAddWorkerModal = () => {
    setEditingWorker(null);
    setWorkerForm(createEmptyWorkerForm());
    setWorkerFormError(null);
    setIsWorkerModalOpen(true);
  };

  const openEditWorkerModal = (worker: Worker) => {
    setEditingWorker(worker);
    setWorkerForm({
      name: worker.name,
      role: worker.role,
      phone: worker.phone,
      assignedVehicle: worker.assignedVehicle,
      wageType: worker.wageType,
      baseWage: worker.baseWage ? String(worker.baseWage) : '0',
      status: worker.status,
    });
    setWorkerFormError(null);
    setIsWorkerModalOpen(true);
  };

  const closeWorkerModal = () => {
    setIsWorkerModalOpen(false);
    setEditingWorker(null);
    setWorkerFormError(null);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setWorkerFormError(null);

    const trimmedName = workerForm.name.trim();
    if (!trimmedName) {
      setWorkerFormError('Please enter the worker name.');
      return;
    }

    const baseWageNum = parseFloat(workerForm.baseWage);
    if (!Number.isFinite(baseWageNum) || baseWageNum < 0 || baseWageNum > 10000000) {
      setWorkerFormError('Please enter a valid base wage.');
      return;
    }

    const id = editingWorker ? editingWorker.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: Worker = {
      id,
      name: trimmedName.slice(0, 120),
      role: workerForm.role,
      phone: workerForm.phone.trim().slice(0, 25),
      assignedVehicle: workerForm.assignedVehicle.trim().slice(0, 50),
      wageType: workerForm.wageType,
      baseWage: Math.round(baseWageNum * 100) / 100,
      status: workerForm.status,
      createdAt: editingWorker ? editingWorker.createdAt : nowIso,
      ...(editingWorker ? { updatedAt: nowIso } : {}),
    };

    setIsSavingWorker(true);

    const nextLocal = editingWorker
      ? workers.map((w) => (w.id === id ? payload : w))
      : [...workers, payload];
    nextLocal.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    setWorkers(nextLocal);
    saveLocal(WORKERS_STORAGE_KEY, nextLocal);

    try {
      await setDoc(doc(db, WORKERS_COLLECTION, id), payload, { merge: true });
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        editingWorker ? OperationType.UPDATE : OperationType.CREATE,
        `${WORKERS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Saved locally on this device. Cloud sync failed.');
    } finally {
      setIsSavingWorker(false);
      closeWorkerModal();
    }
  };

  // Transaction Modal handlers
  const openAddTxModal = (
    worker: Worker,
    type: WorkerTransactionType = 'Kharchi / Advance',
    prefillDays?: string
  ) => {
    setEditingTx(null);
    setTxForm({
      workerId: worker.id,
      date: getDefaultDateForMonth(selectedMonth),
      type,
      daysWorked: prefillDays ?? '',
      amount: '',
      paymentMode: 'Cash',
      notes: '',
    });
    setTxFormError(null);
    setIsTxModalOpen(true);
  };

  const openEditTxModal = (tx: WorkerTransaction) => {
    setEditingTx(tx);
    setTxForm({
      workerId: tx.workerId,
      date: tx.date,
      type: tx.type,
      daysWorked: tx.daysWorked !== null ? String(tx.daysWorked) : '',
      amount: tx.amount > 0 ? String(tx.amount) : '0',
      paymentMode: tx.paymentMode,
      notes: tx.notes,
    });
    setTxFormError(null);
    setIsTxModalOpen(true);
  };

  const closeTxModal = () => {
    setIsTxModalOpen(false);
    setEditingTx(null);
    setTxFormError(null);
  };

  const estimatedDailyWage = useMemo(() => {
    if (!selectedTxWorker || selectedTxWorker.wageType !== 'Daily') return null;
    const d = parseFloat(txForm.daysWorked);
    if (!Number.isFinite(d) || d <= 0) return null;
    return Math.round(d * selectedTxWorker.baseWage * 100) / 100;
  }, [selectedTxWorker, txForm.daysWorked]);

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setTxFormError(null);

    if (!txForm.workerId) {
      setTxFormError('Please select a worker.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(txForm.date)) {
      setTxFormError('Please choose a valid date.');
      return;
    }

    let parsedDays: number | null = null;
    if (selectedTxWorker?.wageType === 'Daily' && txForm.daysWorked.trim() !== '') {
      const d = parseFloat(txForm.daysWorked);
      if (!Number.isFinite(d) || d < 0 || d > 31) {
        setTxFormError('Days worked must be between 0 and 31.');
        return;
      }
      parsedDays = Math.round(d * 100) / 100;
    }

    const rawAmt = txForm.amount.trim();
    const parsedAmount = rawAmt === '' ? 0 : parseFloat(rawAmt);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 100000000) {
      setTxFormError('Please enter a valid amount.');
      return;
    }

    if (parsedAmount === 0 && !(parsedDays !== null && parsedDays > 0)) {
      setTxFormError('Enter an amount greater than ₹0 (or log days worked for a daily worker).');
      return;
    }

    const id = editingTx ? editingTx.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: WorkerTransaction = {
      id,
      workerId: txForm.workerId,
      date: txForm.date,
      monthKey: txForm.date.slice(0, 7),
      type: txForm.type,
      daysWorked: parsedDays,
      amount: Math.round(parsedAmount * 100) / 100,
      paymentMode: txForm.paymentMode,
      notes: txForm.notes.trim().slice(0, 500),
      createdAt: editingTx ? editingTx.createdAt : nowIso,
      ...(editingTx ? { updatedAt: nowIso } : {}),
    };

    setIsSavingTx(true);

    const nextLocal = editingTx
      ? transactions.map((t) => (t.id === id ? payload : t))
      : [payload, ...transactions];
    nextLocal.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.createdAt.localeCompare(a.createdAt);
    });
    setTransactions(nextLocal);
    saveLocal(TX_STORAGE_KEY, nextLocal);

    try {
      await setDoc(doc(db, TX_COLLECTION, id), payload, { merge: true });
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        editingTx ? OperationType.UPDATE : OperationType.CREATE,
        `${TX_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Transaction saved locally. Cloud sync failed.');
    } finally {
      setIsSavingTx(false);
      closeTxModal();
    }
  };

  const confirmDeleteWorker = async () => {
    if (!workerToDelete) return;
    setIsDeleting(true);
    const id = workerToDelete.id;
    const relatedTxs = transactions.filter((t) => t.workerId === id);

    const nextWorkers = workers.filter((w) => w.id !== id);
    const nextTxs = transactions.filter((t) => t.workerId !== id);
    setWorkers(nextWorkers);
    setTransactions(nextTxs);
    saveLocal(WORKERS_STORAGE_KEY, nextWorkers);
    saveLocal(TX_STORAGE_KEY, nextTxs);
    if (ledgerWorkerId === id) setLedgerWorkerId(null);

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, WORKERS_COLLECTION, id));
      // Keep Firestore batch under 500 ops safely
      relatedTxs.slice(0, 450).forEach((tx) => {
        batch.delete(doc(db, TX_COLLECTION, tx.id));
      });
      await batch.commit();
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${WORKERS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Removed locally. Could not sync deletion to cloud.');
    } finally {
      setIsDeleting(false);
      setWorkerToDelete(null);
    }
  };

  const confirmDeleteTx = async () => {
    if (!txToDelete) return;
    setIsDeleting(true);
    const id = txToDelete.id;

    const nextTxs = transactions.filter((t) => t.id !== id);
    setTransactions(nextTxs);
    saveLocal(TX_STORAGE_KEY, nextTxs);

    try {
      await deleteDoc(doc(db, TX_COLLECTION, id));
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${TX_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Removed locally. Could not delete transaction from cloud.');
    } finally {
      setIsDeleting(false);
      setTxToDelete(null);
    }
  };

  const handleExportPayrollCSV = () => {
    if (workers.length === 0) return;

    const headers = [
      'Name',
      'Role',
      'Status',
      'Base Wage',
      'Earned',
      'Kharchi/Advances',
      'Bhatta',
      'Bonus',
      'Deduction',
      'Salary Paid',
      'Net Payable',
    ];

    const rows = workers.map((w) => {
      const st = workerStatsMap.get(w.id) || {
        daysWorked: 0,
        earned: w.wageType === 'Monthly' ? w.baseWage : 0,
        kharchi: 0,
        bhatta: 0,
        bonus: 0,
        deduction: 0,
        salaryPaid: 0,
        paidSoFar: 0,
        netPayable: w.wageType === 'Monthly' ? w.baseWage : 0,
        transactions: [],
      };
      const baseLabel =
        w.wageType === 'Monthly'
          ? `${w.baseWage}/mo`
          : `${w.baseWage}/day (${st.daysWorked}d)`;

      return [
        escapeCsvField(w.name),
        escapeCsvField(w.role),
        escapeCsvField(w.status),
        escapeCsvField(baseLabel),
        escapeCsvField(st.earned.toFixed(2)),
        escapeCsvField(st.kharchi.toFixed(2)),
        escapeCsvField(st.bhatta.toFixed(2)),
        escapeCsvField(st.bonus.toFixed(2)),
        escapeCsvField(st.deduction.toFixed(2)),
        escapeCsvField(st.salaryPaid.toFixed(2)),
        escapeCsvField(st.netPayable.toFixed(2)),
      ].join(',');
    });

    const csvContent = `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Aarambh_Payroll_${selectedMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const isLoading = isLoadingWorkers || isLoadingTx;

  return (
    <div className="space-y-3 md:space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-3xl font-black text-gray-900 tracking-tighter">
            Drivers &amp; Kharchi
          </h1>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mt-0.5">
            Wages, Advances &amp; Monthly Settlement
          </p>
        </div>

        <div className="flex items-center gap-2 md:gap-2.5 w-full lg:w-auto">
          {/* Month Selector */}
          <div className="relative flex items-center flex-1 min-w-0 sm:flex-none">
            <Calendar
              size={13}
              className="absolute left-2.5 md:left-3 text-gray-400 pointer-events-none"
            />
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              aria-label="Select settlement month"
              className="w-full sm:w-auto bg-white border border-gray-200 text-gray-800 rounded-xl py-2 md:py-2.5 pl-7 md:pl-9 pr-6 md:pr-8 text-xs font-semibold md:font-bold shadow-sm hover:border-gray-300 focus:outline-none focus:ring-2 focus:ring-black/10 transition-all cursor-pointer truncate"
            >
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>
          </div>

          {/* Export Payroll CSV */}
          <button
            onClick={handleExportPayrollCSV}
            disabled={workers.length === 0}
            className="bg-white text-gray-700 border border-gray-200 hover:bg-gray-50 rounded-xl py-2 md:py-2.5 px-2.5 md:px-4 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-sm transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download size={14} className="md:w-[15px] md:h-[15px]" />
            <span className="hidden sm:inline">Export Payroll CSV</span>
            <span className="sm:hidden">CSV</span>
          </button>

          {/* Add Worker CTA */}
          <button
            onClick={openAddWorkerModal}
            className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2 md:py-2.5 px-3 md:px-5 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-md md:shadow-xl shadow-zinc-200 transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} className="md:w-4 md:h-4" />
            Add Worker
          </button>
        </div>
      </div>

      {/* Sync / Offline Notice */}
      {syncNotice && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-amber-800">
          <AlertCircle size={16} className="shrink-0 text-amber-600" />
          <span>{syncNotice}</span>
        </div>
      )}

      {/* Mobile Compact 3-Column Summary Strip */}
      <div className="grid grid-cols-3 gap-2 md:hidden">
        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Active Workers
          </p>
          <p className="text-sm font-bold text-gray-900 tabular-nums mt-0.5 truncate">
            {summary.activeCount}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Kharchi
          </p>
          <p className="text-sm font-bold text-amber-700 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.totalKharchi)}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Net Payable
          </p>
          <p
            className={`text-sm font-bold tabular-nums mt-0.5 truncate ${
              summary.netRemainingPayable < 0
                ? 'text-amber-700'
                : 'text-gray-900'
            }`}
          >
            {formatCurrency(summary.netRemainingPayable)}
          </p>
        </div>
      </div>

      {/* Live Summary Cards (Desktop) */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-6">
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-zinc-100 text-zinc-800 rounded-lg flex items-center justify-center">
              <Users className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Active Workers
            </p>
            <p className="text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums">
              {summary.activeCount}
            </p>
            <p className="text-[10px] font-medium text-gray-400 mt-0.5 md:mt-1 tabular-nums">
              {summary.totalWorkers} total registered
            </p>
          </div>
        </div>

        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center">
              <Banknote className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Kharchi / Advances
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.totalKharchi)}
            </p>
            <p className="text-[10px] font-semibold text-amber-700 mt-0.5 md:mt-1 tabular-nums truncate">
              {summary.kharchiCount}{' '}
              {summary.kharchiCount === 1 ? 'advance' : 'advances'} in{' '}
              {formatMonthLabel(selectedMonth).split(' ')[0]}
            </p>
          </div>
        </div>

        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center">
              <Gift className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Bhatta &amp; Bonus
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.totalBhattaBonus)}
            </p>
            <p className="text-[10px] font-medium text-gray-400 mt-0.5 md:mt-1 truncate">
              Allowances &amp; incentives
            </p>
          </div>
        </div>

        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
              <IndianRupee className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Net Remaining
            </p>
            <p
              className={`text-sm sm:text-base md:text-2xl font-bold md:font-black mt-0.5 md:mt-1 tabular-nums truncate ${
                summary.netRemainingPayable < 0
                  ? 'text-amber-700'
                  : 'text-gray-900'
              }`}
            >
              {formatCurrency(summary.netRemainingPayable)}
            </p>
            <p className="text-[10px] font-semibold text-blue-700 mt-0.5 md:mt-1 truncate">
              Payable for active staff
            </p>
          </div>
        </div>
      </div>

      {/* Toolbar: Search & Status Filter */}
      <div className="flex items-center justify-between gap-2 md:gap-3">
        <div className="flex bg-white p-0.5 md:p-1 rounded-lg md:rounded-xl border border-gray-200/80 shadow-sm shrink-0">
          {(['All', 'Active', 'Inactive'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-2.5 md:px-3.5 py-1 md:py-1.5 rounded-md md:rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                statusFilter === status
                  ? 'bg-zinc-900 text-white shadow-sm'
                  : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-0 sm:max-w-72">
          <Search
            className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 text-gray-400"
            size={13}
          />
          <input
            type="text"
            placeholder="Search name, role, vehicle..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white border border-gray-200 rounded-lg md:rounded-xl py-1.5 md:py-2 pl-8 md:pl-9 pr-3 md:pr-4 text-xs shadow-sm focus:ring-2 focus:ring-black/10 transition-all outline-none"
          />
        </div>
      </div>

      {/* Workers Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-56 md:h-64 bg-white border border-gray-100 rounded-2xl p-3.5 md:p-5 animate-pulse"
            />
          ))}
        </div>
      ) : filteredWorkers.length === 0 ? (
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm flex flex-col items-center justify-center py-16 px-6 text-center">
          <div className="w-14 h-14 bg-gray-50 border border-gray-100 rounded-2xl flex items-center justify-center mb-4 text-gray-400">
            <HardHat size={26} />
          </div>
          <h3 className="text-sm font-black text-gray-800">
            {workers.length === 0
              ? 'No drivers or workers added yet'
              : 'No workers match your filter'}
          </h3>
          <p className="text-xs text-gray-400 mt-1.5 max-w-sm">
            {workers.length === 0
              ? 'Add operators, drivers, helpers, or supervisors to track monthly wages, kharchi advances, bhatta, and remaining payout.'
              : 'Try adjusting your search or switching the Active / Inactive filter.'}
          </p>
          <button
            onClick={openAddWorkerModal}
            className="mt-5 bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-5 text-xs font-bold inline-flex items-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus size={15} />
            {workers.length === 0 ? 'Add First Worker' : 'Add Worker'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-6">
          {filteredWorkers.map((worker) => {
            const st = workerStatsMap.get(worker.id) || {
              daysWorked: 0,
              earned: worker.wageType === 'Monthly' ? worker.baseWage : 0,
              kharchi: 0,
              bhatta: 0,
              bonus: 0,
              deduction: 0,
              salaryPaid: 0,
              paidSoFar: 0,
              netPayable: worker.wageType === 'Monthly' ? worker.baseWage : 0,
              transactions: [],
            };
            const isInactive = worker.status === 'Inactive';
            const extras = st.bhatta + st.bonus;

            return (
              <div
                key={worker.id}
                className={`bg-white border border-gray-100 rounded-2xl shadow-sm p-3.5 md:p-5 flex flex-col justify-between gap-3 md:gap-4 hover:shadow-md transition-shadow ${
                  isInactive ? 'opacity-70' : ''
                }`}
              >
                {/* Card Header */}
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-black text-gray-900 tracking-tight truncate">
                          {worker.name}
                        </h3>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                            ROLE_BADGE_STYLES[worker.role]
                          }`}
                        >
                          {worker.role}
                        </span>
                        {isInactive && (
                          <span className="text-[10px] font-bold text-gray-400">
                            Inactive
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => openEditWorkerModal(worker)}
                        className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                        title="Edit worker"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={() => setWorkerToDelete(worker)}
                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete worker"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Metadata Row */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-gray-600">
                    <span className="font-bold text-gray-800 tabular-nums">
                      {formatCurrency(worker.baseWage)}
                      <span className="text-gray-400 font-medium">
                        {worker.wageType === 'Monthly' ? '/mo' : '/day'}
                      </span>
                    </span>

                    {worker.assignedVehicle && (
                      <span className="inline-flex items-center gap-1 font-medium text-gray-600">
                        <Truck size={12} className="text-gray-400" />
                        {worker.assignedVehicle}
                      </span>
                    )}

                    {worker.phone && (
                      <a
                        href={`tel:${worker.phone}`}
                        className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline tabular-nums"
                      >
                        <Phone size={12} />
                        {worker.phone}
                      </a>
                    )}
                  </div>
                </div>

                {/* Live Monthly Mini-Breakdown */}
                <div className="bg-gray-50/80 border border-gray-100 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-500 font-medium flex items-center gap-1.5">
                      Earned ({formatMonthLabel(selectedMonth).split(' ')[0]})
                      {worker.wageType === 'Daily' && (
                        <button
                          onClick={() =>
                            openAddTxModal(worker, 'Salary Paid', '1')
                          }
                          className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                          title="Log days worked for this month"
                        >
                          <Clock size={11} />
                          {st.daysWorked}d (+Log)
                        </button>
                      )}
                    </span>
                    <span className="font-bold text-gray-900 tabular-nums">
                      {formatCurrency(st.earned)}
                    </span>
                  </div>

                  {extras > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-500 font-medium">
                        Bhatta &amp; Bonus
                      </span>
                      <span className="font-semibold text-emerald-700 tabular-nums">
                        +{formatCurrency(extras)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-500 font-medium">
                      Kharchi / Paid
                    </span>
                    <span className="font-semibold text-amber-800 tabular-nums">
                      -{formatCurrency(st.paidSoFar)}
                    </span>
                  </div>

                  {st.deduction > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-500 font-medium">
                        Deductions
                      </span>
                      <span className="font-semibold text-red-600 tabular-nums">
                        -{formatCurrency(st.deduction)}
                      </span>
                    </div>
                  )}

                  <div className="pt-2 border-t border-gray-200/80 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-gray-700 uppercase tracking-wider">
                      Remaining Payout
                    </span>
                    <span
                      className={`text-base font-black tabular-nums ${
                        st.netPayable < 0
                          ? 'text-amber-700'
                          : st.netPayable === 0
                          ? 'text-emerald-700'
                          : 'text-gray-900'
                      }`}
                    >
                      {formatCurrency(st.netPayable)}
                    </span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={() => openAddTxModal(worker, 'Kharchi / Advance')}
                    className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer whitespace-nowrap min-h-[40px]"
                  >
                    <Plus size={14} />
                    Give Kharchi
                  </button>
                  <button
                    onClick={() => setLedgerWorkerId(worker.id)}
                    className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
                  >
                    <BookOpen size={14} />
                    View Ledger
                    {st.transactions.length > 0 && (
                      <span className="text-[10px] text-gray-400 tabular-nums">
                        ({st.transactions.length})
                      </span>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Worker Monthly Ledger Slide-Over Drawer */}
      <AnimatePresence>
        {ledgerWorker && ledgerStats && (
          <div className="fixed inset-0 z-[100] flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setLedgerWorkerId(null)}
              className="fixed inset-0 bg-black/45 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              role="dialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-lg bg-white h-full shadow-2xl flex flex-col border-l border-gray-100 pb-[env(safe-area-inset-bottom)]"
            >
              {/* Drawer Header */}
              <div className="px-4 sm:px-6 pt-[max(env(safe-area-inset-top),2.25rem)] sm:pt-5 pb-4 border-b border-gray-100 flex items-start justify-between gap-3 shrink-0 bg-white">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-black text-gray-900 tracking-tight truncate">
                      {ledgerWorker.name}
                    </h2>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        ROLE_BADGE_STYLES[ledgerWorker.role]
                      }`}
                    >
                      {ledgerWorker.role}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-gray-500 mt-1">
                    {formatMonthLabel(selectedMonth)} Ledger ·{' '}
                    {formatCurrency(ledgerWorker.baseWage)}
                    {ledgerWorker.wageType === 'Monthly' ? '/mo' : '/day'}
                    {ledgerWorker.assignedVehicle
                      ? ` · ${ledgerWorker.assignedVehicle}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLedgerWorkerId(null)}
                  aria-label="Close ledger"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer shrink-0"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Settlement Breakdown Strip */}
              <div className="px-6 py-4 bg-gray-50/80 border-b border-gray-100 space-y-3 shrink-0">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Earned
                    </p>
                    <p className="text-sm font-black text-gray-900 mt-0.5 tabular-nums">
                      {formatCurrency(ledgerStats.earned)}
                    </p>
                    {ledgerWorker.wageType === 'Daily' && (
                      <p className="text-[10px] text-gray-400 tabular-nums">
                        {ledgerStats.daysWorked} days
                      </p>
                    )}
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Paid / Adv.
                    </p>
                    <p className="text-sm font-black text-amber-800 mt-0.5 tabular-nums">
                      {formatCurrency(ledgerStats.paidSoFar)}
                    </p>
                    <p className="text-[10px] text-gray-400 tabular-nums">
                      +{formatCurrency(ledgerStats.bhatta + ledgerStats.bonus)}{' '}
                      extra
                    </p>
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Remaining
                    </p>
                    <p
                      className={`text-sm font-black mt-0.5 tabular-nums ${
                        ledgerStats.netPayable < 0
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {formatCurrency(ledgerStats.netPayable)}
                    </p>
                    {ledgerStats.deduction > 0 && (
                      <p className="text-[10px] text-red-600 tabular-nums">
                        -{formatCurrency(ledgerStats.deduction)} ded.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      openAddTxModal(ledgerWorker, 'Kharchi / Advance')
                    }
                    className="flex-1 bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus size={14} />
                    Give Kharchi
                  </button>
                  <button
                    onClick={() => openAddTxModal(ledgerWorker, 'Salary Paid')}
                    className="flex-1 bg-white border border-gray-200 text-gray-800 hover:bg-gray-50 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Wallet size={14} />
                    Add Entry
                  </button>
                </div>
              </div>

              {/* Transactions List */}
              <div className="flex-1 overflow-y-auto p-6">
                {ledgerStats.transactions.length === 0 ? (
                  <div className="py-14 text-center">
                    <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-xl flex items-center justify-center mx-auto mb-3 text-gray-400">
                      <BookOpen size={20} />
                    </div>
                    <p className="text-sm font-bold text-gray-700">
                      No transactions in {formatMonthLabel(selectedMonth)}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      Record kharchi, bhatta, salary payments, or bonus entries
                      above.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {ledgerStats.transactions.map((tx) => {
                      const isAddition =
                        tx.type === 'Bhatta' || tx.type === 'Bonus';
                      return (
                        <div
                          key={tx.id}
                          className="bg-white border border-gray-100 rounded-xl p-4 hover:border-gray-200 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    TX_BADGE_STYLES[tx.type]
                                  }`}
                                >
                                  {tx.type}
                                </span>
                                <span className="text-[11px] font-medium text-gray-400 tabular-nums">
                                  {formatDateLabel(tx.date)}
                                </span>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-600">
                                <span className="font-medium">
                                  {tx.paymentMode}
                                </span>
                                {tx.daysWorked !== null && (
                                  <>
                                    <span className="text-gray-300">·</span>
                                    <span className="font-semibold text-blue-700 tabular-nums">
                                      {tx.daysWorked}{' '}
                                      {tx.daysWorked === 1 ? 'day' : 'days'}{' '}
                                      worked
                                    </span>
                                  </>
                                )}
                              </div>
                              {tx.notes && (
                                <p className="text-xs text-gray-500 mt-1">
                                  {tx.notes}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                              <span
                                className={`text-sm font-black tabular-nums ${
                                  isAddition
                                    ? 'text-emerald-700'
                                    : tx.type === 'Deduction'
                                    ? 'text-red-600'
                                    : 'text-gray-900'
                                }`}
                              >
                                {isAddition ? '+' : '-'}
                                {formatCurrency(tx.amount)}
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                  onClick={() => openEditTxModal(tx)}
                                  className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                  title="Edit transaction"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  onClick={() => setTxToDelete(tx)}
                                  className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                  title="Delete transaction"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Add / Edit Worker Modal */}
      <AnimatePresence>
        {isWorkerModalOpen && (
          <div className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !isSavingWorker && closeWorkerModal()}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              role="dialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-lg max-h-[85dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-xl border border-gray-100"
            >
              <div className="shrink-0 flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 bg-white">
                <div className="min-w-0 pr-2">
                  <h3 className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate">
                    {editingWorker ? 'Edit Worker' : 'Add Worker'}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {editingWorker
                      ? 'Changes update this worker profile everywhere.'
                      : 'Add a driver, operator, helper, or supervisor.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeWorkerModal}
                  disabled={isSavingWorker}
                  aria-label="Close dialog"
                  className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <form
                onSubmit={handleSaveWorker}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4 overscroll-contain">
                {workerFormError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-4 py-2.5 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{workerFormError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    placeholder="e.g. Ramesh Patil"
                    value={workerForm.name}
                    onChange={(e) =>
                      setWorkerForm((prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Role *
                    </label>
                    <select
                      value={workerForm.role}
                      onChange={(e) =>
                        setWorkerForm((prev) => ({
                          ...prev,
                          role: e.target.value as WorkerRole,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      maxLength={25}
                      placeholder="e.g. 9876543210"
                      value={workerForm.phone}
                      onChange={(e) =>
                        setWorkerForm((prev) => ({
                          ...prev,
                          phone: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Assigned Vehicle
                  </label>
                  <input
                    type="text"
                    list="worker-vehicle-suggestions"
                    maxLength={50}
                    placeholder="e.g. MH-12-XX-1234"
                    value={workerForm.assignedVehicle}
                    onChange={(e) =>
                      setWorkerForm((prev) => ({
                        ...prev,
                        assignedVehicle: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                  <datalist id="worker-vehicle-suggestions">
                    {vehicleSuggestions.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Wage Type *
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {WAGE_TYPES.map((wt) => {
                        const active = workerForm.wageType === wt;
                        return (
                          <button
                            key={wt}
                            type="button"
                            onClick={() =>
                              setWorkerForm((prev) => ({
                                ...prev,
                                wageType: wt,
                              }))
                            }
                            className={`py-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                              active
                                ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                            }`}
                          >
                            {wt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      {workerForm.wageType === 'Monthly'
                        ? 'Monthly Salary (₹) *'
                        : 'Per-Day Rate (₹) *'}
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      max="10000000"
                      step="0.01"
                      placeholder={
                        workerForm.wageType === 'Monthly' ? '18000' : '600'
                      }
                      value={workerForm.baseWage}
                      onChange={(e) =>
                        setWorkerForm((prev) => ({
                          ...prev,
                          baseWage: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-sm font-black text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Status
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {STATUSES.map((st) => {
                      const active = workerForm.status === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            setWorkerForm((prev) => ({ ...prev, status: st }))
                          }
                          className={`py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            active
                              ? st === 'Active'
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                : 'bg-zinc-700 text-white border-zinc-700 shadow-sm'
                              : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>

                </div>

                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-100 bg-white">
                  <button
                    type="button"
                    onClick={closeWorkerModal}
                    disabled={isSavingWorker}
                    className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingWorker}
                    className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-6 text-xs font-black shadow-lg shadow-zinc-200 transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-2"
                  >
                    {isSavingWorker && (
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                    {editingWorker ? 'Save Changes' : 'Add Worker'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Add / Edit Transaction Modal */}
      <AnimatePresence>
        {isTxModalOpen && (
          <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !isSavingTx && closeTxModal()}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              role="dialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-lg max-h-[85dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-xl border border-gray-100"
            >
              <div className="shrink-0 flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 bg-white">
                <div className="min-w-0 pr-2">
                  <h3 className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate">
                    {editingTx ? 'Edit Entry' : txForm.type}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {selectedTxWorker
                      ? `${selectedTxWorker.name} · ${selectedTxWorker.role}`
                      : 'Select a worker to log payment'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeTxModal}
                  disabled={isSavingTx}
                  aria-label="Close dialog"
                  className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <form
                onSubmit={handleSaveTx}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4 overscroll-contain">
                {txFormError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-4 py-2.5 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{txFormError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Worker *
                    </label>
                    <select
                      value={txForm.workerId}
                      onChange={(e) =>
                        setTxForm((prev) => ({
                          ...prev,
                          workerId: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.role})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={txForm.date}
                      onChange={(e) =>
                        setTxForm((prev) => ({ ...prev, date: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                </div>

                {/* Transaction Type */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Transaction Type *
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {TX_TYPES.map((type) => {
                      const active = txForm.type === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() =>
                            setTxForm((prev) => ({ ...prev, type }))
                          }
                          className={`px-3 py-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                            active
                              ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                              : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          {type}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Daily Worker Days Worked Helper */}
                {selectedTxWorker?.wageType === 'Daily' && (
                  <div className="bg-blue-50/70 border border-blue-200/70 rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] font-bold text-blue-900 uppercase tracking-wider">
                        Days Worked (Optional)
                      </label>
                      {estimatedDailyWage !== null && (
                        <button
                          type="button"
                          onClick={() =>
                            setTxForm((prev) => ({
                              ...prev,
                              amount: String(estimatedDailyWage),
                            }))
                          }
                          className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer tabular-nums"
                        >
                          Use {formatCurrency(estimatedDailyWage)}
                        </button>
                      )}
                    </div>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="31"
                      placeholder={`Rate: ₹${selectedTxWorker.baseWage}/day`}
                      value={txForm.daysWorked}
                      onChange={(e) =>
                        setTxForm((prev) => ({
                          ...prev,
                          daysWorked: e.target.value,
                        }))
                      }
                      className="w-full bg-white border border-blue-200 rounded-xl py-2 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-400/40 tabular-nums"
                    />
                    <p className="text-[10px] text-blue-800/80">
                      Adds to this worker&apos;s earned days in{' '}
                      {formatMonthLabel(txForm.date.slice(0, 7))}.
                    </p>
                  </div>
                )}

                {/* Amount + Quick Presets */}
                <div className="space-y-2">
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                    Amount (₹) *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100000000"
                      placeholder="0.00"
                      value={txForm.amount}
                      onChange={(e) =>
                        setTxForm((prev) => ({
                          ...prev,
                          amount: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-sm font-black text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                    <select
                      value={txForm.paymentMode}
                      onChange={(e) =>
                        setTxForm((prev) => ({
                          ...prev,
                          paymentMode: e.target.value as WorkerPaymentMode,
                        }))
                      }
                      aria-label="Payment mode"
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {PAYMENT_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Quick-tap Kharchi amount presets */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {KHARCHI_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setTxForm((prev) => ({
                            ...prev,
                            amount: String(preset),
                          }))
                        }
                        className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 text-xs font-bold tabular-nums transition-colors cursor-pointer active:scale-95"
                      >
                        ₹{preset.toLocaleString('en-IN')}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Notes */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    placeholder="Reason, site name, or reference..."
                    value={txForm.notes}
                    onChange={(e) =>
                      setTxForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all resize-none"
                  />
                </div>

                </div>

                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-100 bg-white">
                  <button
                    type="button"
                    onClick={closeTxModal}
                    disabled={isSavingTx}
                    className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingTx}
                    className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-6 text-xs font-black shadow-lg shadow-zinc-200 transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-2"
                  >
                    {isSavingTx && (
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                    {editingTx ? 'Save Changes' : 'Save Entry'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Worker Confirmation Modal */}
      {workerToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">
                Delete Worker
              </h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Remove{' '}
                <span className="font-bold text-gray-800">
                  {workerToDelete.name}
                </span>{' '}
                and their transaction history? This action cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                onClick={() => setWorkerToDelete(null)}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteWorker}
                disabled={isDeleting}
                className="bg-red-600 text-white font-black py-3 rounded-xl hover:bg-red-700 transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95 shadow-lg shadow-red-200 cursor-pointer"
              >
                {isDeleting ? (
                  <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                ) : (
                  'Delete'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Transaction Confirmation Modal */}
      {txToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">
                Delete Entry
              </h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Delete this{' '}
                <span className="font-bold text-gray-800">
                  {txToDelete.type}
                </span>{' '}
                entry of{' '}
                <span className="font-bold text-gray-800 tabular-nums">
                  {formatCurrency(txToDelete.amount)}
                </span>
                ? This cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                onClick={() => setTxToDelete(null)}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteTx}
                disabled={isDeleting}
                className="bg-red-600 text-white font-black py-3 rounded-xl hover:bg-red-700 transition-all flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95 shadow-lg shadow-red-200 cursor-pointer"
              >
                {isDeleting ? (
                  <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                ) : (
                  'Delete'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
