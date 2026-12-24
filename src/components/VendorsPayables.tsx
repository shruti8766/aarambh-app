import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Search,
  Building2,
  Phone,
  Truck,
  Download,
  Edit2,
  Trash2,
  X,
  AlertCircle,
  BookOpen,
  ReceiptText,
  CheckCircle2,
  IndianRupee,
  MessageCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Wallet,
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
  Vendor,
  VendorCategory,
  VendorTransaction,
  VendorTransactionType,
  VendorPaymentMode,
} from '../types';
import { useBackLayer } from '../lib/backButton';

const VENDORS_COLLECTION = 'vendors';
const TX_COLLECTION = 'vendorTransactions';
const VENDORS_STORAGE_KEY = 'aarambh_infra_vendors';
const TX_STORAGE_KEY = 'aarambh_infra_vendor_transactions';

const CATEGORIES: VendorCategory[] = [
  'Petrol Pump',
  'Hired Machinery',
  'Spare Parts & Repair',
  'Material Supplier',
  'Other',
];

const PAYMENT_MODES: VendorPaymentMode[] = [
  'Cash',
  'UPI',
  'Bank Transfer',
  'Cheque',
  'Credit',
];

const CATEGORY_BADGE_STYLES: Record<VendorCategory, string> = {
  'Petrol Pump': 'bg-amber-50 text-amber-800 border border-amber-200/80',
  'Hired Machinery': 'bg-blue-50 text-blue-800 border border-blue-200/80',
  'Spare Parts & Repair': 'bg-purple-50 text-purple-800 border border-purple-200/80',
  'Material Supplier': 'bg-emerald-50 text-emerald-800 border border-emerald-200/80',
  Other: 'bg-zinc-100 text-zinc-700 border border-zinc-200/80',
};

const getTodayISO = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;
};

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
    // Fallback to raw string
  }
  return dateStr || '—';
};

const getTelHref = (phone: string): string | null => {
  const cleaned = phone.replace(/[^\d+]/g, '');
  return cleaned.length >= 6 ? `tel:${cleaned}` : null;
};

const getWhatsAppHref = (phone: string): string | null => {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const normalized =
    digits.length === 10
      ? `91${digits}`
      : digits.startsWith('0') && digits.length === 11
      ? `91${digits.slice(1)}`
      : digits;
  return `https://wa.me/${normalized}`;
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

const normalizeVendor = (raw: any, fallbackId?: string): Vendor => {
  const category: VendorCategory = CATEGORIES.includes(raw?.category)
    ? raw.category
    : 'Other';
  return {
    id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
    name: typeof raw?.name === 'string' ? raw.name.slice(0, 150) : '',
    category,
    phone: typeof raw?.phone === 'string' ? raw.phone.slice(0, 25) : '',
    vehicleOrMachine:
      typeof raw?.vehicleOrMachine === 'string'
        ? raw.vehicleOrMachine.slice(0, 80)
        : '',
    notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, 500) : '',
    createdAt: normalizeCreatedAt(raw?.createdAt),
    ...(typeof raw?.updatedAt === 'string'
      ? { updatedAt: raw.updatedAt.slice(0, 64) }
      : {}),
  };
};

