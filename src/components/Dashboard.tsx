import React, { useState, useEffect } from 'react';
import { 
  Plus, 
  FileText, 
  Trash2, 
  Search, 
  LayoutDashboard,
  LayoutGrid,
  TrendingUp,
  Calendar,
  Bell,
  User,
  StickyNote,
  Eye,
  Edit2,
  Download,
  Building2,
  MoreVertical,
  MoreHorizontal,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  Fuel,
  HardHat,
  Briefcase,
  RefreshCw
} from 'lucide-react';
import { Invoice } from '../types';
import { getInvoices, deleteInvoice, calculateInvoiceTotals, parseGstRate, preparePdfClone } from '../utils';
import { format, startOfMonth, isWithinInterval, endOfMonth } from 'date-fns';
import { Notepad } from './Notepad';
import { DieselExpenses } from './DieselExpenses';
import { DriversKharchi } from './DriversKharchi';
import { VendorsPayables } from './VendorsPayables';
import { ClientDirectory } from './ClientDirectory';
import html2pdf from 'html2pdf.js';
import { db } from '../lib/firebase';
import { doc, deleteDoc, updateDoc } from 'firebase/firestore';
import { motion, AnimatePresence } from 'motion/react';
import { useAppData } from '../context/AppDataContext';
import { setBackButtonFallback, useBackLayer } from '../lib/backButton';

export type DashboardTab = 'dashboard' | 'invoices' | 'expenses' | 'workers' | 'vendors' | 'clients' | 'notepad';

interface DashboardProps {
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  onCreate: () => void;
  onEdit: (invoice: Invoice) => void;
}

import { InvoiceTemplate } from './InvoiceTemplate';

import { LOGO_URL, LOGO_MAIN_URL, LOGO_NAME_URL } from '../constants';

