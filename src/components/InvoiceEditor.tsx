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
  const [scale, setScale] = useState(1);
  const [contentHeight, setContentHeight] = useState(1123);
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

      // Download generated PDF locally (no Firebase Storage upload)
      const blobUrl = URL.createObjectURL(pdfBlob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(blobUrl);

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
      setTimeout(() => setShowSaveSuccess(false), 2000);
    } catch (error) {
      console.error('Save & Download failed:', error);
      setIsSaving(false);
      alert('Save failed. Please check your data or internet connection.');
    }
  };

  const handleExportPDF = () => {
    // This is now integrated into handleSave
    handleSave();
  };

  return (
    <div className="min-h-fit bg-white flex flex-col">
      {/* Top Navigation Bar */}
      <header className="bg-white border-b border-zinc-200 px-3 py-1 flex justify-between items-center z-20 sticky top-0 shadow-sm h-10">
        <div className="flex items-center">
          <button
            onClick={onBack}
            className="p-1.5 hover:bg-zinc-100 rounded-md transition-colors text-zinc-600"
            title="Back to Dashboard"
          >
            <ArrowLeft size={16} />
          </button>
        </div>

        <div className="flex items-center">
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="flex items-center gap-2 bg-black text-white px-4 py-1 rounded-md font-black text-[10px] uppercase tracking-wider hover:bg-zinc-800 transition-all active:scale-95 disabled:opacity-50"
          >
            {isSaving ? <div className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin" /> : <Save size={12} />}
            Save & Download
          </button>
        </div>
      </header>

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

      {/* Floating Save Reminder for Mobile */}
      <div className="fixed bottom-6 right-6 sm:hidden z-30">
        <button
          onClick={handleSave}
          className="w-14 h-14 bg-black text-white rounded-full flex items-center justify-center shadow-2xl active:scale-90 transition-transform ring-4 ring-white"
        >
          {isSaving ? <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" /> : <Save size={24} />}
        </button>
      </div>
    </div>
  );
}
