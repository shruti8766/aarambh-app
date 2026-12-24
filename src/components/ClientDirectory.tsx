import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Search,
  Briefcase,
  User,
  Phone,
  MapPin,
  Copy,
  Check,
  Download,
  Edit2,
  Trash2,
  X,
  AlertCircle,
  MessageCircle,
  FileCheck2,
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { motion, AnimatePresence } from 'motion/react';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAppData } from '../context/AppDataContext';
import {
  buildFirestoreErrorInfo,
  OperationType,
} from '../lib/firestoreErrorHandler';
import { Client } from '../types';
import { useBackLayer } from '../lib/backButton';

const CLIENTS_COLLECTION = 'clients';
const CLIENTS_STORAGE_KEY = 'aarambh_infra_clients';

const getTodayISO = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(now.getDate()).padStart(2, '0')}`;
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

const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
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

const normalizeClient = (raw: any, fallbackId?: string): Client => ({
  id: String(raw?.id || fallbackId || uuidv4()).slice(0, 128),
  companyName:
    typeof raw?.companyName === 'string' ? raw.companyName.slice(0, 160) : '',
  contactPerson:
    typeof raw?.contactPerson === 'string'
      ? raw.contactPerson.slice(0, 120)
      : '',
  phone: typeof raw?.phone === 'string' ? raw.phone.slice(0, 25) : '',
  siteLocation:
    typeof raw?.siteLocation === 'string' ? raw.siteLocation.slice(0, 160) : '',
  gstin:
    typeof raw?.gstin === 'string'
      ? raw.gstin.toUpperCase().slice(0, 20)
      : '',
  state:
    typeof raw?.state === 'string' && raw.state.trim()
      ? raw.state.slice(0, 60)
      : 'Maharashtra',
  stateCode:
    typeof raw?.stateCode === 'string' && raw.stateCode.trim()
      ? raw.stateCode.slice(0, 10)
      : '27',
  address: typeof raw?.address === 'string' ? raw.address.slice(0, 400) : '',
  notes: typeof raw?.notes === 'string' ? raw.notes.slice(0, 500) : '',
  createdAt: normalizeCreatedAt(raw?.createdAt),
  ...(typeof raw?.updatedAt === 'string'
    ? { updatedAt: raw.updatedAt.slice(0, 64) }
    : {}),
});

const loadLocalClients = (): Client[] => {
  try {
    const raw = localStorage.getItem(CLIENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((item) => normalizeClient(item))
      : [];
  } catch {
    return [];
  }
};

const saveLocalClients = (items: Client[]): void => {
  try {
    localStorage.setItem(CLIENTS_STORAGE_KEY, JSON.stringify(items));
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

interface ClientFormState {
  companyName: string;
  contactPerson: string;
  phone: string;
  siteLocation: string;
  gstin: string;
  state: string;
  stateCode: string;
  address: string;
  notes: string;
}

const createEmptyClientForm = (): ClientFormState => ({
  companyName: '',
  contactPerson: '',
  phone: '',
  siteLocation: '',
  gstin: '',
  state: 'Maharashtra',
  stateCode: '27',
  address: '',
  notes: '',
});

export function ClientDirectory() {
  const { clientsRaw, setClientsRaw, syncErrors, markCollectionSynced } = useAppData();
  const clients = useMemo(() => {
    const list = clientsRaw.map((raw) => normalizeClient(raw, raw?.id));
    list.sort((a, b) => a.companyName.localeCompare(b.companyName));
    return list;
  }, [clientsRaw]);
  const setClients = setClientsRaw;
  const isLoading = false;
  const [localSyncNotice, setLocalSyncNotice] = useState<string | null>(null);
  const syncNotice = localSyncNotice ?? syncErrors.clients ?? null;
  const setSyncNotice = (msg: string | null) => {
    setLocalSyncNotice(msg);
    markCollectionSynced('clients', msg === null, msg || undefined);
  };
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Copy feedback states
  const [copiedGstinId, setCopiedGstinId] = useState<string | null>(null);
  const [copiedDetailsId, setCopiedDetailsId] = useState<string | null>(null);

  // Add / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [form, setForm] = useState<ClientFormState>(createEmptyClientForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Delete confirmation modal
  const [clientToDelete, setClientToDelete] = useState<Client | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);


  // Close overlays with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (clientToDelete && !isDeleting) setClientToDelete(null);
      else if (isModalOpen && !isSaving) closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clientToDelete, isDeleting, isModalOpen, isSaving]);

  // Close overlays via browser/Android Back button
  useBackLayer(isModalOpen, () => {
    if (!isSaving) closeModal();
  });
  useBackLayer(clientToDelete !== null, () => {
    if (!isDeleting) setClientToDelete(null);
  });

  const filteredClients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) => {
      const hay = [
        c.companyName,
        c.contactPerson,
        c.phone,
        c.gstin,
        c.siteLocation,
        c.address,
        c.notes,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [clients, searchQuery]);

  const openAddModal = () => {
    setEditingClient(null);
    setForm(createEmptyClientForm());
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (client: Client) => {
    setEditingClient(client);
    setForm({
      companyName: client.companyName,
      contactPerson: client.contactPerson,
      phone: client.phone,
      siteLocation: client.siteLocation,
      gstin: client.gstin,
      state: client.state || 'Maharashtra',
      stateCode: client.stateCode || '27',
      address: client.address,
      notes: client.notes,
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingClient(null);
    setFormError(null);
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedCompany = form.companyName.trim();
    if (!trimmedCompany) {
      setFormError('Please enter the company name.');
      return;
    }

    const id = editingClient ? editingClient.id : uuidv4();
    const nowIso = new Date().toISOString();

    const payload: Client = {
      id,
      companyName: trimmedCompany.slice(0, 160),
      contactPerson: form.contactPerson.trim().slice(0, 120),
      phone: form.phone.trim().slice(0, 25),
      siteLocation: form.siteLocation.trim().slice(0, 160),
      gstin: form.gstin.trim().toUpperCase().slice(0, 20),
      state: form.state.trim().slice(0, 60) || 'Maharashtra',
      stateCode: form.stateCode.trim().slice(0, 10) || '27',
      address: form.address.trim().slice(0, 400),
      notes: form.notes.trim().slice(0, 500),
      createdAt: editingClient ? editingClient.createdAt : nowIso,
      ...(editingClient ? { updatedAt: nowIso } : {}),
    };

    setIsSaving(true);

    const nextLocal = editingClient
      ? clients.map((c) => (c.id === id ? payload : c))
      : [...clients, payload];
    nextLocal.sort((a, b) => a.companyName.localeCompare(b.companyName));
    setClients(nextLocal);
    saveLocalClients(nextLocal);

    try {
      await setDoc(doc(db, CLIENTS_COLLECTION, id), payload, { merge: true });
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        editingClient ? OperationType.UPDATE : OperationType.CREATE,
        `${CLIENTS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Saved locally on this device. Cloud sync failed.');
    } finally {
      setIsSaving(false);
      closeModal();
    }
  };

  const confirmDeleteClient = async () => {
    if (!clientToDelete) return;
    setIsDeleting(true);
    const id = clientToDelete.id;

    const nextLocal = clients.filter((c) => c.id !== id);
    setClients(nextLocal);
    saveLocalClients(nextLocal);

    try {
      await deleteDoc(doc(db, CLIENTS_COLLECTION, id));
      setSyncNotice(null);
    } catch (error) {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.DELETE,
        `${CLIENTS_COLLECTION}/${id}`
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      setSyncNotice('Removed locally. Could not sync deletion to cloud.');
    } finally {
      setIsDeleting(false);
      setClientToDelete(null);
    }
  };

  const handleCopyGstin = async (client: Client) => {
    if (!client.gstin) return;
    const ok = await copyTextToClipboard(client.gstin);
    if (ok) {
      setCopiedGstinId(client.id);
      setTimeout(() => {
        setCopiedGstinId((prev) => (prev === client.id ? null : prev));
      }, 1800);
    }
  };

  const handleCopyDetails = async (client: Client) => {
    const lines = [client.companyName];
    if (client.address) lines.push(`Address: ${client.address}`);
    if (client.gstin) lines.push(`GSTIN: ${client.gstin}`);
    if (client.state || client.stateCode) {
      lines.push(
        `State: ${client.state || 'Maharashtra'}${
          client.stateCode ? ` (Code: ${client.stateCode})` : ''
        }`
      );
    }
    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) {
      setCopiedDetailsId(client.id);
      setTimeout(() => {
        setCopiedDetailsId((prev) => (prev === client.id ? null : prev));
      }, 1800);
    }
  };

  const handleExportCSV = () => {
    if (clients.length === 0) return;
    const headers = [
      'Company Name',
      'Contact Person',
      'Phone',
      'Site Location',
      'GSTIN',
      'State',
      'State Code',
      'Address',
      'Notes',
    ];

    const rows = clients.map((c) =>
      [
        escapeCsvField(c.companyName),
        escapeCsvField(c.contactPerson),
        escapeCsvField(c.phone),
        escapeCsvField(c.siteLocation),
        escapeCsvField(c.gstin),
        escapeCsvField(c.state),
        escapeCsvField(c.stateCode),
        escapeCsvField(c.address),
        escapeCsvField(c.notes),
      ].join(',')
    );

    const csvContent = `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Aarambh_Clients_${getTodayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3 md:space-y-6">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 md:gap-4">
        <div className="hidden md:block">
          <h1 className="text-3xl font-black text-gray-900 tracking-tighter">
            Clients
          </h1>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mt-0.5">
            Client Directory &amp; GST Billing Profiles
          </p>
        </div>

        <div className="flex items-center gap-2 md:gap-2.5 w-full lg:w-auto">
          {/* Search Bar */}
          <div className="relative flex-1 min-w-0 sm:w-72">
            <Search
              className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 text-gray-400"
              size={13}
            />
            <input
              type="text"
              placeholder="Search company, GSTIN, site..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white border border-gray-200 rounded-lg md:rounded-xl py-1.5 md:py-2.5 pl-8 md:pl-9 pr-3 md:pr-4 text-xs shadow-sm focus:ring-2 focus:ring-black/10 transition-all outline-none"
            />
          </div>

          {/* Add Client CTA */}
          <button
            onClick={openAddModal}
            className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2 md:py-2.5 px-3 md:px-5 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-md md:shadow-xl shadow-zinc-200 transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} className="md:w-4 md:h-4" />
            Add Client
          </button>
        </div>
      </div>

      {/* Sync / Offline Notice */}
      {syncNotice && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 md:px-4 py-2.5 md:py-3 flex items-center gap-2 text-xs font-semibold text-amber-800">
          <AlertCircle size={15} className="shrink-0 text-amber-600" />
          <span>{syncNotice}</span>
        </div>
      )}

      {/* Live Summary Bar */}
      <div className="bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm px-3 md:px-5 py-3 md:py-4 flex items-center justify-between gap-2.5 md:gap-3">
        <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
          <div className="w-8 h-8 md:w-auto md:h-auto md:p-2.5 bg-zinc-100 text-zinc-800 rounded-lg md:rounded-xl flex items-center justify-center shrink-0">
            <Briefcase className="w-4 h-4 md:w-[18px] md:h-[18px]" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide md:tracking-widest leading-tight">
              Total Saved Clients
            </p>
            <p className="text-base md:text-xl font-bold md:font-black text-gray-900 leading-tight tabular-nums">
              {clients.length}
              {searchQuery.trim() && (
                <span className="text-[11px] md:text-xs font-semibold text-gray-400 ml-1.5 md:ml-2">
                  ({filteredClients.length} matching)
                </span>
              )}
            </p>
          </div>
        </div>

        <button
          onClick={handleExportCSV}
          disabled={clients.length === 0}
          className="bg-white text-gray-700 border border-gray-200 hover:bg-gray-50 rounded-xl py-2 md:py-2.5 px-2.5 md:px-4 flex items-center justify-center gap-1.5 md:gap-2 font-semibold md:font-bold text-xs shadow-sm transition-all active:scale-95 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Download size={14} className="md:w-[15px] md:h-[15px]" />
          <span className="hidden sm:inline">Export Clients CSV</span>
          <span className="sm:hidden">CSV</span>
        </button>
      </div>

      {/* Client Cards Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-56 bg-white border border-gray-100 rounded-2xl p-5 animate-pulse"
            />
          ))}
        </div>
      ) : filteredClients.length === 0 ? (
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm flex flex-col items-center justify-center py-16 px-6 text-center">
          <div className="w-14 h-14 bg-gray-50 border border-gray-100 rounded-2xl flex items-center justify-center mb-4 text-gray-400">
            <Briefcase size={26} />
          </div>
          <h3 className="text-sm font-black text-gray-800">
            {clients.length === 0
              ? 'No clients saved yet'
              : 'No clients match your search'}
          </h3>
          <p className="text-xs text-gray-400 mt-1.5 max-w-sm">
            {clients.length === 0
              ? 'Store client billing details, GSTIN, site locations, and rate notes for one-click copying into invoices and WhatsApp.'
              : 'Try searching a different company name, contact person, GSTIN, phone, or site location.'}
          </p>
          <button
            onClick={openAddModal}
            className="mt-5 bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 px-5 text-xs font-bold inline-flex items-center gap-2 shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            <Plus size={15} />
            {clients.length === 0 ? 'Add First Client' : 'Add Client'}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 md:gap-6">
          {filteredClients.map((client) => {
            const telHref = getTelHref(client.phone);
            const waHref = getWhatsAppHref(client.phone);
            const isGstinCopied = copiedGstinId === client.id;
            const isDetailsCopied = copiedDetailsId === client.id;

            return (
              <div
                key={client.id}
                className="bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm p-3.5 md:p-5 flex flex-col justify-between gap-3 md:gap-4 hover:shadow-md transition-shadow"
              >
                {/* Header */}
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-black text-gray-900 tracking-tight truncate">
                        {client.companyName}
                      </h3>
                      {client.contactPerson && (
                        <p className="text-xs font-medium text-gray-500 mt-0.5 flex items-center gap-1.5 truncate">
                          <User size={12} className="text-gray-400 shrink-0" />
                          {client.contactPerson}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => openEditModal(client)}
                        className="p-2 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                        title="Edit client"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={() => setClientToDelete(client)}
                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete client"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Site Location & GSTIN */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {client.siteLocation && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200/80 max-w-full">
                        <MapPin size={10} className="shrink-0" />
                        <span className="truncate">{client.siteLocation}</span>
                      </span>
                    )}

                    {client.gstin && (
                      <button
                        type="button"
                        onClick={() => handleCopyGstin(client)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200/80 transition-colors cursor-pointer tabular-nums"
                        title="Click to copy GSTIN"
                      >
                        <FileCheck2 size={10} className="text-gray-500" />
                        <span>{client.gstin}</span>
                        {isGstinCopied ? (
                          <Check size={11} className="text-emerald-600" />
                        ) : (
                          <Copy size={10} className="text-gray-400" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Phone & Address */}
                  <div className="space-y-1.5 text-xs text-gray-600">
                    {client.phone && (
                      <p className="flex items-center gap-1.5 font-semibold text-gray-700 tabular-nums">
                        <Phone size={12} className="text-gray-400 shrink-0" />
                        {client.phone}
                      </p>
                    )}
                    {client.address && (
                      <p className="text-[11px] text-gray-500 line-clamp-2 leading-relaxed">
                        {client.address}
                      </p>
                    )}
                    {client.notes && (
                      <div className="bg-amber-50/60 border border-amber-200/60 rounded-xl px-3 py-2 text-[11px] text-amber-900 line-clamp-2">
                        {client.notes}
                      </div>
                    )}
                  </div>
                </div>

                {/* Quick Action Buttons */}
                <div className="pt-3 border-t border-gray-100 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    {telHref ? (
                      <a
                        href={telHref}
                        className="bg-white border border-gray-200 text-gray-800 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-800 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-h-[38px]"
                      >
                        <Phone size={13} />
                        Call
                      </a>
                    ) : (
                      <span className="bg-gray-50 border border-gray-100 text-gray-300 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-not-allowed whitespace-nowrap min-h-[38px]">
                        <Phone size={13} />
                        Call
                      </span>
                    )}

                    {waHref ? (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="bg-emerald-50 border border-emerald-200/80 text-emerald-800 hover:bg-emerald-100 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap min-h-[38px]"
                      >
                        <MessageCircle size={13} />
                        WhatsApp
                      </a>
                    ) : (
                      <span className="bg-gray-50 border border-gray-100 text-gray-300 rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-not-allowed whitespace-nowrap min-h-[38px]">
                        <MessageCircle size={13} />
                        WhatsApp
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => handleCopyDetails(client)}
                    className={`w-full rounded-xl py-2 px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer min-h-[38px] ${
                      isDetailsCopied
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-black text-white hover:bg-zinc-800 shadow-sm'
                    }`}
                  >
                    {isDetailsCopied ? (
                      <>
                        <Check size={14} />
                        Details Copied!
                      </>
                    ) : (
                      <>
                        <Copy size={13} />
                        Copy Details
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Client Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center p-0 sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)]">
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
              className="relative z-10 w-full max-w-lg max-h-[85dvh] sm:max-h-[90vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-xl border border-gray-100"
            >
              <div className="shrink-0 flex items-center justify-between px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-100 bg-white">
                <div className="min-w-0 pr-2">
                  <h3 className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate">
                    {editingClient ? 'Edit Client' : 'Add Client'}
                  </h3>
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {editingClient
                      ? 'Update billing details and site notes.'
                      : 'Save a client profile for quick invoice copy & WhatsApp.'}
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

              <form
                onSubmit={handleSaveClient}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4 space-y-4 overscroll-contain">
                {formError && (
                  <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl px-4 py-2.5 flex items-center gap-2">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    placeholder="e.g. ABC Infrastructure Pvt Ltd"
                    value={form.companyName}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        companyName: e.target.value,
                      }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Contact Person
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      placeholder="e.g. Rajesh Deshmukh"
                      value={form.contactPerson}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          contactPerson: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      maxLength={25}
                      placeholder="e.g. 9876543210"
                      value={form.phone}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, phone: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      Site Location
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      placeholder="e.g. Hinjewadi Phase 3, Pune"
                      value={form.siteLocation}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          siteLocation: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      GSTIN
                    </label>
                    <input
                      type="text"
                      maxLength={20}
                      placeholder="e.g. 27ABCDE1234F1Z5"
                      value={form.gstin}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          gstin: e.target.value.toUpperCase(),
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all uppercase tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      State
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      placeholder="Maharashtra"
                      value={form.state}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, state: e.target.value }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                      State Code
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      placeholder="27"
                      value={form.stateCode}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          stateCode: e.target.value,
                        }))
                      }
                      className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Billing Address
                  </label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    placeholder="Full registered billing address..."
                    value={form.address}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, address: e.target.value }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all resize-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    placeholder="Agreed day/night rates, payment cycle, billing contact..."
                    value={form.notes}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, notes: e.target.value }))
                    }
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3 text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-black/10 focus:bg-white transition-all resize-none"
                  />
                </div>

                </div>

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
                    {editingClient ? 'Save Changes' : 'Add Client'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      {clientToDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-y-auto shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">
                Delete Client
              </h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Remove{' '}
                <span className="font-bold text-gray-800">
                  {clientToDelete.companyName}
                </span>{' '}
                from your Client Directory? This cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                onClick={() => setClientToDelete(null)}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteClient}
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
