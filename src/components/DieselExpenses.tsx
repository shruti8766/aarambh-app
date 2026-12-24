import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Plus,
  Search,
  Fuel,
  Wrench,
  Truck,
  Wallet,
  Download,
  Edit2,
  Trash2,
  X,
  Calendar,
  AlertCircle,
  RotateCcw,
  Filter,
} from 'lucide-react';
import { format, parseISO, isValid } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import { motion, AnimatePresence } from 'motion/react';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildFirestoreErrorInfo, OperationType } from '../lib/firestoreErrorHandler';
import { Expense, ExpenseCategory, ExpensePaymentMode } from '../types';
import { useAppData } from '../context/AppDataContext';
import { useBackLayer } from '../lib/backButton';

const EXPENSES_COLLECTION = 'expenses';
const EXPENSES_STORAGE_KEY = 'aarambh_infra_expenses';

const CATEGORIES: ExpenseCategory[] = [
  'Diesel',
  'Repair & Spares',
  'Tyre',
  'Toll',
  'Site Expense',
  'Other',
];

const PAYMENT_MODES: ExpensePaymentMode[] = [
  'Cash',
  'UPI',
  'Bank Transfer',
  'Credit at Pump',
];

const CATEGORY_BADGE_STYLES: Record<ExpenseCategory, string> = {
  Diesel: 'bg-amber-50 text-amber-800 border border-amber-200/80',
  'Repair & Spares': 'bg-blue-50 text-blue-800 border border-blue-200/80',
  Tyre: 'bg-purple-50 text-purple-800 border border-purple-200/80',
  Toll: 'bg-teal-50 text-teal-800 border border-teal-200/80',
  'Site Expense': 'bg-emerald-50 text-emerald-800 border border-emerald-200/80',
  Other: 'bg-zinc-100 text-zinc-700 border border-zinc-200/80',
};