export function Dashboard({ activeTab, onTabChange, onCreate, onEdit }: DashboardProps) {
  const setActiveTab = onTabChange;
  const { cloudInvoices, setCloudInvoices, isSyncing, refreshAllData } = useAppData();
  const [invoices, setInvoices] = useState<Invoice[]>(() => getInvoices());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'pending'>('all');
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [invoiceToDelete, setInvoiceToDelete] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [invoiceToDownload, setInvoiceToDownload] = useState<Invoice | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const downloadRef = React.useRef<HTMLDivElement>(null);
  const mainRef = React.useRef<HTMLElement>(null);

  useBackLayer(isMoreMenuOpen, () => setIsMoreMenuOpen(false));
  useBackLayer(invoiceToDelete !== null, () => {
    if (!isDeleting) setInvoiceToDelete(null);
  });

  useEffect(() => {
    return setBackButtonFallback(() => {
      if (activeTab !== 'dashboard') {
        setActiveTab('dashboard');
        return true;
      }
      return false;
    });
  }, [activeTab, setActiveTab]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    mainRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab]);

  const handleDeleteClick = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setInvoiceToDelete(id);
  };

  const confirmDelete = async () => {
    if (!invoiceToDelete) return;
    setIsDeleting(true);
    const id = invoiceToDelete;
    const cloudMatch = cloudInvoices.find(inv => inv.id === id);
    const isCloud = Boolean(cloudMatch);

    // Update React state AND localStorage immediately so deleted cloud invoices never reappear from local cache
    if (isCloud) {
      setCloudInvoices((prev) => prev.filter((inv) => inv.id !== id));
    }
    deleteInvoice(id);
    if (cloudMatch?.invoiceNo) {
      getInvoices()
        .filter((local) => local.invoiceNo === cloudMatch.invoiceNo)
        .forEach((local) => deleteInvoice(local.id));
    }
    setInvoices(getInvoices());

    try {
      if (isCloud) {
        await deleteDoc(doc(db, 'invoices', id));
      }
      setInvoiceToDelete(null);
      setIsDeleting(false);
    } catch (err) {
      console.error('Delete failed', err);
      setInvoiceToDelete(null);
      setIsDeleting(false);
    }
  };

  const cancelDelete = () => {
    setInvoiceToDelete(null);
  };

  const toggleStatus = async (id: string, currentStatus: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';
    const nowMs = Date.now();

    if (!cloudInvoices.some(inv => inv.id === id)) return;

    // Optimistically update React state + localStorage immediately
    setCloudInvoices((prev) =>
      prev.map((inv) =>
        inv.id === id
          ? {
              ...inv,
              status: newStatus,
              updatedAt: nowMs,
              invoiceData: inv.invoiceData ? { ...inv.invoiceData, status: newStatus } : inv.invoiceData,
            }
          : inv
      )
    );

    try {
      await updateDoc(doc(db, 'invoices', id), {
        status: newStatus,
        'invoiceData.status': newStatus,
        updatedAt: nowMs
      });
    } catch (err) {
      console.error('Status update failed', err);
    }
  };

  // Combine both local and cloud invoices for display
  // Using cloud invoices metadata or local invoice objects
  const allDisplayInvoices = [
    ...cloudInvoices.map(inv => {
      const resolvedCgst = parseGstRate(inv.invoiceData?.cgstRate ?? inv.cgstPercent, 9);
      const resolvedSgst = parseGstRate(inv.invoiceData?.sgstRate ?? inv.sgstPercent, 9);
      const originalData: Invoice | null = inv.invoiceData
        ? {
            ...inv.invoiceData,
            id: inv.id,
            cgstRate: resolvedCgst,
            sgstRate: resolvedSgst,
          }
        : null;
      const computedTotal = originalData
        ? calculateInvoiceTotals(
            originalData.workLogs || [],
            resolvedCgst,
            resolvedSgst,
            originalData.additionalBhatta ?? 0
          ).grandTotalRounded
        : Math.round(Number(inv.totalAmount) || 0);
      return {
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        customerName: inv.customerName,
        totalAmount: computedTotal,
        date: inv.date,
        pdfUrl: inv.pdfUrl,
        status: inv.status || 'pending',
        isCloud: true,
        originalData
      };
    }),
    ...invoices.filter(local => !cloudInvoices.some(cloud => cloud.invoiceNo === local.invoiceNo)).map(inv => {
      const resolvedCgst = parseGstRate(inv.cgstRate, 9);
      const resolvedSgst = parseGstRate(inv.sgstRate, 9);
      return {
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        customerName: inv.customer.name,
        totalAmount: calculateInvoiceTotals(
          inv.workLogs || [],
          resolvedCgst,
          resolvedSgst,
          inv.additionalBhatta ?? 0
        ).grandTotalRounded,
        date: inv.date,
        status: (inv as any).status || 'pending',
        pdfUrl: null,
        isCloud: false,
        originalData: { ...inv, cgstRate: resolvedCgst, sgstRate: resolvedSgst }
      };
    })
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const filteredInvoices = allDisplayInvoices.filter(inv => {
    const matchesSearch = inv.invoiceNo.toLowerCase().includes(search.toLowerCase()) ||
                         inv.customerName.toLowerCase().includes(search.toLowerCase());
    
    const matchesStatus = statusFilter === 'all' || inv.status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  const totalRevenue = allDisplayInvoices
    .filter(inv => inv.status === 'paid')
    .reduce((acc, inv) => acc + inv.totalAmount, 0);
  
  const now = new Date();
  const thisMonthRevenue = allDisplayInvoices
    .filter(inv => {
      if (inv.status !== 'paid') return false;
      const invDate = new Date(inv.date);
      return isWithinInterval(invDate, {
        start: startOfMonth(now),
        end: endOfMonth(now)
      });
    })
    .reduce((acc, inv) => acc + inv.totalAmount, 0);

  const sidebarItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'invoices', label: 'Invoices', icon: FileText },
    { id: 'expenses', label: 'Diesel & Expenses', icon: Fuel },
    { id: 'workers', label: 'Drivers & Kharchi', icon: HardHat },
    { id: 'vendors', label: 'Vendors & Payables', icon: Building2 },
    { id: 'clients', label: 'Clients', icon: Briefcase },
    { id: 'notepad', label: 'Notepad', icon: StickyNote },
  ];

  const mobilePrimaryNavItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
    { id: 'invoices', label: 'Invoices', icon: FileText },
    { id: 'expenses', label: 'Diesel', icon: Fuel },
    { id: 'workers', label: 'Drivers', icon: HardHat },
  ] as const;

  const mobileMoreNavItems = [
    { id: 'vendors', label: 'Vendors & Payables', icon: Building2 },
    { id: 'clients', label: 'Clients', icon: Briefcase },
    { id: 'notepad', label: 'Personal Notepad', icon: StickyNote },
  ] as const;

  const isMoreTabActive =
    activeTab === 'vendors' || activeTab === 'clients' || activeTab === 'notepad';

  const handleDownloadPDF = async (inv: Invoice, e: React.MouseEvent) => {
    e.stopPropagation();
    setInvoiceToDownload(inv);
    setIsDownloading(true);
    
    // Use a timeout to ensure React renders the hidden template
    setTimeout(async () => {
      if (downloadRef.current) {
        try {
          const opt = {
            margin: [0, 0, 0, 0] as [number, number, number, number],
            filename: `Invoice_${inv.invoiceNo || 'Draft'}.pdf`,
            image: { type: 'jpeg' as const, quality: 0.98 },
            html2canvas: { 
              scale: 2, 
              useCORS: true,
              allowTaint: false,
              backgroundColor: '#ffffff',
              logging: false,
              letterRendering: true
            },
            jsPDF: { unit: 'mm' as const, format: 'a4' as const, orientation: 'portrait' as const },
            pagebreak: { mode: 'css', before: ['.pdf-page-2', '.pdf-log-page'] }
          };

          const fileName = `Invoice_${inv.invoiceNo || 'Draft'}.pdf`;
          const { clone, cleanup } = await preparePdfClone(downloadRef.current);
          try {
            const blob: Blob = await html2pdf()
              .set(opt)
              .from(clone)
              .outputPdf('blob');
            const file = new File([blob], fileName, { type: 'application/pdf' });

            if (navigator.canShare && navigator.canShare({ files: [file] })) {
              try {
                await navigator.share({ files: [file], title: fileName });
                setPdfNotice(`Shared ${fileName}`);
                setTimeout(() => setPdfNotice(null), 2800);
              } catch (shareError: any) {
                const msg = String(shareError?.message || shareError || '').toLowerCase();
                if (shareError?.name !== 'AbortError' && !msg.includes('cancel') && !msg.includes('dismiss')) {
                  throw shareError;
                }
              }
            } else if (!/Android/i.test(navigator.userAgent || '')) {
              await html2pdf().set(opt).from(clone).save(fileName);
              setPdfNotice(`Downloaded ${fileName}`);
              setTimeout(() => setPdfNotice(null), 2800);
            } else {
              setPdfNotice('Share/save PDF is unavailable in this view.');
              setTimeout(() => setPdfNotice(null), 4500);
            }
          } finally {
            cleanup();
          }
        } catch (error: any) {
          const reason = error?.message || String(error || 'Unknown PDF error');
          console.error('PDF generation failed:', reason, error);
          setPdfNotice(`PDF error: ${reason}`);
          setTimeout(() => setPdfNotice(null), 5000);
        } finally {
          setIsDownloading(false);
          setInvoiceToDownload(null);
        }
      } else {
        setIsDownloading(false);
        setInvoiceToDownload(null);
      }
    }, 300);
  };

  const renderDashboard = () => (
    <>
      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-2.5 md:gap-6 mb-3 md:mb-8">
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
              <TrendingUp className="w-4 h-4 md:w-5 md:h-5" />
            </div>
            <span className="text-[8px] font-bold text-green-500 bg-green-50 px-1.5 py-0.5 rounded-full hidden sm:inline">LIVE</span>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">Total Revenue</p>
            <p className="text-sm sm:text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 whitespace-nowrap tabular-nums truncate">₹{totalRevenue.toLocaleString('en-IN')}</p>
          </div>
        </div>
        
        <div className="bg-white p-3 md:p-5 rounded-xl md:rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between mb-2">
            <div className="w-8 h-8 md:w-auto md:h-auto md:p-2 bg-purple-50 text-purple-600 rounded-lg flex items-center justify-center">
              <FileText className="w-4 h-4 md:w-5 md:h-5" />
            </div>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] md:text-xs font-semibold text-gray-500 uppercase tracking-wide md:tracking-widest leading-tight">Total Invoices</p>
            <p className="text-base md:text-2xl font-bold md:font-black text-gray-900 mt-0.5 md:mt-1 tabular-nums">{allDisplayInvoices.length}</p>
          </div>
        </div>
      </div>

      {/* Recent Invoices & Reminders */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 md:gap-8 mb-3 md:mb-8 items-start">
        {/* Recent Invoices Table In dashboard */}
        <div className="lg:col-span-2 bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm overflow-hidden h-full">
          <div className="px-3.5 py-3 md:p-5 border-b border-gray-100 flex justify-between items-center">
            <h2 className="text-xs md:text-sm font-black text-gray-800 uppercase tracking-tighter">Recent Invoices</h2>
            <button onClick={() => setActiveTab('invoices')} className="text-blue-600 text-[10px] font-bold hover:underline uppercase">View All</button>
          </div>
          {/* Mobile stacked layout to prevent cut-off totals */}
          <div className="sm:hidden divide-y divide-gray-100">
            {filteredInvoices.slice(0, 5).map((inv) => (
              <div
                key={inv.id}
                onClick={() => inv.originalData && onEdit(inv.originalData)}
                className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-gray-50/70 active:bg-gray-100/70 cursor-pointer transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-gray-900 whitespace-nowrap">
                      {inv.invoiceNo || 'DRAFT'}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
                      {format(new Date(inv.date), 'MMM dd, yyyy')}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-slate-600 truncate mt-0.5">
                    {inv.customerName || 'Unnamed'}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="text-sm font-bold text-gray-900 whitespace-nowrap tabular-nums">
                    ₹{inv.totalAmount.toLocaleString('en-IN')}
                  </span>
                  <button
                    onClick={(e) => toggleStatus(inv.id, inv.status, e)}
                    className={`text-[9px] font-black uppercase px-2 py-0.5 rounded transition-all cursor-pointer whitespace-nowrap ${
                      inv.status === 'paid'
                        ? 'bg-green-100 text-green-700 hover:bg-green-200'
                        : 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200'
                    }`}
                  >
                    {inv.status === 'paid' ? 'Paid' : 'Pending'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-gray-50/50 text-[9px] font-black text-gray-400 uppercase tracking-widest">
                  <th className="px-6 py-4">ID</th>
                  <th className="px-6 py-4">Customer</th>
                  <th className="px-6 py-4">Date</th>
                  <th className="px-6 py-4">Total</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filteredInvoices.slice(0, 5).map((inv) => (
                  <tr key={inv.id} onClick={() => inv.originalData && onEdit(inv.originalData)} className="hover:bg-gray-50/50 cursor-pointer group">
                    <td className="px-6 py-4 text-xs font-bold transition-colors group-hover:text-blue-600 whitespace-nowrap">{inv.invoiceNo || 'DRAFT'}</td>
                    <td className="px-6 py-4">
                      <span className="text-xs font-semibold text-gray-700">{inv.customerName || 'Unnamed'}</span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-[10px] font-medium text-gray-400">{format(new Date(inv.date), 'MMM dd, yyyy')}</span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="text-xs font-bold text-gray-900 tabular-nums">₹{inv.totalAmount.toLocaleString('en-IN')}</span>
                    </td>
                    <td className="px-6 py-4">
                      <button 
                        onClick={(e) => toggleStatus(inv.id, inv.status, e)}
                        className={`text-[9px] font-black uppercase px-2 py-1 rounded transition-all cursor-pointer whitespace-nowrap ${
                          inv.status === 'paid' 
                          ? 'bg-green-100 text-green-700 hover:bg-green-200' 
                          : 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200'
                        }`}
                      >
                        {inv.status === 'paid' ? 'Paid' : 'Pending'}
                      </button>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <ChevronRight size={14} className="text-gray-300 group-hover:text-blue-500 transition-colors inline" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Reminders Card */}
        <div className="bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm overflow-hidden h-full flex flex-col">
          <div className="px-3.5 py-3 md:p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
            <h2 className="text-xs md:text-sm font-black text-gray-800 uppercase tracking-tighter flex items-center gap-1.5 md:gap-2">
              <Bell className="w-3.5 h-3.5 md:w-4 md:h-4 text-amber-500" />
              Unpaid Reminders
            </h2>
            <span className="bg-amber-100 text-amber-700 text-[10px] font-black px-2 py-0.5 rounded-full uppercase">
              {allDisplayInvoices.filter(inv => inv.status === 'pending').length}
            </span>
          </div>
          <div className="p-3 md:p-4 space-y-2 md:space-y-3 overflow-y-auto max-h-[400px] flex-1 custom-scrollbar">
            {allDisplayInvoices.filter(inv => inv.status === 'pending').length > 0 ? (
              allDisplayInvoices.filter(inv => inv.status === 'pending').map((inv) => (
                <div 
                  key={inv.id} 
                  onClick={() => inv.originalData && onEdit(inv.originalData)}
                  className="p-3 bg-amber-50 rounded-xl border border-amber-100 hover:border-amber-200 transition-all cursor-pointer group"
                >
                  <div className="flex justify-between items-start mb-1">
                    <span className="text-[10px] font-black text-amber-700 uppercase tracking-tighter">{inv.invoiceNo || 'DRAFT'}</span>
                    <span className="text-[10px] font-bold text-amber-500">{format(new Date(inv.date), 'MMM dd')}</span>
                  </div>
                  <p className="text-xs font-bold text-gray-900 line-clamp-1">{inv.customerName || 'Unnamed Customer'}</p>
                  <div className="flex justify-between items-center mt-2">
                    <p className="text-[11px] font-black text-gray-900 italic">₹{inv.totalAmount.toLocaleString('en-IN')}</p>
                    <button 
                      onClick={(e) => toggleStatus(inv.id, inv.status, e)}
                      className="text-[8px] font-black uppercase text-amber-700 underline hover:text-amber-900 bg-transparent border-none p-0 cursor-pointer"
                    >
                      Mark Paid
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="w-12 h-12 bg-green-50 rounded-full flex items-center justify-center mb-3">
                  <FileText className="text-green-500" size={24} />
                </div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">All Clear!</p>
                <p className="text-[10px] text-gray-400 font-medium mt-1">No pending payments</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );

  const renderInvoices = () => (
    <div className="bg-white border border-gray-100 rounded-xl md:rounded-2xl shadow-sm overflow-hidden">
      <div className="p-3 md:p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 md:gap-4">
        <h2 className="text-sm md:text-lg font-bold text-gray-800">Invoice Registry</h2>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="flex bg-gray-50 p-0.5 md:p-1 rounded-lg md:rounded-xl border border-gray-100 shrink-0">
            {(['all', 'paid', 'pending'] as const).map((filter) => (
              <button
                key={filter}
                onClick={() => setStatusFilter(filter)}
                className={`px-2.5 md:px-3 py-1 md:py-1.5 rounded-md md:rounded-lg text-[11px] md:text-[10px] font-bold md:font-black uppercase transition-all border-none cursor-pointer ${
                  statusFilter === filter
                    ? 'bg-white text-blue-600 shadow-sm'
                    : 'text-gray-400 hover:text-gray-600 bg-transparent'
                }`}
              >
                {filter}
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-0 sm:w-48">
            <Search className="absolute left-2.5 md:left-3 top-1/2 -translate-y-1/2 text-gray-400" size={13} />
            <input
              type="text"
              placeholder="Search..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-gray-50 border border-gray-100 rounded-lg md:rounded-xl py-1.5 md:py-2 pl-8 md:pl-9 pr-3 md:pr-4 text-xs md:text-[10px] focus:ring-2 focus:ring-blue-500 transition-all outline-none"
            />
          </div>
        </div>
      </div>

      {/* Mobile Compact Stacked Rows (prevents column squishing) */}
      <div className="md:hidden divide-y divide-gray-100">
        {filteredInvoices.map((inv) => (
          <div
            key={inv.id}
            onClick={() => inv.originalData && onEdit(inv.originalData)}
            className="p-3 space-y-2 hover:bg-gray-50/70 active:bg-gray-100/60 transition-colors cursor-pointer"
          >
            {/* Top line: Invoice # + Date on left, Amount on right */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-bold text-gray-900 whitespace-nowrap">
                  {inv.invoiceNo || 'DRAFT'}
                </span>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">
                  {format(new Date(inv.date), 'MMM dd, yyyy')}
                </span>
              </div>
              <span className="text-sm font-bold text-gray-900 whitespace-nowrap tabular-nums shrink-0">
                ₹{inv.totalAmount.toLocaleString('en-IN')}
              </span>
            </div>

            {/* Bottom line: Customer name on left, Status badge + quick actions on right */}
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-600 truncate min-w-0 flex-1">
                {inv.customerName || 'Unnamed'}
              </p>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={(e) => toggleStatus(inv.id, inv.status, e)}
                  className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md transition-all cursor-pointer border-none whitespace-nowrap mr-0.5 ${
                    inv.status === 'paid'
                      ? 'bg-green-50 text-green-600 hover:bg-green-100'
                      : 'bg-amber-50 text-amber-600 hover:bg-amber-100'
                  }`}
                >
                  {inv.status === 'paid' ? 'Paid' : 'Pending'}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    inv.originalData && onEdit(inv.originalData);
                  }}
                  className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                  title="Edit"
                >
                  <Edit2 size={14} />
                </button>
                {inv.pdfUrl ? (
                  <a
                    href={inv.pdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                    title="View Cloud PDF"
                  >
                    <ExternalLink size={14} />
                  </a>
                ) : (
                  <button
                    onClick={(e) => inv.originalData && handleDownloadPDF(inv.originalData, e)}
                    disabled={isDownloading && invoiceToDownload?.id === inv.id}
                    className="p-1.5 text-gray-500 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    title="Generate PDF"
                  >
                    {isDownloading && invoiceToDownload?.id === inv.id ? (
                      <div className="w-3.5 h-3.5 border-2 border-green-200 border-t-green-600 rounded-full animate-spin" />
                    ) : (
                      <Download size={14} />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => handleDeleteClick(inv.id, e)}
                  className="p-2 text-gray-500 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors cursor-pointer flex items-center justify-center"
                  title="Delete"
                  aria-label="Delete invoice"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop Multi-Column Table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="bg-gray-50/50 text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              <th className="px-6 py-4">Invoice #</th>
              <th className="px-6 py-4">Customer</th>
              <th className="px-6 py-4">Date</th>
              <th className="px-6 py-4">Amount</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {filteredInvoices.map((inv) => (
              <tr key={inv.id} className="group hover:bg-gray-50/50 transition-colors">
                <td className="px-6 py-4">
                  <span className="text-xs font-bold text-gray-800">{inv.invoiceNo || 'DRAFT'}</span>
                </td>
                <td className="px-6 py-4">
                  <span className="text-xs font-semibold text-gray-700">{inv.customerName || 'Unnamed'}</span>
                </td>
                <td className="px-6 py-4">
                  <span className="text-[10px] font-medium text-gray-500">{format(new Date(inv.date), 'MMM dd, yyyy')}</span>
                </td>
                <td className="px-6 py-4">
                  <span className="text-xs font-bold text-gray-900">₹{inv.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </td>
                <td className="px-6 py-4">
                  <button 
                    onClick={(e) => toggleStatus(inv.id, inv.status, e)}
                    className={`text-[10px] font-black uppercase px-3 py-1.5 rounded-lg transition-all cursor-pointer border-none ${
                      inv.status === 'paid' 
                      ? 'bg-green-50 text-green-600 hover:bg-green-100' 
                      : 'bg-amber-50 text-amber-600 hover:bg-amber-100'
                    }`}
                  >
                    {inv.status === 'paid' ? 'Paid' : 'Pending'}
                  </button>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-2">
                    <span className={`text-[9px] font-black uppercase px-2 py-1 rounded tracking-tighter ${inv.isCloud ? 'bg-green-50 text-green-600' : 'bg-blue-50 text-blue-600'}`}>
                      {inv.isCloud ? 'Cloud' : 'Local'}
                    </span>
                  </div>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-1">
                    <button 
                      onClick={() => inv.originalData && onEdit(inv.originalData)} 
                      className="p-2.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors flex items-center justify-center min-w-[40px] min-h-[40px]" 
                      title="Edit"
                    >
                      <Edit2 size={16} />
                    </button>
                    
                    {inv.pdfUrl ? (
                      <a 
                        href={inv.pdfUrl} 
                        target="_blank" 
                        rel="noreferrer"
                        className="p-2.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors flex items-center justify-center min-w-[40px] min-h-[40px]"
                        title="View Cloud PDF"
                      >
                        <ExternalLink size={16} />
                      </a>
                    ) : (
                      <button 
                        onClick={(e) => inv.originalData && handleDownloadPDF(inv.originalData, e)} 
                        disabled={isDownloading && invoiceToDownload?.id === inv.id}
                        className="p-2.5 text-gray-500 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors flex items-center justify-center min-w-[40px] min-h-[40px] disabled:opacity-50" 
                        title="Generate PDF"
                      >
                        {isDownloading && invoiceToDownload?.id === inv.id ? (
                          <div className="w-4 h-4 border-2 border-green-200 border-t-green-600 rounded-full animate-spin" />
                        ) : (
                          <Download size={16} />
                        )}
                      </button>
                    )}
                    
                    <button 
                      onClick={(e) => handleDeleteClick(inv.id, e)} 
                      className="p-2.5 text-gray-500 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors flex items-center justify-center min-w-[40px] min-h-[40px]" 
                      title="Delete"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f5f6fa] flex font-sans overflow-hidden">
      {/* Desktop Sidebar (Hidden on Mobile < md) */}
      <motion.aside 
        initial={false}
        animate={{ width: isCollapsed ? 80 : 256 }}
        className="hidden md:block shrink-0 bg-white border-r border-gray-200 relative z-30"
      >
        <div className="h-screen sticky top-0 flex flex-col relative">
          {/* Collapse Toggle Button - Desktop Only */}
          <button 
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="hidden md:flex absolute -right-3 top-20 w-6 h-6 bg-white border border-gray-200 rounded-full items-center justify-center text-gray-400 hover:text-black hover:border-gray-400 transition-all z-10 shadow-sm cursor-pointer"
          >
            {isCollapsed ? <ChevronRight size={12} strokeWidth={3} /> : <ChevronLeft size={12} strokeWidth={3} />}
          </button>

          <div className={`p-6 border-b border-gray-100 flex justify-between items-center ${isCollapsed ? 'justify-center' : ''}`}>
            <div className={`flex items-center gap-3 ${isCollapsed ? 'justify-center' : ''}`}>
              <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center overflow-hidden border border-gray-100 shadow-sm shrink-0">
                <img src={LOGO_URL} alt="Logo" className="w-full h-full object-contain" />
              </div>
              <AnimatePresence>
                {!isCollapsed && (
                  <motion.span 
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.2 }}
                    className="font-bold text-xl tracking-tighter text-gray-800 italic uppercase whitespace-nowrap"
                  >
                    Aarambh
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </div>

          <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
            {sidebarItems.map(item => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`
                  w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all overflow-hidden cursor-pointer
                  ${activeTab === item.id 
                    ? 'bg-zinc-900 text-white shadow-lg shadow-zinc-200' 
                    : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700'}
                  ${isCollapsed ? 'justify-center px-0' : ''}
                `}
                title={isCollapsed ? item.label : ''}
              >
                <item.icon size={20} className="shrink-0" />
                <AnimatePresence>
                  {!isCollapsed && (
                    <motion.span
                      initial={{ opacity: 0, width: 0 }}
                      animate={{ opacity: 1, width: 'auto' }}
                      exit={{ opacity: 0, width: 0 }}
                      transition={{ duration: 0.2 }}
                      className="whitespace-nowrap"
                    >
                      {item.label}
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            ))}
          </nav>

          {/* Subtle Manual Refresh / Sync */}
          <div className="p-4 pt-2 border-t border-gray-100 shrink-0">
            <button
              type="button"
              onClick={() => void refreshAllData(true)}
              disabled={isSyncing}
              title={isCollapsed ? 'Sync Data' : 'Pull fresh data from cloud'}
              className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-semibold text-gray-500 hover:bg-gray-50 hover:text-gray-800 transition-all cursor-pointer disabled:opacity-60 ${
                isCollapsed ? 'justify-center px-0' : ''
              }`}
            >
              <RefreshCw size={16} className={`shrink-0 ${isSyncing ? 'animate-spin text-zinc-900' : ''}`} />
              {!isCollapsed && (
                <span className="whitespace-nowrap">
                  {isSyncing ? 'Syncing...' : 'Refresh / Sync'}
                </span>
              )}
            </button>
          </div>
        </div>
      </motion.aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Top Bar (Desktop Only) */}
        <header className="hidden md:flex h-16 bg-white border-b border-gray-200 px-6 items-center justify-between sticky top-0 z-40 shrink-0">
          <div className="flex items-center gap-4 flex-1 min-w-0">
            {/* Desktop Search */}
            <div className="relative max-w-xs w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                placeholder="Search anything..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full bg-gray-50 border-none rounded-xl py-2 pl-10 pr-4 text-xs focus:ring-2 focus:ring-black/5 transition-all"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-xs font-black text-gray-800 italic uppercase leading-none">Aarambh Infra.</p>
              </div>
              <div className="w-10 h-10 bg-white rounded-xl flex items-center justify-center overflow-hidden border border-gray-200 shadow-sm ring-1 ring-zinc-200">
                <img src={LOGO_URL} alt="Company Logo" className="w-full h-full object-contain" />
              </div>
            </div>
          </div>
        </header>

      <div className="fixed top-0 left-[-2000px] pointer-events-none" 
           aria-hidden="true"
         >
           {invoiceToDownload && (
             <InvoiceTemplate 
               ref={downloadRef}
               invoice={invoiceToDownload}
               isEditable={false}
             />
           )}
         </div>

      {/* Content */}
      <main
        ref={mainRef}
        className="flex-1 px-3 md:px-8 pt-[max(env(safe-area-inset-top),2rem)] md:pt-8 pb-24 md:pb-8 overflow-y-auto overflow-x-hidden w-full relative"
      >
          {/* Split Dual-Logo Top Row (Mobile Only - local /public assets, zero Storage calls) */}
          <div className="flex md:hidden items-center justify-between w-full mb-3 bg-transparent border-0 shadow-none">
            <img
              src={LOGO_MAIN_URL}
              alt="Aarambh Infra Logo"
              className="h-8 w-auto object-contain mix-blend-multiply select-none pointer-events-none"
            />
            <img
              src={LOGO_NAME_URL}
              alt="Aarambh Infra"
              className="h-7 w-auto object-contain mix-blend-multiply select-none pointer-events-none"
            />
          </div>

          {/* Header Title */}
          {activeTab !== 'expenses' && activeTab !== 'workers' && activeTab !== 'vendors' && activeTab !== 'clients' && (
            <div className={`${activeTab === 'notepad' ? 'hidden md:flex' : 'flex'} flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-4 mb-3 md:mb-8`}>
              <div className="hidden md:block">
                <h1 className="text-3xl font-black text-gray-900 tracking-tighter">
                  {activeTab === 'dashboard' ? 'Overview' : activeTab === 'invoices' ? 'Invoice Hub' : 'Personal Notepad'}
                </h1>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2">
                  <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
                  {activeTab === 'dashboard' ? 'Live Business Data' : activeTab === 'invoices' ? 'Billing Management' : 'Secure Storage'}
                </p>
              </div>
              
              {activeTab !== 'notepad' && (
                <button 
                  onClick={onCreate}
                  className="bg-black text-white hover:bg-zinc-800 rounded-xl py-2.5 md:py-3 px-4 md:px-6 flex items-center justify-center gap-2 font-semibold md:font-bold text-sm shadow-md md:shadow-xl shadow-zinc-200 active:scale-95 transition-all cursor-pointer"
                >
                  <Plus size={16} className="md:w-[18px] md:h-[18px]" />
                  Create Invoice
                </button>
              )}
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {activeTab === 'dashboard' && renderDashboard()}
              {activeTab === 'invoices' && renderInvoices()}
              {activeTab === 'expenses' && <DieselExpenses />}
              {activeTab === 'workers' && <DriversKharchi />}
              {activeTab === 'vendors' && <VendorsPayables />}
              {activeTab === 'clients' && <ClientDirectory />}
              {activeTab === 'notepad' && <Notepad />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile "More" Menu Backdrop & Popover Sheet */}
      <AnimatePresence>
        {isMoreMenuOpen && (
          <>
            <motion.div
              key="more-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={() => setIsMoreMenuOpen(false)}
              className="md:hidden fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-[1px]"
              aria-hidden="true"
            />
            <motion.div
              key="more-sheet"
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
              role="menu"
              aria-label="More navigation options"
              className="md:hidden fixed left-3 right-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 bg-white border border-slate-200/80 rounded-2xl shadow-[0_12px_36px_rgba(15,23,42,0.14)] p-2 space-y-1"
            >
              {mobileMoreNavItems.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab(item.id);
                      setIsMoreMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-zinc-900 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-slate-50 active:bg-slate-100'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isActive
                          ? 'bg-white/15 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <item.icon size={17} />
                    </div>
                    <span className="text-sm font-semibold flex-1 truncate">
                      {item.label}
                    </span>
                    <ChevronRight
                      size={16}
                      className={isActive ? 'text-white/70' : 'text-slate-300'}
                    />
                  </button>
                );
              })}

              <div className="pt-1 mt-1 border-t border-slate-100">
                <button
                  type="button"
                  role="menuitem"
                  disabled={isSyncing}
                  onClick={() => {
                    void refreshAllData(true);
                    setIsMoreMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-left text-slate-500 hover:bg-slate-50 active:bg-slate-100 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                    <RefreshCw size={16} className={isSyncing ? 'animate-spin' : ''} />
                  </div>
                  <span className="text-xs font-semibold flex-1 truncate">
                    {isSyncing ? 'Syncing cloud data...' : 'Refresh / Sync Data'}
                  </span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Fixed Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-slate-200/80 shadow-[0_-4px_20px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 w-full px-1.5 py-1.5 gap-0.5">
          {mobilePrimaryNavItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setIsMoreMenuOpen(false);
                }}
                className={`relative w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap cursor-pointer ${
                  isActive ? 'text-slate-900' : 'text-slate-400 active:bg-slate-50'
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="mobile-active-tab"
                    transition={{ type: 'spring', stiffness: 500, damping: 38, mass: 0.8 }}
                    className="absolute inset-0 bg-slate-100 rounded-xl"
                  />
                )}
                <item.icon size={18} className="relative z-10 shrink-0" />
                <span className={`relative z-10 text-[10px] leading-none ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            aria-expanded={isMoreMenuOpen}
            aria-haspopup="menu"
            onClick={() => setIsMoreMenuOpen((prev) => !prev)}
            className={`relative w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-colors whitespace-nowrap cursor-pointer ${
              isMoreTabActive
                ? 'text-slate-900'
                : isMoreMenuOpen
                  ? 'text-slate-700 bg-slate-50'
                  : 'text-slate-400 active:bg-slate-50'
            }`}
          >
            {isMoreTabActive && (
              <motion.div
                layoutId="mobile-active-tab"
                transition={{ type: 'spring', stiffness: 500, damping: 38, mass: 0.8 }}
                className="absolute inset-0 bg-slate-100 rounded-xl"
              />
            )}
            <MoreHorizontal size={18} className="relative z-10 shrink-0" />
            <span className={`relative z-10 text-[10px] leading-none ${isMoreTabActive ? 'font-semibold' : 'font-medium'}`}>
              More
            </span>
          </button>
        </div>
      </nav>

      {/* Non-blocking PDF Save Toast */}
      {pdfNotice && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-6 z-[110] bg-slate-900 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg whitespace-nowrap">
          {pdfNotice}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {invoiceToDelete && (
        <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 pt-[max(env(safe-area-inset-top),2.5rem)] pb-[env(safe-area-inset-bottom)] animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl w-full max-w-sm max-h-[85dvh] overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col">
            <div className="p-8 text-center border-b border-gray-100">
              <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6 ring-8 ring-red-50/50">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-black text-gray-900 tracking-tight mb-2">Confirm Delete</h3>
              <p className="text-sm font-medium text-gray-500 leading-relaxed">
                Are you sure you want to delete this invoice? This action cannot be undone.
              </p>
            </div>
            <div className="p-4 bg-gray-50 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={cancelDelete}
                disabled={isDeleting}
                className="bg-white text-gray-700 font-bold py-3 rounded-xl border border-gray-200 hover:bg-gray-100 transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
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

// Remove local ChevronRight since it's now imported from lucide-react

