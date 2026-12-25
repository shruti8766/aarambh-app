import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Save, Minus, Plus, Check } from 'lucide-react';
import { Invoice, WorkLogEntry } from '../types';
import { calculateInvoiceTotals, calculateWorkLogAmount, parseGstRate, saveInvoice, preparePdfClone } from '../utils';
import { v4 as uuidv4 } from 'uuid';
import html2pdf from 'html2pdf.js';
import { db, auth } from '../lib/firebase';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { useAppData } from '../context/AppDataContext';
import { useBackLayer } from '../lib/backButton';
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
  const [toastMsg, setToastMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [userZoom, setUserZoom] = useState(1);
  const [contentHeight, setContentHeight] = useState(1123);
  const [containerWidth, setContainerWidth] = useState(794);
  const effectiveScale = fitScale * userZoom;

  const showToast = (text: string, isError = false, durationMs = 3200) => {
    setToastMsg({ text, isError });
    window.setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, durationMs);
  };

  useBackLayer(true, onBack);
  const paperRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scaleWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current) {
        const width = containerRef.current.offsetWidth;
        setContainerWidth(width);
        const targetWidth = 794;
        if (width < targetWidth + 48) {
          const newScale = Math.max(0.25, (width - 24) / targetWidth);
          setFitScale(newScale);
        } else {
          setFitScale(1);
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

      // Build sanitized clone with local Base64 inline logo & stamp (zero external fetches)
      const { clone, cleanup } = await preparePdfClone(element);
      const fileName = `Invoice_${invoiceNumber}.pdf`;
      try {
        if ((window as any).AndroidPDF && typeof (window as any).AndroidPDF.savePdf === 'function') {
          // 1. Android APK native bridge (saves directly to Downloads)
          const pdfDataUri = await html2pdf().set(opt).from(clone).outputPdf('datauristring');
          (window as any).AndroidPDF.savePdf(pdfDataUri, fileName);
        } else {
          // 2. iOS / Mobile Share Sheet (opens "Save to Files" / WhatsApp)
          const pdfBlob = await html2pdf().set(opt).from(clone).outputPdf('blob');
          const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });
          if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
            await navigator.share({ files: [pdfFile], title: fileName });
          } else {
            // 3. Laptop / Desktop browser fallback
            await html2pdf().set(opt).from(clone).save(fileName);
          }
        }
      } catch (pdfError: any) {
        const reason = pdfError?.message || String(pdfError || 'Unknown PDF error');
        console.error('PDF generation/export failed:', reason, pdfError);
        setIsSaving(false);
        showToast(`PDF error: ${reason}`, true, 5500);
        return;
      } finally {
        cleanup();
        element.style.width = originalWidth;
      }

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

      // Single setDoc write of ONLY invoice JSON to Firestore (never upload PDF binary)
      const invoiceRef = doc(db, 'invoices', invoice.id);
      let cloudSyncError: string | null = null;
      try {
        await setDoc(invoiceRef, {
          ...cacheEntry,
          createdAt: invoice.createdAt ? invoice.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch (firestoreError: any) {
        cloudSyncError = firestoreError?.message || String(firestoreError || 'Firestore write failed');
        console.error('Firestore Save Error:', cloudSyncError, firestoreError);
        const errInfo = {
          error: cloudSyncError,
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
      }

      setIsSaving(false);
      setShowSaveSuccess(true);
      setTimeout(() => setShowSaveSuccess(false), 2000);

      if (cloudSyncError) {
        showToast(`Save sync failed: ${cloudSyncError}`, true, 5500);
      } else {
        showToast('Invoice saved & downloaded', false, 3000);
      }
    } catch (error: any) {
      const reason = error?.message || String(error || 'Unexpected error');
      console.error('Save & Download failed:', reason, error);
      setIsSaving(false);
      showToast(`Error: ${reason}`, true, 5500);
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
        <div
          role={toastMsg.isError ? 'alert' : 'status'}
          className={`fixed left-1/2 -translate-x-1/2 bottom-[calc(max(env(safe-area-inset-bottom),1rem)+4.5rem)] sm:bottom-6 z-[110] max-w-[calc(100vw-2rem)] text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg break-words text-center ${
            toastMsg.isError ? 'bg-red-600' : 'bg-slate-900'
          }`}
        >
          {toastMsg.text}
        </div>
      )}

      {/* Editor Main Content — scrollable & pinch-zoomable on mobile */}
      <main
        ref={containerRef}
        className="flex-1 overflow-auto bg-zinc-50"
        style={{ touchAction: 'pan-x pan-y pinch-zoom' }}
      >
        <div
          className="pt-6 pb-28 md:py-12 px-3 flex justify-center"
          style={{
            minWidth: Math.max(794 * effectiveScale + 24, containerWidth),
            minHeight: contentHeight * effectiveScale + 140,
            touchAction: 'pan-x pan-y pinch-zoom',
          }}
        >
          <div
            className="relative shrink-0"
            style={{
              width: 794 * effectiveScale,
              height: contentHeight * effectiveScale,
              touchAction: 'pan-x pan-y pinch-zoom',
            }}
          >
            <div
              ref={scaleWrapperRef}
              className="transition-transform duration-150 ease-out"
              style={{
                transform: `scale(${effectiveScale})`,
                transformOrigin: 'top left',
                width: '794px',
                height: 'max-content',
                touchAction: 'pan-x pan-y pinch-zoom',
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
        </div>
      </main>

      {/* Floating Zoom & Save Controls for Mobile */}
      <div className="fixed bottom-[max(env(safe-area-inset-bottom),1rem)] right-4 sm:hidden z-40 flex items-center gap-2.5">
        <div
          className="bg-white/95 backdrop-blur border border-slate-200 shadow-xl rounded-full px-1 py-1 flex items-center gap-0.5"
          role="group"
          aria-label="Invoice zoom controls"
        >
          <button
            type="button"
            onClick={() => setUserZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
            disabled={userZoom <= 0.5}
            aria-label="Zoom out"
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            onClick={() => setUserZoom(1)}
            aria-label="Reset zoom to 100%"
            className="min-w-[46px] h-9 px-1.5 rounded-full text-xs font-bold text-slate-900 tabular-nums hover:bg-slate-100 active:bg-slate-200 transition-colors cursor-pointer"
          >
            {Math.round(userZoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setUserZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}
            disabled={userZoom >= 2.5}
            aria-label="Zoom in"
            className="w-9 h-9 rounded-full flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Plus size={16} />
          </button>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          aria-label="Save and Download PDF"
          className="w-14 h-14 bg-black text-white rounded-full flex items-center justify-center shadow-2xl active:scale-90 transition-transform ring-4 ring-white disabled:opacity-60 cursor-pointer shrink-0"
        >
          {isSaving ? <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" /> : <Save size={22} />}
        </button>
      </div>
    </div>
  );
}
