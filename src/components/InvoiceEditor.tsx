import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Save, Download, Plus, Trash2, Layout, Printer, Share2, Check } from 'lucide-react';
import { Invoice, InvoiceItem, WorkLogEntry } from '../types';
import { calculateInvoiceTotals, calculateWorkLogAmount, parseGstRate, saveInvoice, preparePdfClone } from '../utils';
import { EditableText } from './EditableText';
import { v4 as uuidv4 } from 'uuid';
import html2pdf from 'html2pdf.js';
import { db, auth } from '../lib/firebase';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { useAppData } from '../context/AppDataContext';
import { useBackLayer } from '../lib/backButton';
import { saveOrSharePdfBlob } from '../lib/pdfExport';
interface InvoiceEditorProps {
  initialInvoice: Invoice;
  onBack: () => void;
}

import { InvoiceTemplate } from './InvoiceTemplate';

export function InvoiceEditor({ initialInvoice, onBack }: InvoiceEditorProps) {
  const { setCloudInvoices } = useAppData();
  const [invoice, setInvoice] = useState<Invoice>(() => ({
    ...initialInvoice,
    cgstRate: parseGstRate(initialInvoice.cgstRate, 9),
    sgstRate: parseGstRate(initialInvoice.sgstRate, 9),
  }));
  const [isSaving, setIsSaving] = useState(false);
  const [showSaveSuccess, setShowSaveSuccess] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [contentHeight, setContentHeight] = useState(1123);

  useBackLayer(true, onBack);
  const paperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scaleWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current) {
        const containerWidth = containerRef.current.offsetWidth;
        const targetWidth = 794; 
        if (containerWidth < targetWidth + 48) {
          const newScale = (containerWidth - 32) / targetWidth;
          setScale(newScale);
        } else {
          setScale(1);
        }
      }
    };

    handleResize();
    const timeoutId = setTimeout(handleResize, 100); // Small delay to ensure layout is ready
    window.addEventListener('resize', handleResize);
    
    // Resize observer for content height
    let resizeObserver: ResizeObserver | null = null;
    if (paperRef.current) {
      resizeObserver = new ResizeObserver((entries) => {
        for (let entry of entries) {
          setContentHeight(entry.target.scrollHeight);
        }
      });
      resizeObserver.observe(paperRef.current);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      clearTimeout(timeoutId);
      resizeObserver?.disconnect();
    };
  }, []);

  const totals = calculateInvoiceTotals(
    invoice.workLogs || [],
    parseGstRate(invoice.cgstRate, 9),
    parseGstRate(invoice.sgstRate, 9),
    invoice.additionalBhatta ?? 0
  );

  const updateCompany = (field: keyof typeof invoice.company, value: string) => {
    setInvoice(prev => ({
      ...prev,
      company: { ...prev.company, [field]: value }
    }));
  };

  const updateCustomer = (field: keyof typeof invoice.customer, value: string) => {
    setInvoice(prev => ({
      ...prev,
      customer: { ...prev.customer, [field]: value }
    }));
  };

  const updateInvoice = (field: keyof Pick<Invoice, 'invoiceNo' | 'date' | 'work' | 'hsnCode' | 'additionalBhatta' | 'cgstRate' | 'sgstRate'>, value: any) => {
    let safeValue = value;
    if (field === 'cgstRate' || field === 'sgstRate') {
      safeValue = parseGstRate(value, 0);
    } else if (field === 'additionalBhatta') {
      const parsed = Number(value);
      safeValue = Number.isFinite(parsed) ? parsed : 0;
    }
    setInvoice(prev => ({ ...prev, [field]: safeValue }));
  };

  const setGstRates = (cgstRate: number, sgstRate: number) => {
    setInvoice(prev => ({
      ...prev,
      cgstRate: parseGstRate(cgstRate, 0),
      sgstRate: parseGstRate(sgstRate, 0),
    }));
  };

  const updateWorkLog = (id: string, field: keyof WorkLogEntry, value: any) => {
    const numericFields: Array<keyof WorkLogEntry> = ['day', 'night', 'rateDay', 'rateNight', 'amount', 'bhatta'];
    const safeValue = numericFields.includes(field) ? (Number(value) || 0) : value;
    setInvoice(prev => {
      const newLogs = prev.workLogs.map(log => {
        if (log.id === id) {
          const newLog = { ...log, [field]: safeValue };
          // Auto recalculate amount if rate fields change
          if (['rateDay', 'rateNight'].includes(field)) {
            newLog.amount = calculateWorkLogAmount(newLog);
          }
          return newLog;
        }
        return log;
      });
      return { ...prev, workLogs: newLogs };
    });
  };

  const addWorkLog = () => {
    setInvoice(prev => ({
      ...prev,
      workLogs: [
        ...prev.workLogs,
        { 
          id: uuidv4(), 
          date: '', 
          vehicleNo: '', 
          chlNo: '', 
          day: 1, 
          night: 0, 
          rateDay: 0, 
          rateNight: 0, 
          work: '', 
          amount: 0, 
          bhatta: 0 
        }
      ]
    }));
  };

  const deleteWorkLog = (id: string) => {
    setInvoice(prev => ({
      ...prev,
      workLogs: prev.workLogs.filter(log => log.id !== id)
    }));
  };

  const updateBankDetails = (field: keyof typeof invoice.bankDetails, value: string) => {
    setInvoice(prev => ({
      ...prev,
      bankDetails: { ...prev.bankDetails, [field]: value }
    }));
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const element = paperRef.current;
      if (!element) throw new Error('No template reference found');

      const originalWidth = element.style.width || '794px';
      element.style.width = '794px';

      // Recompute authoritative totals from pure engine right before export & save
      const safeCgstRate = parseGstRate(invoice.cgstRate, 9);
      const safeSgstRate = parseGstRate(invoice.sgstRate, 9);
      const normalizedInvoice: Invoice = {
        ...invoice,
        cgstRate: safeCgstRate,
        sgstRate: safeSgstRate,
      };
      const finalTotals = calculateInvoiceTotals(
        normalizedInvoice.workLogs || [],
        safeCgstRate,
        safeSgstRate,
        normalizedInvoice.additionalBhatta ?? 0
      );

      const invoiceNumber = invoice.invoiceNo || 'Draft';
      const opt = {
        margin: [0, 0, 0, 0] as [number, number, number, number],
        filename: `Invoice_${invoiceNumber}.pdf`,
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

      // Build sanitized clone with Base64 inline logo & non-clipping static text divs
      const { clone, cleanup } = await preparePdfClone(element);
      let pdfBlob: Blob;
      try {
        pdfBlob = await html2pdf().from(clone).set(opt).output('blob');
      } finally {
        cleanup();
        element.style.width = originalWidth;
      }

      const fileName = `Invoice_${invoiceNumber}.pdf`;

      // Cross-platform PDF export (Capacitor Filesystem + Share on Android/iOS, Blob download on web)
      const saveMode = await saveOrSharePdfBlob(pdfBlob, fileName);

      const nowIso = new Date().toISOString();
      const cacheEntry = {
        id: invoice.id,
        invoiceNo: invoiceNumber,
        customerName: invoice.customer.name,
        cgstPercent: safeCgstRate,
        sgstPercent: safeSgstRate,
        totalAmount: finalTotals.grandTotalRounded,
        pdfUrl: null,
        date: invoice.date,
        status: invoice.status || 'pending',
        createdAt: invoice.createdAt || nowIso,
        updatedAt: nowIso,
        invoiceData: normalizedInvoice,
      };

      // Update React state + localStorage immediately
      saveInvoice(normalizedInvoice);
      setCloudInvoices((prev) => {
        const exists = prev.some((inv) => inv.id === invoice.id);
        return exists
          ? prev.map((inv) => (inv.id === invoice.id ? { ...inv, ...cacheEntry } : inv))
          : [cacheEntry, ...prev];
      });

      // Single setDoc write to Firestore (Use setDoc with ID to prevent duplicates)
      const invoiceRef = doc(db, 'invoices', invoice.id);
      try {
        await setDoc(invoiceRef, {
          ...cacheEntry,
          createdAt: invoice.createdAt ? invoice.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch (firestoreError: any) {
        console.error('Firestore Save Error:', firestoreError);
        const errInfo = {
          error: firestoreError.message,
          operationType: 'write',
          path: `invoices/${invoice.id}`,
          authInfo: {
            userId: auth.currentUser?.uid,
            email: auth.currentUser?.email,
            emailVerified: auth.currentUser?.emailVerified,
            isAnonymous: auth.currentUser?.isAnonymous
          }
        };
        console.error('Detailed Firestore Error:', JSON.stringify(errInfo));
        throw firestoreError;
      }

      setIsSaving(false);
      setShowSaveSuccess(true);
      setToastMsg(
        saveMode === 'native-shared'
          ? `Saved ${fileName}`
          : `Invoice saved & downloaded`
      );
      setTimeout(() => setShowSaveSuccess(false), 2000);
      setTimeout(() => setToastMsg(null), 3000);
    } catch (error) {
      console.error('Save & Download failed:', error);
      setIsSaving(false);
      setToastMsg('Save failed. Please check your connection.');
      setTimeout(() => setToastMsg(null), 3500);
    }
  };

  const handleExportPDF = () => {
    // This is now integrated into handleSave
    handleSave();
  };

  return (
    <div className="min-h-fit bg-white flex flex-col">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-slate-200 px-3 pb-2.5 pt-[max(env(safe-area-inset-top),2.25rem)] flex items-center justify-between gap-2">
        <div className="flex items-center">
          <button
            type="button"
            onClick={onBack}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl hover:bg-slate-100 active:bg-slate-200 transition-colors text-slate-700 cursor-pointer"
            title="Back"
            aria-label="Back"
          >
            <ArrowLeft size={20} />
          </button>
        </div>

        <div className="flex items-center">
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="flex items-center gap-1.5 bg-black text-white px-3 py-2 text-xs font-bold rounded-xl uppercase tracking-wide whitespace-nowrap hover:bg-zinc-800 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? (
              <div className="w-3.5 h-3.5 border-2 border-white/25 border-t-white rounded-full animate-spin" />
            ) : showSaveSuccess ? (
              <Check size={14} />
            ) : (
              <Save size={14} />
            )}
            Save &amp; Download
          </button>
        </div>
      </header>

      {/* Non-blocking Toast */}
      {toastMsg && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[calc(max(env(safe-area-inset-bottom),1rem)+4.25rem)] sm:bottom-6 z-[110] bg-slate-900 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg whitespace-nowrap">
          {toastMsg}
        </div>
      )}

      {/* Editor Main Content */}
      <main ref={containerRef} className="h-fit overflow-x-hidden bg-zinc-50">
        <div 
          className="py-8 md:py-12 flex flex-col items-center"
          style={{ minHeight: contentHeight * scale + 100 }}
        >
          <div 
            ref={scaleWrapperRef}
            className="transition-transform duration-200"
            style={{ 
              transform: `scale(${scale})`, 
              transformOrigin: 'top center',
              width: '794px',
              height: 'max-content'
            }}
          >
            <InvoiceTemplate 
              ref={paperRef}
              invoice={invoice}
              isEditable={true}
              onUpdateCompany={updateCompany}
              onUpdateCustomer={updateCustomer}
              onUpdateInvoice={updateInvoice}
              onSetGstRates={setGstRates}
              onUpdateWorkLog={updateWorkLog}
              onDeleteWorkLog={deleteWorkLog}
              onUpdateBankDetails={updateBankDetails}
              onAddWorkLog={addWorkLog}
            />
          </div>
        </div>
      </main>

      {/* Floating Save Button for Mobile */}
      <div className="fixed bottom-[max(env(safe-area-inset-bottom),1rem)] right-4 sm:hidden z-40">
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          aria-label="Save and Download PDF"
          className="w-14 h-14 bg-black text-white rounded-full flex items-center justify-center shadow-2xl active:scale-90 transition-transform ring-4 ring-white disabled:opacity-60 cursor-pointer"
        >
          {isSaving ? <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" /> : <Save size={22} />}
        </button>
      </div>
    </div>
  );
}