const getTodayISO = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatCurrency = (val: number): string =>
  `₹${(Number.isFinite(val) ? val : 0).toLocaleString('en-IN', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

const formatDateLabel = (dateStr: string): string => {
  try {
    const parsed = parseISO(dateStr);
    if (isValid(parsed)) {
      return format(parsed, 'MMM dd, yyyy');
    }
  } catch {
    // Fallback to raw string
  }
  return dateStr || '—';
};

const formatMonthLabel = (monthKey: string): string => {
  try {
    const parsed = parseISO(`${monthKey}-01`);
    if (isValid(parsed)) {
      return format(parsed, 'MMMM yyyy');
    }
  } catch {
    // Fallback
  }
  return monthKey;
};

const loadLocalExpenses = (): Expense[] => {
  try {
    const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => normalizeExpense(item)) : [];
  } catch {
    return [];
  }
};

const saveLocalExpenses = (items: Expense[]): void => {
  try {
    localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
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

const normalizeExpense = (raw: any, fallbackId?: string): Expense => {
  const category: ExpenseCategory = CATEGORIES.includes(raw?.category)
    ? raw.category
    : 'Other';
  const paymentMode: ExpensePaymentMode = PAYMENT_MODES.includes(raw?.paymentMode)
    ? raw.paymentMode
    : 'Cash';
  const dateStr =
    typeof raw?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)
      ? raw.date
      : getTodayISO();

  const litresNum =
    category === 'Diesel' && raw?.litres !== null && raw?.litres !== undefined && raw?.litres !== ''
      ? Number(raw.litres)
      : null;
  const rateNum =
    category === 'Diesel' &&
    raw?.ratePerLitre !== null &&
    raw?.ratePerLitre !== undefined &&
    raw?.ratePerLitre !== ''
      ? Number(raw.ratePerLitre)
      : null;

  return {
    id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
    date: dateStr,
    vehicleNo: typeof raw?.vehicleNo === 'string' ? raw.vehicleNo.slice(0, 50) : '',
    category,
    litres: litresNum !== null && Number.isFinite(litresNum) ? litresNum : null,
    ratePerLitre: rateNum !== null && Number.isFinite(rateNum) ? rateNum : null,
    amount: Number.isFinite(Number(raw?.amount)) ? Math.max(0, Number(raw.amount)) : 0,
    paymentMode,
    pumpOrVendor: typeof raw?.pumpOrVendor === 'string' ? raw.pumpOrVendor.slice(0, 150) : '',
    notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, 500) : '',
    createdAt: normalizeCreatedAt(raw?.createdAt),
    ...(typeof raw?.updatedAt === 'string' ? { updatedAt: raw.updatedAt.slice(0, 64) } : {}),
  };
};

const escapeCsvField = (value: string | number | null | undefined): string => {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

interface ExpenseFormState {
  date: string;
  vehicleNo: string;
  category: ExpenseCategory;
  litres: string;
  ratePerLitre: string;
  amount: string;
  paymentMode: ExpensePaymentMode;
  pumpOrVendor: string;
  notes: string;
}

const createEmptyForm = (defaultCategory: ExpenseCategory = 'Diesel'): ExpenseFormState => ({
  date: getTodayISO(),
  vehicleNo: '',
  category: defaultCategory,
  litres: '',
  ratePerLitre: '',
  amount: '',
  paymentMode: 'Cash',
  pumpOrVendor: '',
  notes: '',
});

const expenseToForm = (exp: Expense): ExpenseFormState => ({
  date: exp.date,
  vehicleNo: exp.vehicleNo,
  category: exp.category,
  litres: exp.litres !== null ? String(exp.litres) : '',
  ratePerLitre: exp.ratePerLitre !== null ? String(exp.ratePerLitre) : '',
  amount: exp.amount ? String(exp.amount) : '',
  paymentMode: exp.paymentMode,
  pumpOrVendor: exp.pumpOrVendor,
  notes: exp.notes,
});

export function DieselExpenses() {
  const { expensesRaw, setExpensesRaw, syncErrors, markCollectionSynced } = useAppData();
  const expenses = useMemo(() => {
    const docs: Expense[] = expensesRaw.map((raw) => normalizeExpense(raw, raw?.id));
    docs.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.createdAt.localeCompare(a.createdAt);
    });
    return docs;
  }, [expensesRaw]);
  const setExpenses = setExpensesRaw;
  const isLoading = false;
  const [localSyncNotice, setLocalSyncNotice] = useState<string | null>(null);
  const syncNotice = localSyncNotice ?? syncErrors.expenses ?? null;
  const setSyncNotice = (msg: string | null) => {
    setLocalSyncNotice(msg);
    markCollectionSynced('expenses', msg === null, msg || undefined);
  };

  // Filters
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<ExpenseCategory | 'All'>('All');
  const [paymentFilter, setPaymentFilter] = useState<ExpensePaymentMode | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [form, setForm] = useState<ExpenseFormState>(() => createEmptyForm());
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Delete confirmation modal state
  const [expenseToDelete, setExpenseToDelete] = useState<Expense | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const amountInputRef = useRef<HTMLInputElement>(null);


  // Close modals on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (expenseToDelete && !isDeleting) setExpenseToDelete(null);
        else if (isModalOpen && !isSaving) closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, isSaving, expenseToDelete, isDeleting]);

  // Close overlays via browser/Android Back button
  useBackLayer(isModalOpen, () => {
    if (!isSaving) closeModal();
  });
  useBackLayer(expenseToDelete !== null, () => {
    if (!isDeleting) setExpenseToDelete(null);
  });

  // Unique previously used vehicle numbers & vendors for datalist autocomplete
  const vehicleSuggestions = useMemo(() => {
    const set = new Set<string>();
    expenses.forEach((exp) => {
      const v = exp.vehicleNo.trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenses]);

  const vendorSuggestions = useMemo(() => {
    const set = new Set<string>();
    expenses.forEach((exp) => {
      const v = exp.pumpOrVendor.trim();
      if (v) set.add(v);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenses]);

  // Available months (always includes current month + any month present in expenses)
  const monthOptions = useMemo(() => {
    const months = new Set<string>();
    months.add(getTodayISO().slice(0, 7));
    expenses.forEach((exp) => {
      if (exp.date && exp.date.length >= 7) {
        months.add(exp.date.slice(0, 7));
      }
    });
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [expenses]);

  // Expenses scoped strictly to selected month/period (drives KPI cards)
  const periodExpenses = useMemo(() => {
    if (monthFilter === 'all') return expenses;
    return expenses.filter((exp) => exp.date.startsWith(monthFilter));
  }, [expenses, monthFilter]);

  // Summary metrics computed from periodExpenses
  const summary = useMemo(() => {
    let totalSpend = 0;
    let dieselSpend = 0;
    let dieselLitres = 0;
    let maintenanceSpend = 0;
    let maintenanceCount = 0;
    const vehicleTotals = new Map<string, number>();

    periodExpenses.forEach((exp) => {
      const amt = Number(exp.amount) || 0;
      totalSpend += amt;

      if (exp.category === 'Diesel') {
        dieselSpend += amt;
        if (exp.litres !== null && Number.isFinite(exp.litres)) {
          dieselLitres += exp.litres;
        }
      }

      if (exp.category === 'Repair & Spares' || exp.category === 'Tyre') {
        maintenanceSpend += amt;
        maintenanceCount += 1;
      }

      const vehicleKey = exp.vehicleNo.trim().toUpperCase();
      if (vehicleKey) {
        vehicleTotals.set(vehicleKey, (vehicleTotals.get(vehicleKey) || 0) + amt);
      }
    });

    let topVehicle: { vehicleNo: string; total: number } | null = null;
    vehicleTotals.forEach((total, vehicleNo) => {
      if (!topVehicle || total > topVehicle.total) {
        topVehicle = { vehicleNo, total };
      }
    });

    return {
      totalSpend,
      totalCount: periodExpenses.length,
      dieselSpend,
      dieselLitres,
      maintenanceSpend,
      maintenanceCount,
      topVehicle,
    };
  }, [periodExpenses]);

  // Filtered list for table & CSV export
  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodExpenses.filter((exp) => {
      if (categoryFilter !== 'All' && exp.category !== categoryFilter) return false;
      if (paymentFilter !== 'All' && exp.paymentMode !== paymentFilter) return false;
      if (q) {
        const haystack = [
          exp.vehicleNo,
          exp.pumpOrVendor,
          exp.notes,
          exp.category,
          exp.paymentMode,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [periodExpenses, categoryFilter, paymentFilter, searchQuery]);

  const hasActiveFilters =
    monthFilter !== 'all' ||
    categoryFilter !== 'All' ||
    paymentFilter !== 'All' ||
    searchQuery.trim() !== '';

  const resetFilters = () => {
    setMonthFilter('all');
    setCategoryFilter('All');
    setPaymentFilter('All');
    setSearchQuery('');
  };

  // Modal helpers
  const openAddModal = () => {
    setEditingExpense(null);
    setForm(
      createEmptyForm(categoryFilter !== 'All' ? categoryFilter : 'Diesel')
    );
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (exp: Expense) => {
    setEditingExpense(exp);
    setForm(expenseToForm(exp));
    setFormError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingExpense(null);
    setFormError(null);
  };

  // Smart Diesel calculation helpers
  const handleLitresChange = (value: string) => {
    setForm((prev) => {
      const litres = parseFloat(value);
      const rate = parseFloat(prev.ratePerLitre);
      const autoAmount =
        prev.category === 'Diesel' &&
        value !== '' &&
        prev.ratePerLitre !== '' &&
        Number.isFinite(litres) &&
        litres >= 0 &&
        Number.isFinite(rate) &&
        rate >= 0
          ? String(Math.round(litres * rate * 100) / 100)
          : prev.amount;
      return { ...prev, litres: value, amount: autoAmount };
    });
  };

  const handleRateChange = (value: string) => {
    setForm((prev) => {
      const litres = parseFloat(prev.litres);
      const rate = parseFloat(value);
      const autoAmount =
        prev.category === 'Diesel' &&
        prev.litres !== '' &&
        value !== '' &&
        Number.isFinite(litres) &&
        litres >= 0 &&
        Number.isFinite(rate) &&
        rate >= 0
          ? String(Math.round(litres * rate * 100) / 100)
          : prev.amount;
      return { ...prev, ratePerLitre: value, amount: autoAmount };
    });
  };

  const impliedRatePerLitre = useMemo(() => {
    if (form.category !== 'Diesel') return null;
    const litres = parseFloat(form.litres);
    const amount = parseFloat(form.amount);
    if (
      !Number.isFinite(litres) ||
      litres <= 0 ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return null;
    }
    return amount / litres;
  }, [form.category, form.litres, form.amount]);

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) {
      setFormError('Please select a valid date.');
      return;
    }

    const parsedAmount = parseFloat(form.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('Please enter a valid amount greater than ₹0.');
      amountInputRef.current?.focus();
      return;
    }

    if (parsedAmount > 100000000) {
      setFormError('Amount exceeds the allowed limit.');
      return;
    }

    let parsedLitres: number | null = null;
    let parsedRate: number | null = null;
    if (form.category === 'Diesel') {
      if (form.litres.trim() !== '') {
        const l = parseFloat(form.litres);
        if (!Number.isFinite(l) || l < 0 || l > 100000) {
          setFormError('Please enter a valid number of litres.');
          return;
        }
        parsedLitres = Math.round(l * 100) / 100;
      }
      if (form.ratePerLitre.trim() !== '') {
        const r = parseFloat(form.ratePerLitre);
        if (!Number.isFinite(r) || r < 0 || r > 10000) {
          setFormError('Please enter a valid rate per litre.');
          return;
        }
        parsedRate = Math.round(r * 100) / 100;
      }
    }

    const id = editingExpense ? editingExpense.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: Expense = {
      id,
      date: form.date,
      vehicleNo: form.vehicleNo.trim().slice(0, 50),
      category: form.category,
      litres: parsedLitres,
      ratePerLitre: parsedRate,
      amount: Math.round(parsedAmount * 100) / 100,
      paymentMode: form.paymentMode,
      pumpOrVendor: form.pumpOrVendor.trim().slice(0, 150),
      notes: form.notes.trim().slice(0, 500),
      createdAt: editingExpense ? editingExpense.createdAt : nowIso,
      ...(editingExpense ? { updatedAt: nowIso } : {}),
    };

    setIsSaving(true);

    // Update local mirror immediately so UI feels instant & offline-safe
    const nextLocal = editingExpense
      ? expenses.map((item) => (item.id === id ? payload : item))
      : [payload, ...expenses];
    nextLocal.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.createdAt.localeCompare(a.createdAt);
    });
    setExpenses(nextLocal);
    saveLocalExpenses(nextLocal);

    try {
      const expenseRef = doc(db, EXPENSES_COLLECTION, id);
      await setDoc(expenseRef, payload, { merge: true });
      setSyncNotice(null);
      setIsSaving(false);
      closeModal();
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        editingExpense ? OperationType.UPDATE : OperationType.CREATE,
        `${EXPENSES_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice(
        'Saved locally on this device. Cloud sync failed—please check your connection or Firestore rules.'
      );
      setIsSaving(false);
      closeModal();
    }
  };

  const confirmDelete = async () => {
    if (!expenseToDelete) return;
    setIsDeleting(true);
    const id = expenseToDelete.id;

    const nextLocal = expenses.filter((item) => item.id !== id);
    setExpenses(nextLocal);
    saveLocalExpenses(nextLocal);

    try {
      await deleteDoc(doc(db, EXPENSES_COLLECTION, id));
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${EXPENSES_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice(
        'Removed locally on this device. Could not delete from cloud.'
      );
    } finally {
      setIsDeleting(false);
      setExpenseToDelete(null);
    }
  };

  const handleExportCSV = () => {
    if (filteredExpenses.length === 0) return;

    const headers = [
      'Date',
      'Vehicle No',
      'Category',
      'Litres',
      'Rate/L (INR)',
      'Amount (INR)',
      'Payment Mode',
      'Pump / Vendor',
      'Notes',
    ];

    const rows = filteredExpenses.map((exp) => {
      const effectiveRate =
        exp.category === 'Diesel'
          ? exp.ratePerLitre !== null
            ? exp.ratePerLitre
            : exp.litres && exp.litres > 0
            ? (exp.amount / exp.litres).toFixed(2)
            : ''
          : '';
      return [
        escapeCsvField(exp.date),
        escapeCsvField(exp.vehicleNo),
        escapeCsvField(exp.category),
        escapeCsvField(exp.category === 'Diesel' && exp.litres !== null ? exp.litres : ''),
        escapeCsvField(effectiveRate),
        escapeCsvField(exp.amount.toFixed(2)),
        escapeCsvField(exp.paymentMode),
        escapeCsvField(exp.pumpOrVendor),
        escapeCsvField(exp.notes),
      ].join(',');
    });

    // Add UTF-8 BOM for proper Excel compatibility
    const csvContent = `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const periodSuffix = monthFilter === 'all' ? 'All_Time' : monthFilter;
    link.href = url;
    link.download = `Aarambh_Expenses_${periodSuffix}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const filteredTotal = useMemo(
    () => filteredExpenses.reduce((sum, exp) => sum + (Number(exp.amount) || 0), 0),
    [filteredExpenses]
  );

  return (
    <div className="space-y-3 md:space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-3xl font-black text-gray-900 tracking-tighter">
            Diesel &amp; Expenses
          </h1>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mt-0.5">
            Fuel &amp; Fleet Expense Ledger
          </p>
        </div>

        <div className="flex items-center gap-2 md:gap-2.5 w-full lg:w-auto">
          {/* Month / All-Time Selector */}
          <div className="relative flex items-center flex-1 min-w-0 sm:flex-none">
            <Calendar
              size={13}
              className="absolute left-2.5 md:left-3 text-gray-400 pointer-events-none"
            />
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              aria-label="Filter by month"
              className="w-full sm:w-auto bg-white border border-gray-200 text-gray-800 rounded-xl py-2 md:py-2.5 pl-7 md:pl-9 pr-6 md:pr-8 text-xs font-semibold md:font-bold shadow-sm hover:border-gray-300 focus:outline-none focus:ring-2 focus:ring-black/10 transition-all cursor-pointer truncate"
            >
              <option value="all">All Time</option>
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>
          </div>

          {/* Export CSV */}
          <button
            onClick={handleExportCSV}
            disabled={filteredExpenses.length === 0}
            className="bg-white text-gray-700 border border-gray-200 hover:bg-gray-50 rounded-xl py-2 md:py-2.5 px-2.5 md:px-4 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-sm transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download size={14} className="md:w-[15px] md:h-[15px]" />
            <span className="hidden sm:inline">Export CSV</span>
            <span className="sm:hidden">CSV</span>
          </button>

          {/* Primary CTA */}
          <button
            onClick={openAddModal}
            className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2 md:py-2.5 px-3 md:px-5 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-md md:shadow-xl shadow-zinc-200 transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} className="md:w-4 md:h-4" />
            <span>Add Expense</span>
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
            Total
          </p>
          <p className="text-xs sm:text-sm font-bold text-gray-900 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.totalSpend)}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Diesel
          </p>
          <p className="text-xs sm:text-sm font-bold text-amber-700 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.dieselSpend)}
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-sm text-center min-w-0">
          <p className="text-[9px] uppercase tracking-wider text-slate-500 font-medium truncate">
            Maint.
          </p>
          <p className="text-xs sm:text-sm font-bold text-blue-700 tabular-nums mt-0.5 truncate">
            {formatCurrency(summary.maintenanceSpend)}
          </p>
        </div>
      </div>

      {/* Live Summary Cards (Desktop) */}
      <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-6">
        {/* 1. Total Expenses */}
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-zinc-100 text-zinc-800 rounded-lg flex items-center justify-center">
              <Wallet className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Total Expenses
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.totalSpend)}
            </p>
            <p className="text-[10px] font-medium text-gray-400 mt-0.5 md:mt-1 tabular-nums">
              {summary.totalCount} {summary.totalCount === 1 ? 'entry' : 'entries'}
            </p>
          </div>
        </div>

        {/* 2. Total Diesel Spend */}
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center">
              <Fuel className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Diesel Spend
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.dieselSpend)}
            </p>
            <p className="text-[10px] font-semibold text-amber-700 mt-0.5 md:mt-1 tabular-nums">
              {summary.dieselLitres > 0
                ? `${summary.dieselLitres.toLocaleString('en-IN', {
                    maximumFractionDigits: 2,
                  })} L filled`
                : '0 L logged'}
            </p>
          </div>
        </div>

        {/* 3. Total Maintenance & Spares */}
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
              <Wrench className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Maint. &amp; Spares
            </p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums truncate">
              {formatCurrency(summary.maintenanceSpend)}
            </p>
            <p className="text-[10px] font-medium text-gray-400 mt-0.5 md:mt-1 tabular-nums truncate">
              Repair, Spares &amp; Tyre · {summary.maintenanceCount}
            </p>
          </div>
        </div>

        {/* 4. Top Spending Vehicle */}
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2 md:mb-3">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-purple-50 text-purple-600 rounded-lg flex items-center justify-center">
              <Truck className="w-4 h-4 md:w-[18px] md:h-[18px]" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">
              Top Vehicle
            </p>
            <p
              className="text-sm md:text-xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 truncate"
              title={summary.topVehicle?.vehicleNo || 'No vehicle logged'}
            >
              {summary.topVehicle ? summary.topVehicle.vehicleNo : '—'}
            </p>
            <p className="text-[10px] font-semibold text-purple-700 mt-0.5 md:mt-1 tabular-nums truncate">
              {summary.topVehicle
                ? `${formatCurrency(summary.topVehicle.total)} total`
                : 'No vehicle spend yet'}
            </p>
          </div>
        </div>
      </div>

      {/* Expense Ledger Card */}
      <div className="bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm overflow-hidden">
        {/* Filter & Search Toolbar */}
        <div className="p-3 md:p-6 border-b border-gray-100 space-y-2.5 md:space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-3">
            <div className="flex items-center justify-between md:justify-start gap-2 md:gap-3">
              <h2 className="text-sm md:text-lg font-bold text-gray-800 whitespace-nowrap">
                Expense Ledger
              </h2>
              <span className="text-[11px] md:text-xs font-semibold text-gray-400 tabular-nums whitespace-nowrap">
                {filteredExpenses.length}{' '}
                {filteredExpenses.length === 1 ? 'record' : 'records'} ·{' '}
                {formatCurrency(filteredTotal)}
              </span>
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto">
              {/* Search */}
              <div className="relative flex-1 min-w-0 md:w-64">
                <Search
                  className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 text-gray-400"
                  size={13}
                />
                <input
                  type="text"
                  placeholder="Search vehicle, vendor, notes..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg md:rounded-xl py-1.5 md:py-2 pl-8 md:pl-9 pr-3 md:pr-4 text-xs focus:ring-2 focus:ring-black/10 focus:bg-white transition-all outline-none"
                />
              </div>

              {/* Payment Mode Filter */}
              <div className="relative flex items-center shrink-0">
                <Filter
                  size={12}
                  className="absolute left-2.5 md:left-3 text-gray-400 pointer-events-none"
                />
                <select
                  value={paymentFilter}
                  onChange={(e) =>
                    setPaymentFilter(e.target.value as ExpensePaymentMode | 'All')
                  }
                  aria-label="Filter by payment mode"
                  className="bg-gray-50 border border-gray-200 text-gray-700 rounded-lg md:rounded-xl py-1.5 md:py-2 pl-7 md:pl-8 pr-6 md:pr-7 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-black/10 cursor-pointer"
                >
                  <option value="All">All Modes</option>
                  {PAYMENT_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>

              {hasActiveFilters && (
                <button
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 text-[11px] md:text-xs font-bold text-gray-500 hover:text-gray-900 px-2 md:px-3 py-1.5 md:py-2 rounded-lg md:rounded-xl hover:bg-gray-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw size={12} />
                  <span className="hidden sm:inline">Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Bar */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(['All', ...CATEGORIES] as const).map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 md:px-3 py-1 md:py-1.5 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-zinc-900 text-white shadow-sm'
                      : 'bg-gray-50 text-gray-600 hover:bg-gray-100 hover:text-gray-900 border border-gray-100'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Loading State */}
        {isLoading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-12 bg-gray-100 rounded-xl animate-pulse"
              />
            ))}
          </div>
        ) : filteredExpenses.length === 0 ? (
          /* Empty State */
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
            <div className="w-14 h-14 bg-gray-50 border border-gray-100 rounded-2xl flex items-center justify-center mb-4 text-gray-400">
              <Fuel size={26} />
            </div>
            <h3 className="text-sm font-black text-gray-800">
              {hasActiveFilters
                ? 'No expenses match your filters'
                : 'No expenses logged yet'}
            </h3>
            <p className="text-xs text-gray-400 mt-1.5 max-w-sm">
              {hasActiveFilters
                ? 'Try switching the month, category, payment mode, or search query to view other records.'
                : 'Track diesel fills, vehicle repairs, tyres, tolls, and site costs to see where every rupee goes.'}
            </p>
            <div className="mt-5 flex items-center gap-2.5">
              {hasActiveFilters && (
                <button
                  onClick={resetFilters}
                  className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-4 text-xs font-bold transition-all cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
              <button
                onClick={openAddModal}
                className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-5 text-xs font-bold inline-flex items-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <Plus size={15} />
                {expenses.length === 0 ? 'Log First Expense' : 'Add Expense'}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50/70 text-[10px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100">
                    <th className="px-6 py-3.5 whitespace-nowrap">Date</th>
                    <th className="px-6 py-3.5 whitespace-nowrap">Vehicle No</th>
                    <th className="px-6 py-3.5 whitespace-nowrap">Category</th>
                    <th className="px-6 py-3.5">Details</th>
                    <th className="px-6 py-3.5 whitespace-nowrap">Payment Mode</th>
                    <th className="px-6 py-3.5 text-right whitespace-nowrap">
                      Amount
                    </th>
                    <th className="px-6 py-3.5 text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filteredExpenses.map((exp) => {
                    const effectiveRate =
                      exp.category === 'Diesel' &&
                      exp.litres &&
                      exp.litres > 0
                        ? exp.ratePerLitre !== null
                          ? exp.ratePerLitre
                          : exp.amount / exp.litres
                        : null;

                    return (
                      <tr
                        key={exp.id}
                        className="group hover:bg-gray-50/70 transition-colors"
                      >
                        <td className="px-6 py-4 text-xs font-medium text-gray-600 tabular-nums whitespace-nowrap align-middle">
                          {formatDateLabel(exp.date)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap align-middle">
                          {exp.vehicleNo ? (
                            <span className="text-xs font-bold text-gray-900">
                              {exp.vehicleNo}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap align-middle">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap ${CATEGORY_BADGE_STYLES[exp.category]}`}
                          >
                            {exp.category}
                          </span>
                        </td>
                        <td className="px-6 py-4 align-middle max-w-xs">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              {exp.category === 'Diesel' &&
                                exp.litres !== null && (
                                  <span className="font-bold text-amber-800 tabular-nums">
                                    {exp.litres.toLocaleString('en-IN', {
                                      maximumFractionDigits: 2,
                                    })}{' '}
                                    L
                                    {effectiveRate !== null
                                      ? ` @ ₹${effectiveRate.toFixed(2)}/L`
                                      : ''}
                                  </span>
                                )}
                              {exp.category === 'Diesel' &&
                                exp.litres !== null &&
                                exp.pumpOrVendor && (
                                  <span className="text-gray-300">·</span>
                                )}
                              {exp.pumpOrVendor && (
                                <span className="font-semibold text-gray-700">
                                  {exp.pumpOrVendor}
                                </span>
                              )}
                            </div>
                            {exp.notes && (
                              <p className="text-[11px] text-gray-500 line-clamp-2">
                                {exp.notes}
                              </p>
                            )}
                            {!(exp.category === 'Diesel' && exp.litres !== null) &&
                              !exp.pumpOrVendor &&
                              !exp.notes && (
                                <span className="text-xs text-gray-300">—</span>
                              )}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-xs font-medium text-gray-600 whitespace-nowrap align-middle">
                          {exp.paymentMode}
                        </td>
                        <td className="px-6 py-4 text-right whitespace-nowrap align-middle">
                          <span className="text-sm font-black text-gray-900 tabular-nums">
                            {formatCurrency(exp.amount)}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right whitespace-nowrap align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              onClick={() => openEditModal(exp)}
                              className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
                              title="Edit expense"
                            >
                              <Edit2 size={15} />
                            </button>
                            <button
                              onClick={() => setExpenseToDelete(exp)}
                              className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
                              title="Delete expense"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Compact 2-Line Ledger List */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredExpenses.map((exp) => {
                const detailParts: string[] = [
                  exp.vehicleNo || exp.pumpOrVendor || 'General Expense',
                ];
                if (exp.category === 'Diesel' && exp.litres !== null && exp.litres > 0) {
                  detailParts.push(
                    `${exp.litres.toLocaleString('en-IN', {
                      maximumFractionDigits: 2,
                    })}L`
                  );
                }
                detailParts.push(exp.paymentMode);

                return (
                  <div key={exp.id} className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${CATEGORY_BADGE_STYLES[exp.category]}`}
                        >
                          {exp.category}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                          {formatDateLabel(exp.date)}
                        </span>
                      </div>
                      <span className="text-sm font-bold text-slate-900 tabular-nums shrink-0">
                        {formatCurrency(exp.amount)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-1">
                      <p className="text-xs text-slate-600 truncate min-w-0">
                        {detailParts.join(' · ')}
                      </p>
                      <div className="flex items-center gap-0.5 shrink-0 -mr-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(exp)}
                          aria-label="Edit expense"
                          title="Edit expense"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpenseToDelete(exp)}
                          aria-label="Delete expense"
                          title="Delete expense"
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Expense Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)]">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !isSaving && closeModal()}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            />

            <motion.div
              initial={{ opacity: 0, y: 24, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.98 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="expense-modal-title"
              className="relative z-10 w-full max-w-lg max-h-[85dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-xl border border-gray-100"
            >
              {/* Modal Header */}
              <div className="shrink-0 flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 bg-white">
                <div className="min-w-0 pr-2">
                  <h3
                    id="expense-modal-title"
                    className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate"
                  >
                    {editingExpense ? 'Edit Expense' : 'Add Expense'}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {editingExpense
                      ? 'Changes will overwrite the existing entry.'
                      : 'Record diesel, repair, tyre, toll, or site spend.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isSaving}
                  aria-label="Close dialog"
                  className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>

              {/* Modal Form */}
              <form
                onSubmit={handleSaveExpense}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4 overscroll-contain">
                {formError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-4 py-2.5 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Date & Vehicle No */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.date}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, date: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Vehicle No
                    </label>
                    <input
                      type="text"
                      list="expense-vehicle-suggestions"
                      maxLength={50}
                      placeholder="e.g. MH-12-XX-1234"
                      value={form.vehicleNo}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, vehicleNo: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                    />
                    <datalist id="expense-vehicle-suggestions">
                      {vehicleSuggestions.map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {/* Category Selector */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Category *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {CATEGORIES.map((cat) => {
                      const active = form.category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              category: cat,
                              litres: cat === 'Diesel' ? prev.litres : '',
                              ratePerLitre:
                                cat === 'Diesel' ? prev.ratePerLitre : '',
                            }))
                          }
                          className={`py-2 px-2 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                            active
                              ? 'bg-zinc-900 text-white border-zinc-900 shadow-sm'
                              : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Smart Diesel Fields */}
                <AnimatePresence initial={false}>
                  {form.category === 'Diesel' && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden"
                    >
                      <div className="bg-amber-50/60 border border-amber-200/70 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
                            <Fuel size={13} />
                            Diesel Details
                          </span>
                          {impliedRatePerLitre !== null && (
                            <span className="text-[11px] font-bold text-amber-900 tabular-nums">
                              Implied rate: ₹{impliedRatePerLitre.toFixed(2)} / L
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[10px] font-bold text-amber-900/70 uppercase tracking-wider mb-1">
                              Litres
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="100000"
                              placeholder="e.g. 50"
                              value={form.litres}
                              onChange={(e) => handleLitresChange(e.target.value)}
                              className="w-full bg-white border border-amber-200 rounded-xl py-2 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-amber-900/70 uppercase tracking-wider mb-1">
                              Rate / L (₹)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              max="10000"
                              placeholder="Optional"
                              value={form.ratePerLitre}
                              onChange={(e) => handleRateChange(e.target.value)}
                              className="w-full bg-white border border-amber-200 rounded-xl py-2 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 tabular-nums"
                            />
                          </div>
                        </div>
                        <p className="text-[10px] text-amber-800/80">
                          Enter Litres and Rate/L to auto-fill Amount, or enter
                          Litres and Amount to see the implied rate per litre.
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Amount & Payment Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Amount (₹) *
                    </label>
                    <input
                      ref={amountInputRef}
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="100000000"
                      required
                      placeholder="0.00"
                      value={form.amount}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, amount: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-sm font-black text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Payment Mode *
                    </label>
                    <select
                      value={form.paymentMode}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          paymentMode: e.target.value as ExpensePaymentMode,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all cursor-pointer"
                    >
                      {PAYMENT_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Pump / Vendor */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    {form.category === 'Diesel'
                      ? 'Petrol Pump / Station'
                      : 'Vendor / Shop / Payee'}
                  </label>
                  <input
                    type="text"
                    list="expense-vendor-suggestions"
                    maxLength={150}
                    placeholder={
                      form.category === 'Diesel'
                        ? 'e.g. HP Pump Kondhwa'
                        : 'e.g. Shree Auto Spares'
                    }
                    value={form.pumpOrVendor}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        pumpOrVendor: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                  <datalist id="expense-vendor-suggestions">
                    {vendorSuggestions.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </div>

                {/* Notes */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    placeholder="Site name, bill/slip number, or details..."
                    value={form.notes}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all resize-none"
                  />
                </div>

                </div>

                {/* Sticky Modal Footer */}
                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 sm:px-6 sm:py-3.5 border-t border-slate-100 bg-white">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={isSaving}
                    className="bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl py-2.5 px-5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-6 text-xs font-black shadow-lg shadow-zinc-200 transition-all active:scale-95 cursor-pointer disabled:opacity-50 flex items-center gap-2"
                  >
                    {isSaving && (
                      <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    )}
                    {editingExpense ? 'Save Changes' : 'Save Expense'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      {expenseToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">
                Confirm Delete
              </h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Delete this{' '}
                <span className="font-bold text-gray-800">
                  {expenseToDelete.category}
                </span>{' '}
                entry of{' '}
                <span className="font-bold text-gray-800 tabular-nums">
                  {formatCurrency(expenseToDelete.amount)}
                </span>
                ? This cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                onClick={() => setExpenseToDelete(null)}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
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