const normalizeTransaction = (
  raw: any,
  fallbackId?: string
): VendorTransaction => {
  const dateStr =
    typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      ? raw.date
      : getTodayISO();
  const type: VendorTransactionType =
    raw?.type === 'Payment Made' ? 'Payment Made' : 'Bill / Credit';
  const paymentMode: VendorPaymentMode = PAYMENT_MODES.includes(
    raw?.paymentMode
  )
    ? raw.paymentMode
    : type === 'Bill / Credit'
    ? 'Credit'
    : 'UPI';
  const amtNum = Number(raw?.amount);

  return {
    id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
    vendorId: typeof raw?.vendorId === 'string' ? raw.vendorId.slice(0, 128) : '',
    date: dateStr,
    type,
    amount: Number.isFinite(amtNum) ? Math.max(0, amtNum) : 0,
    paymentMode,
    referenceNo:
      typeof raw?.referenceNo === 'string' ? raw.referenceNo.slice(0, 80) : '',
    description:
      typeof raw?.description === 'string' ? raw.description.slice(0, 300) : '',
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

const sanitizeFileName = (name: string): string =>
  name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50) || 'Vendor';

const triggerCsvDownload = (filename: string, csvContent: string): void => {
  const blob = new Blob([`\uFEFF${csvContent}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

interface LedgerRow extends VendorTransaction {
  runningBalance: number;
}

interface VendorStats {
  totalBilled: number;
  totalPaid: number;
  pendingBalance: number;
  billCount: number;
  paymentCount: number;
  ledger: LedgerRow[];
}

interface VendorFormState {
  name: string;
  category: VendorCategory;
  phone: string;
  vehicleOrMachine: string;
  notes: string;
}

interface TxFormState {
  vendorId: string;
  date: string;
  type: VendorTransactionType;
  amount: string;
  paymentMode: VendorPaymentMode;
  referenceNo: string;
  description: string;
}

const createEmptyVendorForm = (): VendorFormState => ({
  name: '',
  category: 'Petrol Pump',
  phone: '',
  vehicleOrMachine: '',
  notes: '',
});

export function VendorsPayables() {
  const {
    vendorsRaw,
    vendorTransactionsRaw,
    setVendorsRaw,
    setVendorTransactionsRaw,
    syncErrors,
    markCollectionSynced,
  } = useAppData();
  const vendors = useMemo(() => {
    const list = vendorsRaw.map((raw) => normalizeVendor(raw, raw?.id));
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [vendorsRaw]);
  const transactions = useMemo(() => {
    const list = vendorTransactionsRaw.map((raw) =>
      normalizeTransaction(raw, raw?.id)
    );
    list.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAt.localeCompare(b.createdAt);
    });
    return list;
  }, [vendorTransactionsRaw]);
  const setVendors = setVendorsRaw;
  const setTransactions = setVendorTransactionsRaw;
  const isLoadingVendors = false;
  const isLoadingTx = false;
  const [localSyncNotice, setLocalSyncNotice] = useState<string | null>(null);
  const syncNotice =
    localSyncNotice ?? syncErrors.vendors ?? syncErrors.vendorTransactions ?? null;
  const setSyncNotice = (msg: string | null) => {
    setLocalSyncNotice(msg);
    markCollectionSynced('vendors', msg === null, msg || undefined);
    markCollectionSynced('vendorTransactions', msg === null, msg || undefined);
  };

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | VendorCategory>(
    'All'
  );
  const [pendingOnly, setPendingOnly] = useState<boolean>(false);

  // Vendor Add/Edit Modal
  const [isVendorModalOpen, setIsVendorModalOpen] = useState<boolean>(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [vendorForm, setVendorForm] = useState<VendorFormState>(
    createEmptyVendorForm
  );
  const [vendorFormError, setVendorFormError] = useState<string | null>(null);
  const [isSavingVendor, setIsSavingVendor] = useState<boolean>(false);

  // Transaction Add/Edit Modal
  const [isTxModalOpen, setIsTxModalOpen] = useState<boolean>(false);
  const [editingTx, setEditingTx] = useState<VendorTransaction | null>(null);
  const [txForm, setTxForm] = useState<TxFormState>({
    vendorId: '',
    date: getTodayISO(),
    type: 'Bill / Credit',
    amount: '',
    paymentMode: 'Credit',
    referenceNo: '',
    description: '',
  });
  const [txFormError, setTxFormError] = useState<string | null>(null);
  const [isSavingTx, setIsSavingTx] = useState<boolean>(false);

  // Khata Slide-Over Drawer
  const [khataVendorId, setKhataVendorId] = useState<string | null>(null);

  // Delete confirmations
  const [vendorToDelete, setVendorToDelete] = useState<Vendor | null>(null);
  const [txToDelete, setTxToDelete] = useState<VendorTransaction | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);


  // Escape key closes topmost overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (vendorToDelete && !isDeleting) setVendorToDelete(null);
      else if (txToDelete && !isDeleting) setTxToDelete(null);
      else if (isTxModalOpen && !isSavingTx) closeTxModal();
      else if (isVendorModalOpen && !isSavingVendor) closeVendorModal();
      else if (khataVendorId) setKhataVendorId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    vendorToDelete,
    txToDelete,
    isDeleting,
    isTxModalOpen,
    isSavingTx,
    isVendorModalOpen,
    isSavingVendor,
    khataVendorId,
  ]);

  // Close overlays via browser/Android Back button (LIFO order)
  useBackLayer(khataVendorId !== null, () => {
    setKhataVendorId(null);
  });
  useBackLayer(isVendorModalOpen, () => {
    if (!isSavingVendor) closeVendorModal();
  });
  useBackLayer(isTxModalOpen, () => {
    if (!isSavingTx) closeTxModal();
  });
  useBackLayer(txToDelete !== null, () => {
    if (!isDeleting) setTxToDelete(null);
  });
  useBackLayer(vendorToDelete !== null, () => {
    if (!isDeleting) setVendorToDelete(null);
  });

  // Per-vendor financial stats + chronological running balance ledger
  const vendorStatsMap = useMemo(() => {
    const map = new Map<string, VendorStats>();
    const txByVendor = new Map<string, VendorTransaction[]>();

    transactions.forEach((tx) => {
      const arr = txByVendor.get(tx.vendorId) || [];
      arr.push(tx);
      txByVendor.set(tx.vendorId, arr);
    });

    vendors.forEach((v) => {
      const list = (txByVendor.get(v.id) || []).slice().sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return a.createdAt.localeCompare(b.createdAt);
      });

      let totalBilled = 0;
      let totalPaid = 0;
      let billCount = 0;
      let paymentCount = 0;
      let runningBalance = 0;

      const ledger: LedgerRow[] = list.map((tx) => {
        const amt = Number(tx.amount) || 0;
        if (tx.type === 'Bill / Credit') {
          totalBilled += amt;
          billCount += 1;
          runningBalance = Math.round((runningBalance + amt) * 100) / 100;
        } else {
          totalPaid += amt;
          paymentCount += 1;
          runningBalance = Math.round((runningBalance - amt) * 100) / 100;
        }
        return { ...tx, runningBalance };
      });

      const pendingBalance = Math.round((totalBilled - totalPaid) * 100) / 100;
      map.set(v.id, {
        totalBilled: Math.round(totalBilled * 100) / 100,
        totalPaid: Math.round(totalPaid * 100) / 100,
        pendingBalance,
        billCount,
        paymentCount,
        ledger,
      });
    });

    return map;
  }, [vendors, transactions]);

  // Overall live summary KPIs across all vendors
  const summary = useMemo(() => {
    let totalCreditBilled = 0;
    let totalPaid = 0;
    let totalBillCount = 0;
    let totalPaymentCount = 0;
    let vendorsWithBalance = 0;

    vendors.forEach((v) => {
      const st = vendorStatsMap.get(v.id);
      if (!st) return;
      totalCreditBilled += st.totalBilled;
      totalPaid += st.totalPaid;
      totalBillCount += st.billCount;
      totalPaymentCount += st.paymentCount;
      if (st.pendingBalance > 0) vendorsWithBalance += 1;
    });

    const netPayableBalance =
      Math.round((totalCreditBilled - totalPaid) * 100) / 100;

    return {
      totalVendors: vendors.length,
      vendorsWithBalance,
      totalCreditBilled: Math.round(totalCreditBilled * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      totalBillCount,
      totalPaymentCount,
      netPayableBalance,
    };
  }, [vendors, vendorStatsMap]);

  // Filtered vendors list (sort pending balances highest-first for quick follow-up)
  const filteredVendors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vendors
      .filter((v) => {
        if (categoryFilter !== 'All' && v.category !== categoryFilter) {
          return false;
        }
        if (pendingOnly) {
          const st = vendorStatsMap.get(v.id);
          if (!st || st.pendingBalance <= 0) return false;
        }
        if (q) {
          const hay = [v.name, v.phone, v.vehicleOrMachine, v.category, v.notes]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const balA = vendorStatsMap.get(a.id)?.pendingBalance ?? 0;
        const balB = vendorStatsMap.get(b.id)?.pendingBalance ?? 0;
        if (balB !== balA) return balB - balA;
        return a.name.localeCompare(b.name);
      });
  }, [vendors, categoryFilter, pendingOnly, searchQuery, vendorStatsMap]);

  const khataVendor = useMemo(
    () => vendors.find((v) => v.id === khataVendorId) || null,
    [vendors, khataVendorId]
  );

  const khataStats = khataVendor
    ? vendorStatsMap.get(khataVendor.id) || null
    : null;

  const selectedTxVendor = useMemo(
    () => vendors.find((v) => v.id === txForm.vendorId) || null,
    [vendors, txForm.vendorId]
  );

  const selectedTxVendorBalance = useMemo(() => {
    if (!selectedTxVendor) return 0;
    const baseBal =
      vendorStatsMap.get(selectedTxVendor.id)?.pendingBalance ?? 0;
    // If editing an existing payment on the same vendor, show balance before that payment
    if (
      editingTx &&
      editingTx.vendorId === selectedTxVendor.id &&
      editingTx.type === 'Payment Made'
    ) {
      return Math.round((baseBal + editingTx.amount) * 100) / 100;
    }
    return baseBal;
  }, [selectedTxVendor, vendorStatsMap, editingTx]);

  // Vendor Modal handlers
  const openAddVendorModal = () => {
    setEditingVendor(null);
    setVendorForm(createEmptyVendorForm());
    setVendorFormError(null);
    setIsVendorModalOpen(true);
  };

  const openEditVendorModal = (vendor: Vendor) => {
    setEditingVendor(vendor);
    setVendorForm({
      name: vendor.name,
      category: vendor.category,
      phone: vendor.phone,
      vehicleOrMachine: vendor.vehicleOrMachine,
      notes: vendor.notes,
    });
    setVendorFormError(null);
    setIsVendorModalOpen(true);
  };

  const closeVendorModal = () => {
    setIsVendorModalOpen(false);
    setEditingVendor(null);
    setVendorFormError(null);
  };

  const handleSaveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setVendorFormError(null);

    const trimmedName = vendorForm.name.trim();
    if (!trimmedName) {
      setVendorFormError('Please enter the vendor name.');
      return;
    }

    const id = editingVendor ? editingVendor.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: Vendor = {
      id,
      name: trimmedName.slice(0, 150),
      category: vendorForm.category,
      phone: vendorForm.phone.trim().slice(0, 25),
      vehicleOrMachine: vendorForm.vehicleOrMachine.trim().slice(0, 80),
      notes: vendorForm.notes.trim().slice(0, 500),
      createdAt: editingVendor ? editingVendor.createdAt : nowIso,
      ...(editingVendor ? { updatedAt: nowIso } : {}),
    };

    setIsSavingVendor(true);

    const nextLocal = editingVendor
      ? vendors.map((v) => (v.id === id ? payload : v))
      : [...vendors, payload];
    nextLocal.sort((a, b) => a.name.localeCompare(b.name));
    setVendors(nextLocal);
    saveLocal(VENDORS_STORAGE_KEY, nextLocal);

    try {
      await setDoc(doc(db, VENDORS_COLLECTION, id), payload, { merge: true });
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        editingVendor ? OperationType.UPDATE : OperationType.CREATE,
        `${VENDORS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Saved locally on this device. Cloud sync failed.');
    } finally {
      setIsSavingVendor(false);
      closeVendorModal();
    }
  };

  // Transaction Modal handlers
  const openAddTxModal = (vendor: Vendor, type: VendorTransactionType) => {
    setEditingTx(null);
    setTxForm({
      vendorId: vendor.id,
      date: getTodayISO(),
      type,
      amount: '',
      paymentMode: type === 'Bill / Credit' ? 'Credit' : 'UPI',
      referenceNo: '',
      description: '',
    });
    setTxFormError(null);
    setIsTxModalOpen(true);
  };

  const openEditTxModal = (tx: VendorTransaction) => {
    setEditingTx(tx);
    setTxForm({
      vendorId: tx.vendorId,
      date: tx.date,
      type: tx.type,
      amount: tx.amount > 0 ? String(tx.amount) : '',
      paymentMode: tx.paymentMode,
      referenceNo: tx.referenceNo,
      description: tx.description,
    });
    setTxFormError(null);
    setIsTxModalOpen(true);
  };

  const closeTxModal = () => {
    setIsTxModalOpen(false);
    setEditingTx(null);
    setTxFormError(null);
  };

  const handleTxTypeSwitch = (nextType: VendorTransactionType) => {
    setTxForm((prev) => {
      let nextMode = prev.paymentMode;
      if (!editingTx) {
        if (nextType === 'Bill / Credit') {
          nextMode = 'Credit';
        } else if (prev.paymentMode === 'Credit') {
          nextMode = 'UPI';
        }
      }
      return { ...prev, type: nextType, paymentMode: nextMode };
    });
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setTxFormError(null);

    if (!txForm.vendorId) {
      setTxFormError('Please select a vendor.');
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(txForm.date)) {
      setTxFormError('Please select a valid date.');
      return;
    }

    const parsedAmount = parseFloat(txForm.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setTxFormError('Please enter an amount greater than ₹0.');
      return;
    }
    if (parsedAmount > 100000000) {
      setTxFormError('Amount exceeds the maximum allowed limit.');
      return;
    }

    const id = editingTx ? editingTx.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: VendorTransaction = {
      id,
      vendorId: txForm.vendorId,
      date: txForm.date,
      type: txForm.type,
      amount: Math.round(parsedAmount * 100) / 100,
      paymentMode: txForm.paymentMode,
      referenceNo: txForm.referenceNo.trim().slice(0, 80),
      description: txForm.description.trim().slice(0, 300),
      createdAt: editingTx ? editingTx.createdAt : nowIso,
      ...(editingTx ? { updatedAt: nowIso } : {}),
    };

    setIsSavingTx(true);

    const nextLocal = editingTx
      ? transactions.map((t) => (t.id === id ? payload : t))
      : [...transactions, payload];
    nextLocal.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.createdAt.localeCompare(b.createdAt);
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
      setSyncNotice('Entry saved locally. Cloud sync failed.');
    } finally {
      setIsSavingTx(false);
      closeTxModal();
    }
  };

  const confirmDeleteVendor = async () => {
    if (!vendorToDelete) return;
    setIsDeleting(true);
    const id = vendorToDelete.id;
    const relatedTxs = transactions.filter((t) => t.vendorId === id);

    const nextVendors = vendors.filter((v) => v.id !== id);
    const nextTxs = transactions.filter((t) => t.vendorId !== id);
    setVendors(nextVendors);
    setTransactions(nextTxs);
    saveLocal(VENDORS_STORAGE_KEY, nextVendors);
    saveLocal(TX_STORAGE_KEY, nextTxs);
    if (khataVendorId === id) setKhataVendorId(null);

    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, VENDORS_COLLECTION, id));
      relatedTxs.slice(0, 450).forEach((tx) => {
        batch.delete(doc(db, TX_COLLECTION, tx.id));
      });
      await batch.commit();
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${VENDORS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Removed locally. Could not sync deletion to cloud.');
    } finally {
      setIsDeleting(false);
      setVendorToDelete(null);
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
      setSyncNotice('Removed locally. Could not delete entry from cloud.');
    } finally {
      setIsDeleting(false);
      setTxToDelete(null);
    }
  };

  const handleExportPayablesCSV = () => {
    if (vendors.length === 0) return;

    const headers = [
      'Vendor Name',
      'Category',
      'Phone',
      'Total Billed',
      'Total Paid',
      'Pending Balance',
    ];

    const rows = vendors.map((v) => {
      const st = vendorStatsMap.get(v.id);
      const billed = st ? st.totalBilled : 0;
      const paid = st ? st.totalPaid : 0;
      const balance = st ? st.pendingBalance : 0;

      return [
        escapeCsvField(v.name),
        escapeCsvField(v.category),
        escapeCsvField(v.phone),
        escapeCsvField(billed.toFixed(2)),
        escapeCsvField(paid.toFixed(2)),
        escapeCsvField(balance.toFixed(2)),
      ].join(',');
    });

    triggerCsvDownload(
      `Aarambh_Payables_${getTodayISO()}.csv`,
      `${headers.join(',')}\n${rows.join('\n')}`
    );
  };

  const handleDownloadStatementCSV = (vendor: Vendor, stats: VendorStats) => {
    const headers = [
      'Date',
      'Type',
      'Reference No',
      'Description',
      'Payment Mode',
      'Bill / Credit',
      'Payment Made',
      'Running Balance',
    ];

    const rows = stats.ledger.map((row) =>
      [
        escapeCsvField(row.date),
        escapeCsvField(row.type),
        escapeCsvField(row.referenceNo),
        escapeCsvField(row.description),
        escapeCsvField(row.paymentMode),
        escapeCsvField(
          row.type === 'Bill / Credit' ? row.amount.toFixed(2) : ''
        ),
        escapeCsvField(
          row.type === 'Payment Made' ? row.amount.toFixed(2) : ''
        ),
        escapeCsvField(row.runningBalance.toFixed(2)),
      ].join(',')
    );

    triggerCsvDownload(
      `Aarambh_Khata_${sanitizeFileName(vendor.name)}_${getTodayISO()}.csv`,
      `${headers.join(',')}\n${rows.join('\n')}`
    );
  };

  const isLoading = isLoadingVendors || isLoadingTx;

  return (
    <div className="space-y-3 md:space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-3xl font-black text-gray-900 tracking-tighter">
            Vendors &amp; Payables
          </h1>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mt-0.5">
            Credit Khata, Bills &amp; Supplier Settlement
          </p>
        </div>

        <div className="flex items-center gap-2 md:gap-2.5 w-full lg:w-auto">
          {/* Search Bar */}
          <div className="relative flex-1 min-w-0 sm:w-64">
            <Search
              className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 text-gray-400"
              size={13}
            />
            <input
              type="text"
              placeholder="Search vendor, phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-gray-200 rounded-lg md:rounded-xl py-1.5 md:py-2.5 pl-8 md:pl-9 pr-3 md:pr-4 text-xs shadow-sm focus:ring-2 focus:ring-black/10 transition-all outline-none"
            />
          </div>

          {/* Export Payables CSV */}
          <button
            onClick={handleExportPayablesCSV}
            disabled={vendors.length === 0}
            className="bg-white text-gray-700 border border-gray-200 hover:bg-gray-50 rounded-xl py-2 md:py-2.5 px-2.5 md:px-4 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-sm transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download size={14} className="md:w-[15px] md:h-[15px]" />
            <span className="hidden sm:inline">Export Payables CSV</span>
            <span className="sm:hidden">CSV</span>
          </button>

          {/* Add Vendor CTA */}
          <button
            onClick={openAddVendorModal}
            className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2 md:py-2.5 px-3 md:px-5 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-md md:shadow-xl shadow-zinc-200 transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} className="md:w-4 md:h-4" />
            Add Vendor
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
            Billed
          </p>
          <p className="text-sm font-bold text-gray-900 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.totalCreditBilled)}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Paid
          </p>
          <p className="text-sm font-bold text-emerald-700 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.totalPaid)}
          </p>
        </div>

        <div
          className={`p-2.5 rounded-xl border shadow-sm text-center min-w-0 ${
            summary.netPayableBalance > 0
              ? 'bg-red-50/40 border-red-200/70'
              : 'bg-emerald-50/50 border-emerald-200/70'
          }`}
        >
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Pending
          </p>
          <p
            className={`text-sm font-bold tabular-nums mt-0.5 truncate ${
              summary.netPayableBalance > 0
                ? 'text-red-600'
                : 'text-emerald-700'
            }`}
          >
            {formatCurrency(summary.netPayableBalance)}
          </p>
        </div>
      </div>

      {/* Live Summary Cards (Desktop) */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-6">
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-zinc-100 text-zinc-800 rounded-lg flex items-center justify-center">
              <Building2 className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Total Vendors
            </p>
            <p className="text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums">
              {summary.totalVendors}
            </p>
            <p className="text-[10px] font-medium text-gray-400 mt-0.5 md:mt-1 tabular-nums truncate">
              {summary.vendorsWithBalance} with pending balance
            </p>
          </div>
        </div>

        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center">
              <ReceiptText className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Total Credit Billed
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.totalCreditBilled)}
            </p>
            <p className="text-[10px] font-semibold text-amber-700 mt-0.5 md:mt-1 tabular-nums truncate">
              {summary.totalBillCount}{' '}
              {summary.totalBillCount === 1 ? 'bill entry' : 'bill entries'}
            </p>
          </div>
        </div>

        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-emerald-50 text-emerald-600 rounded-lg flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Total Paid
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.totalPaid)}
            </p>
            <p className="text-[10px] font-semibold text-emerald-700 mt-0.5 md:mt-1 tabular-nums truncate">
              {summary.totalPaymentCount}{' '}
              {summary.totalPaymentCount === 1 ? 'payment' : 'payments'} made
            </p>
          </div>
        </div>

        <div
          className={`p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border flex flex-col justify-between hover:shadow-md transition-shadow ${
            summary.netPayableBalance > 0
              ? 'bg-amber-50/60 border-amber-200/80'
              : 'bg-emerald-50/60 border-emerald-200/80'
          }`}
        >
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div
              className={`w-8 h-8 md:w-auto md:h-auto md:p-2 rounded-lg flex items-center justify-center ${
                summary.netPayableBalance > 0
                  ? 'bg-red-100/80 text-red-600'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <IndianRupee className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p
              className={`text-[10px] md:text-xs font-semibold uppercase tracking-wide md:tracking-widest leading-tight ${
                summary.netPayableBalance > 0
                  ? 'text-amber-800'
                  : 'text-emerald-800'
              }`}
            >
              Net Payable Balance
            </p>
            <p
              className={`text-sm sm:text-base md:text-2xl font-bold md:font-black mt-0.5 md:mt-1 tabular-nums truncate ${
                summary.netPayableBalance > 0
                  ? 'text-red-700'
                  : 'text-emerald-700'
              }`}
            >
              {formatCurrency(summary.netPayableBalance)}
            </p>
            <p
              className={`text-[10px] font-semibold mt-0.5 md:mt-1 truncate ${
                summary.netPayableBalance > 0
                  ? 'text-amber-800'
                  : 'text-emerald-700'
              }`}
            >
              {summary.netPayableBalance > 0
                ? 'Outstanding supplier dues'
                : 'All vendor accounts settled'}
            </p>
          </div>
        </div>
      </div>

      {/* Category Filter Pills + Pending Balance Toggle */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(['All', ...CATEGORIES] as const).map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 md:px-3.5 py-1 md:py-2 rounded-lg md:rounded-xl text-[11px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                  active
                    ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => setPendingOnly((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 md:gap-2 px-2.5 md:px-3.5 py-1 md:py-2 rounded-lg md:rounded-xl text-[11px] font-bold border transition-all whitespace-nowrap shrink-0 cursor-pointer w-fit ${
            pendingOnly
              ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
              : 'bg-white text-gray-700 border-gray-200 hover:bg-amber-50 hover:border-amber-200 hover:text-amber-800'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 md:w-2 md:h-2 rounded-full ${
              pendingOnly ? 'bg-white' : 'bg-amber-500'
            }`}
          />
          Pending Balance Only
        </button>
      </div>

      {/* Vendors Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-56 md:h-64 bg-white border border-gray-100 rounded-2xl p-3.5 md:p-5 animate-pulse"
            />
          ))}
        </div>
      ) : filteredVendors.length === 0 ? (
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm flex flex-col items-center justify-center py-16 px-6 text-center">
          <div className="w-14 h-14 bg-gray-50 border border-gray-100 rounded-2xl flex items-center justify-center mb-4 text-gray-400">
            <Building2 size={26} />
          </div>
          <h3 className="text-sm font-black text-gray-800">
            {vendors.length === 0
              ? 'No vendors added yet'
              : 'No vendors match your filters'}
          </h3>
          <p className="text-xs text-gray-400 mt-1.5 max-w-sm">
            {vendors.length === 0
              ? 'Add petrol pumps, hired machinery owners, mechanics, or material suppliers to track credit bills, payments, and running khata balances.'
              : 'Try clearing your search, switching categories, or turning off Pending Balance Only.'}
          </p>
          <button
            onClick={openAddVendorModal}
            className="mt-5 bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-5 text-xs font-bold inline-flex items-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus size={15} />
            {vendors.length === 0 ? 'Add First Vendor' : 'Add Vendor'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-6">
          {filteredVendors.map((vendor) => {
            const st = vendorStatsMap.get(vendor.id) || {
              totalBilled: 0,
              totalPaid: 0,
              pendingBalance: 0,
              billCount: 0,
              paymentCount: 0,
              ledger: [],
            };
            const isSettled = st.pendingBalance === 0;
            const hasDue = st.pendingBalance > 0;
            const telHref = getTelHref(vendor.phone);
            const waHref = getWhatsAppHref(vendor.phone);

            return (
              <div
                key={vendor.id}
                className="bg-white border border-gray-100 rounded-2xl shadow-sm p-3.5 md:p-5 flex flex-col justify-between gap-3 md:gap-4 hover:shadow-md transition-shadow"
              >
                {/* Card Header */}
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-black text-gray-900 tracking-tight truncate">
                        {vendor.name}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                            CATEGORY_BADGE_STYLES[vendor.category]
                          }`}
                        >
                          {vendor.category}
                        </span>
                        {isSettled && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80 whitespace-nowrap">
                            <CheckCircle2 size={10} />
                            Settled
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => openEditVendorModal(vendor)}
                        className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                        title="Edit vendor"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={() => setVendorToDelete(vendor)}
                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete vendor"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Contact & Machine Row */}
                  {(vendor.phone || vendor.vehicleOrMachine) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                      {vendor.phone && (
                        <div className="inline-flex items-center gap-1.5">
                          {telHref ? (
                            <a
                              href={telHref}
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline tabular-nums bg-blue-50/70 px-2 py-1 rounded-lg"
                              title="Call vendor"
                            >
                              <Phone size={12} />
                              {vendor.phone}
                            </a>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-medium text-gray-600 tabular-nums">
                              <Phone size={12} className="text-gray-400" />
                              {vendor.phone}
                            </span>
                          )}
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center justify-center p-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg transition-colors"
                              title="Message on WhatsApp"
                              aria-label={`Message ${vendor.name} on WhatsApp`}
                            >
                              <MessageCircle size={13} />
                            </a>
                          )}
                        </div>
                      )}

                      {vendor.vehicleOrMachine && (
                        <span className="inline-flex items-center gap-1 font-medium text-gray-600 bg-gray-50 px-2 py-1 rounded-lg">
                          <Truck size={12} className="text-gray-400" />
                          {vendor.vehicleOrMachine}
                        </span>
                      )}
                    </div>
                  )}

                  {vendor.notes && (
                    <p className="text-[11px] text-gray-500 line-clamp-1">
                      {vendor.notes}
                    </p>
                  )}
                </div>

                {/* Live Balance Breakdown */}
                <div className="bg-gray-50/80 border border-gray-100 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-500 font-medium">
                      Total Billed
                    </span>
                    <span className="font-bold text-gray-900 tabular-nums">
                      {formatCurrency(st.totalBilled)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-gray-500 font-medium">
                      Total Paid
                    </span>
                    <span className="font-semibold text-emerald-700 tabular-nums">
                      {formatCurrency(st.totalPaid)}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-gray-200/80 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-gray-700 uppercase tracking-wider">
                      Pending Balance
                    </span>
                    {isSettled ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800">
                        <CheckCircle2 size={12} />
                        Settled
                      </span>
                    ) : (
                      <span
                        className={`text-base font-black tabular-nums ${
                          hasDue ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatCurrency(st.pendingBalance)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => openAddTxModal(vendor, 'Bill / Credit')}
                      className="bg-white border border-gray-200 text-gray-800 hover:bg-amber-50 hover:border-amber-200 hover:text-amber-900 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap min-h-[40px]"
                    >
                      <Plus size={14} />
                      Add Bill
                    </button>
                    <button
                      onClick={() => openAddTxModal(vendor, 'Payment Made')}
                      className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer whitespace-nowrap min-h-[40px]"
                    >
                      <Wallet size={14} />
                      Record Payment
                    </button>
                  </div>
                  <button
                    onClick={() => setKhataVendorId(vendor.id)}
                    className="w-full bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200/80 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[38px]"
                  >
                    <BookOpen size={14} />
                    View Khata
                    {st.ledger.length > 0 && (
                      <span className="text-[10px] text-gray-400 tabular-nums">
                        ({st.ledger.length})
                      </span>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Khata Slide-Over Drawer */}
      <AnimatePresence>
        {khataVendor && khataStats && (
          <div className="fixed inset-0 z-[100] flex justify-end">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setKhataVendorId(null)}
              className="fixed inset-0 bg-black/45 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              role="dialog"
              aria-modal="true"
              className="relative z-10 w-full max-w-xl bg-white h-full shadow-2xl flex flex-col border-l border-gray-100 pb-[env(safe-area-inset-bottom)]"
            >
              {/* Drawer Header */}
              <div className="px-4 sm:px-6 pt-[max(env(safe-area-inset-top),2.25rem)] sm:pt-5 pb-4 border-b border-gray-100 flex items-start justify-between gap-3 shrink-0 bg-white">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-black text-gray-900 tracking-tight truncate">
                      {khataVendor.name}
                    </h2>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        CATEGORY_BADGE_STYLES[khataVendor.category]
                      }`}
                    >
                      {khataVendor.category}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-gray-500 mt-1">
                    Complete Credit Khata Statement
                    {khataVendor.vehicleOrMachine
                      ? ` · ${khataVendor.vehicleOrMachine}`
                      : ''}
                    {khataVendor.phone ? ` · ${khataVendor.phone}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKhataVendorId(null)}
                  aria-label="Close khata"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer shrink-0"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Balance Summary Strip & Actions */}
              <div className="px-6 py-4 bg-gray-50/80 border-b border-gray-100 space-y-3 shrink-0">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Total Billed
                    </p>
                    <p className="text-sm font-black text-gray-900 mt-0.5 tabular-nums">
                      {formatCurrency(khataStats.totalBilled)}
                    </p>
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Total Paid
                    </p>
                    <p className="text-sm font-black text-emerald-700 mt-0.5 tabular-nums">
                      {formatCurrency(khataStats.totalPaid)}
                    </p>
                  </div>
                  <div className="bg-white border border-gray-100 rounded-xl p-2.5">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                      Balance
                    </p>
                    <p
                      className={`text-sm font-black mt-0.5 tabular-nums ${
                        khataStats.pendingBalance > 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {khataStats.pendingBalance === 0
                        ? 'Settled'
                        : formatCurrency(khataStats.pendingBalance)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => openAddTxModal(khataVendor, 'Bill / Credit')}
                    className="flex-1 bg-white border border-gray-200 text-gray-800 hover:bg-amber-50 hover:border-amber-200 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus size={14} />
                    Add Bill
                  </button>
                  <button
                    onClick={() => openAddTxModal(khataVendor, 'Payment Made')}
                    className="flex-1 bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Wallet size={14} />
                    Record Payment
                  </button>
                  <button
                    onClick={() =>
                      handleDownloadStatementCSV(khataVendor, khataStats)
                    }
                    disabled={khataStats.ledger.length === 0}
                    className="w-full sm:w-auto bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-3.5 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                    title="Download Statement CSV"
                  >
                    <Download size={14} />
                    Download Statement CSV
                  </button>
                </div>
              </div>

              {/* Chronological Ledger with Running Balance */}
              <div className="flex-1 overflow-y-auto p-6">
                {khataStats.ledger.length === 0 ? (
                  <div className="py-14 text-center">
                    <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-xl flex items-center justify-center mx-auto mb-3 text-gray-400">
                      <BookOpen size={20} />
                    </div>
                    <p className="text-sm font-bold text-gray-700">
                      No khata entries yet
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      Add a credit bill or record a payment to start this
                      vendor&apos;s ledger.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {khataStats.ledger.map((row) => {
                      const isBill = row.type === 'Bill / Credit';
                      return (
                        <div
                          key={row.id}
                          className="bg-white border border-gray-100 rounded-xl p-4 hover:border-gray-200 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isBill
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200/80'
                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                                  }`}
                                >
                                  {isBill ? (
                                    <ArrowUpRight size={11} />
                                  ) : (
                                    <ArrowDownLeft size={11} />
                                  )}
                                  {row.type}
                                </span>
                                <span className="text-[11px] font-medium text-gray-400 tabular-nums">
                                  {formatDateLabel(row.date)}
                                </span>
                              </div>

                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-600">
                                <span className="font-medium">
                                  {row.paymentMode}
                                </span>
                                {row.referenceNo && (
                                  <>
                                    <span className="text-gray-300">·</span>
                                    <span className="font-semibold text-gray-700 tabular-nums">
                                      Ref: {row.referenceNo}
                                    </span>
                                  </>
                                )}
                              </div>

                              {row.description && (
                                <p className="text-xs text-gray-500 mt-1">
                                  {row.description}
                                </p>
                              )}

                              <div className="mt-2 pt-2 border-t border-gray-100 flex items-center justify-between text-[11px]">
                                <span className="text-gray-400 font-semibold uppercase tracking-wider">
                                  Running Balance
                                </span>
                                <span
                                  className={`font-black tabular-nums ${
                                    row.runningBalance > 0
                                      ? 'text-red-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {row.runningBalance === 0
                                    ? '₹0 (Settled)'
                                    : formatCurrency(row.runningBalance)}
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0">
                              <span
                                className={`text-sm font-black tabular-nums ${
                                  isBill ? 'text-gray-900' : 'text-emerald-700'
                                }`}
                              >
                                {isBill ? '+' : '-'}
                                {formatCurrency(row.amount)}
                              </span>
                              <div className="flex items-center gap-0.5">
                                <button
                                  onClick={() => openEditTxModal(row)}
                                  className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                  title="Edit entry"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  onClick={() => setTxToDelete(row)}
                                  className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                                  title="Delete entry"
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

      {/* Add / Edit Vendor Modal */}
      <AnimatePresence>
        {isVendorModalOpen && (
          <div className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !isSavingVendor && closeVendorModal()}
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
                    {editingVendor ? 'Edit Vendor' : 'Add Vendor'}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {editingVendor
                      ? 'Updates this supplier across all khata entries.'
                      : 'Petrol pump, hired machinery owner, mechanic, or supplier.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeVendorModal}
                  disabled={isSavingVendor}
                  aria-label="Close dialog"
                  className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              <form
                onSubmit={handleSaveVendor}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4 overscroll-contain">
                {vendorFormError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-4 py-2.5 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{vendorFormError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Vendor Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={150}
                    placeholder="e.g. Shree HP Petrol Pump, Patil JCB Works"
                    value={vendorForm.name}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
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
                      Category *
                    </label>
                    <select
                      value={vendorForm.category}
                      onChange={(e) =>
                        setVendorForm((prev) => ({
                          ...prev,
                          category: e.target.value as VendorCategory,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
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
                      value={vendorForm.phone}
                      onChange={(e) =>
                        setVendorForm((prev) => ({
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
                    Vehicle / Machine No.
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    placeholder="e.g. MH-12-XX-1234 (optional)"
                    value={vendorForm.vehicleOrMachine}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
                        ...prev,
                        vehicleOrMachine: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    placeholder="Rate agreement, location, credit terms..."
                    value={vendorForm.notes}
                    onChange={(e) =>
                      setVendorForm((prev) => ({
                        ...prev,
                        notes: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all resize-none"
                  />
                </div>

                </div>

                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-100 bg-white">
                  <button
                    type="button"
                    onClick={closeVendorModal}
                    disabled={isSavingVendor}
                    className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingVendor}
                    className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-6 text-xs font-black shadow-lg shadow-zinc-200 transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-2"
                  >
                    {isSavingVendor && (
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                    {editingVendor ? 'Save Changes' : 'Add Vendor'}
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
                    {editingTx
                      ? 'Edit Entry'
                      : txForm.type === 'Bill / Credit'
                      ? 'Add Bill / Credit'
                      : 'Record Payment'}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {selectedTxVendor
                      ? `${selectedTxVendor.name} · ${selectedTxVendor.category}`
                      : 'Select a vendor'}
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
                      Vendor *
                    </label>
                    <select
                      value={txForm.vendorId}
                      onChange={(e) =>
                        setTxForm((prev) => ({
                          ...prev,
                          vendorId: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.category})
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

                {/* Entry Type Toggle */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Entry Type *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['Bill / Credit', 'Payment Made'] as const).map(
                      (type) => {
                        const active = txForm.type === type;
                        return (
                          <button
                            key={type}
                            type="button"
                            onClick={() => handleTxTypeSwitch(type)}
                            className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                              active
                                ? type === 'Bill / Credit'
                                  ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                                  : 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                            }`}
                          >
                            {type === 'Bill / Credit' ? (
                              <ArrowUpRight size={14} />
                            ) : (
                              <ArrowDownLeft size={14} />
                            )}
                            {type}
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>

                {/* Amount + Payment Mode */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                      Amount (₹) *
                    </label>
                    {txForm.type === 'Payment Made' &&
                      selectedTxVendorBalance > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setTxForm((prev) => ({
                              ...prev,
                              amount: String(selectedTxVendorBalance),
                            }))
                          }
                          className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 rounded-lg transition-colors cursor-pointer tabular-nums"
                        >
                          Fill Full Balance (
                          {formatCurrency(selectedTxVendorBalance)})
                        </button>
                      )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="number"
                      required
                      step="0.01"
                      min="0.01"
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
                          paymentMode: e.target.value as VendorPaymentMode,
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
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Bill / Challan / UTR / Cheque No.
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    placeholder="e.g. CHL-104, UTR4321..., Cheque #0021"
                    value={txForm.referenceNo}
                    onChange={(e) =>
                      setTxForm((prev) => ({
                        ...prev,
                        referenceNo: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    placeholder={
                      txForm.type === 'Bill / Credit'
                        ? 'e.g. Diesel 200L, Hired Tipper 4 trips'
                        : 'e.g. Part payment via UPI'
                    }
                    value={txForm.description}
                    onChange={(e) =>
                      setTxForm((prev) => ({
                        ...prev,
                        description: e.target.value,
                      }))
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
                    {editingTx
                      ? 'Save Changes'
                      : txForm.type === 'Bill / Credit'
                      ? 'Save Bill'
                      : 'Save Payment'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Vendor Confirmation Modal */}
      {vendorToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">
                Delete Vendor
              </h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Remove{' '}
                <span className="font-bold text-gray-800">
                  {vendorToDelete.name}
                </span>{' '}
                and their entire khata ledger? This action cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                onClick={() => setVendorToDelete(null)}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteVendor}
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
                Delete Khata Entry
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
