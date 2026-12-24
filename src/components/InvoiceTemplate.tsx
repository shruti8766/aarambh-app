import React, { forwardRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Invoice } from '../types';
import { calculateInvoiceTotals, sumWorkLogField, getRowOutlierWarning, parseGstRate } from '../utils';
import {
  LOGO_URL,
  LOGO_WIDTH_PX,
  LOGO_HEIGHT_PX,
  STAMP_URL,
  STAMP_WIDTH_PX,
  STAMP_HEIGHT_PX,
} from '../constants';
import { format, isValid, parseISO } from 'date-fns';

interface InvoiceTemplateProps {
  invoice: Invoice;
  isEditable?: boolean;
  onUpdateCompany?: (field: any, value: string) => void;
  onUpdateCustomer?: (field: any, value: string) => void;
  onUpdateInvoice?: (field: any, value: any) => void;
  onSetGstRates?: (cgstRate: number, sgstRate: number) => void;
  onUpdateWorkLog?: (id: string, field: any, value: any) => void;
  onDeleteWorkLog?: (id: string) => void;
  onUpdateBankDetails?: (field: any, value: string) => void;
  onAddWorkLog?: () => void;
}

// Reuse the EditableText component logic locally or just render text if not editable
const Text = ({ value, className, multiline, placeholder, onChange, disabled, type, min, step }: any) => {
  if (disabled || !onChange) {
    // In PDF/Read-only mode, don't show placeholders to keep it clean.
    // Use nullish coalescing (??) so numeric 0 renders visibly as "0".
    return (
      <div 
        className={`whitespace-pre-wrap ${className} text-black opacity-100 !text-black !opacity-100 flex items-start leading-normal break-words h-auto min-h-[30px]`}
        style={{ transform: 'none', position: 'relative', top: '0', bottom: '0', wordBreak: 'break-word' }}
      >
        {value ?? ""}
      </div>
    );
  }
  
  const common = `bg-transparent border-none outline-none w-full focus:ring-0 p-0 m-0 ${className} placeholder:text-zinc-500 text-black !text-black flex items-center leading-normal`;
  
  if (multiline) {
    return (
      <textarea
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${common} h-auto min-h-[1em] resize-none overflow-hidden`}
        onInput={(e: any) => {
          e.target.style.height = 'auto';
          e.target.style.height = e.target.scrollHeight + 'px';
        }}
      />
    );
  }
  
  return (
    <input
      type={type || "text"}
      value={value ?? ""}
      min={min}
      step={step}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={common}
    />
  );
};

export const InvoiceTemplate = forwardRef<HTMLDivElement, InvoiceTemplateProps>(({ 
  invoice, 
  isEditable = false,
  onUpdateCompany,
  onUpdateCustomer,
  onUpdateInvoice,
  onSetGstRates,
  onUpdateWorkLog,
  onDeleteWorkLog,
  onUpdateBankDetails,
  onAddWorkLog
}, ref) => {
  const cgstRate = parseGstRate(invoice.cgstRate, 9);
  const sgstRate = parseGstRate(invoice.sgstRate, 9);
  const isNoGst = cgstRate === 0 && sgstRate === 0;

  const totals = calculateInvoiceTotals(
    invoice.workLogs || [],
    cgstRate,
    sgstRate,
    invoice.additionalBhatta ?? 0
  );

  const handleToggleGst = () => {
    const nextRate = isNoGst ? 9 : 0;
    if (onSetGstRates) {
      onSetGstRates(nextRate, nextRate);
    } else {
      onUpdateInvoice?.('cgstRate', nextRate);
      onUpdateInvoice?.('sgstRate', nextRate);
    }
  };

  const formatDisplayDate = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      const parsed = parseISO(dateStr);
      if (isValid(parsed)) return format(parsed, 'dd-MM-yyyy');
    } catch {
      // ignore
    }
    return dateStr;
  };

  const TrashIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18m-2 0v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6m3 0V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6m4-11v6"/></svg>
  );

  const PlusIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14m-7-7h14"/></svg>
  );

  return (
    <div 
      ref={ref}
      id="invoice-paper"
      className="bg-invoice-white shadow-2xl relative w-[794px] min-h-fit p-[10mm] text-[13px] origin-top text-invoice-black leading-snug"
    >
      <div className="space-y-0">
        {/* Page 1: Invoice Summary Sheet (FIXED LAYOUT) */}
        <div className="bg-invoice-white pdf-page-1">
          {/* Header section */}
          <div className="flex justify-between items-start border-b-2 border-invoice-black pb-2 mb-4">
            <div className="flex items-start gap-4">
              <img 
                src={LOGO_URL}
                data-invoice-logo="true"
                alt="Aarambh Infra Logo"
                width={LOGO_WIDTH_PX}
                height={LOGO_HEIGHT_PX}
                style={{
                  height: `${LOGO_HEIGHT_PX}px`,
                  width: `${LOGO_WIDTH_PX}px`,
                  objectFit: 'contain',
                  display: 'block'
                }}
                className="object-contain" 
              />
            </div>
            <div className="text-right">
              <Text 
                value={invoice.company.proprietor} 
                onChange={isEditable ? (v: string) => onUpdateCompany?.('proprietor', v) : null}
                className="text-invoice-blue font-bold text-sm"
              />
              <div className="flex items-center justify-end gap-1 text-invoice-blue font-bold text-xs">
                <span>Contact:</span>
                <Text 
                  value={invoice.company.contact} 
                  onChange={isEditable ? (v: string) => onUpdateCompany?.('contact', v) : null}
                  className="text-invoice-blue"
                />
              </div>
            </div>
          </div>

      <div className="text-center border-t border-b border-invoice-black py-4 my-6">
        <h1 className="text-xl font-bold uppercase tracking-[0.2em] text-black m-0 leading-none">Tax Invoice</h1>
      </div>

      {/* Top Grid Info */}
      <div className="grid grid-cols-2 border border-invoice-black mb-6">
        <div className="border-r border-invoice-black p-2 flex items-center gap-2 text-sm bg-invoice-white">
          <span className="font-bold text-black uppercase">GSTIN:</span>
          <Text 
            value={invoice.company.gstin} 
            onChange={isEditable ? (v: string) => onUpdateCompany?.('gstin', v) : null}
            className="flex-1 text-black font-normal"
            placeholder="Enter GSTIN"
          />
        </div>
        <div className="p-2 flex items-center gap-2 text-sm bg-invoice-white border-l border-invoice-black">
          <span className="font-bold text-black uppercase">State:</span>
          <Text 
            value={invoice.company.state} 
            onChange={isEditable ? (v: string) => onUpdateCompany?.('state', v) : null}
            className="font-normal text-black"
          />
          <span className="font-bold text-black uppercase border-l border-invoice-black pl-2 ml-auto">Code:</span>
          <span className="font-normal text-black pr-2">{invoice.company.stateCode}</span>
        </div>
        <div className="border-t border-r border-invoice-black p-2 flex items-center gap-2 text-sm bg-invoice-white">
          <span className="font-bold text-black uppercase">Invoice No:</span>
          <Text 
            value={invoice.invoiceNo} 
            onChange={isEditable ? (v: string) => onUpdateInvoice?.('invoiceNo', v) : null}
            className="flex-1 text-black font-normal"
            placeholder="INV-001"
          />
        </div>
        <div className="border-t border-invoice-black p-2 flex items-center gap-2 text-sm bg-invoice-white">
          <span className="font-bold text-black uppercase">Invoice Date:</span>
          {isEditable ? (
            <input 
              type="date"
              value={invoice.date}
              onChange={(e) => onUpdateInvoice?.('date', e.target.value)}
              className="bg-transparent font-normal border-none outline-none text-sm text-black flex-1 text-right"
            />
          ) : (
            <span className="font-normal text-black flex-1 text-right">{formatDisplayDate(invoice.date)}</span>
          )}
        </div>
      </div>

      {/* TO Customer section */}
      <div className="border border-invoice-black p-2 mb-6 min-h-[100px] flex flex-col">
        <span className="font-bold text-sm block mb-1 text-black">TO:</span>
        <Text 
          multiline
          value={invoice.customer.name} 
          onChange={isEditable ? (v: string) => onUpdateCustomer?.('name', v) : null}
          className="text-sm font-normal flex-1 text-black"
          placeholder="Name of the Customer/Company"
        />
        <div className="mt-auto border-t border-invoice-black pt-2 flex items-center gap-2 text-sm">
          <span className="font-bold text-black">GST No.:</span>
          <Text 
            value={invoice.customer.gstNo} 
            onChange={isEditable ? (v: string) => onUpdateCustomer?.('gstNo', v) : null}
            className="flex-1 text-black font-normal"
            placeholder="Customer GSTN"
          />
        </div>
      </div>

      {/* Work / HSN */}
      <div className="border border-invoice-black mb-6">
        <div className="p-2 flex items-start gap-2 text-sm border-b border-invoice-black">
          <span className="font-bold text-black">Work:</span>
          <Text 
            value={invoice.work} 
            onChange={isEditable ? (v: string) => onUpdateInvoice?.('work', v) : null}
            className="flex-1 text-black font-normal"
            placeholder="Nature of work carried out"
          />
        </div>
        <div className="p-2 flex items-start gap-2 text-sm">
          <span className="font-bold text-black">HSN Code:</span>
          <Text 
            value={invoice.hsnCode} 
            onChange={isEditable ? (v: string) => onUpdateInvoice?.('hsnCode', v) : null}
            className="flex-1 text-black font-normal"
            placeholder="SAC/HSN Code"
          />
        </div>
      </div>

      {/* Main Table */}
      <div className="border border-invoice-black mb-10">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-invoice-gray-50 uppercase font-bold text-center text-invoice-black">
              <td className="border border-invoice-black p-1 w-10 font-black">Sr No.</td>
              <td className="border border-invoice-black p-1 min-w-[200px]">Description</td>
              <td className="border border-invoice-black p-1 w-20">Rate/Day</td>
              <td className="border border-invoice-black p-1 w-20">Rate/Night</td>
              <td className="border border-invoice-black p-1 w-28">Amount</td>
              {isEditable && <td className="border border-invoice-black p-1 w-8 print:hidden no-pdf-export"></td>}
            </tr>
          </thead>
          <tbody>
            {/* Single summary row instead of multiple workLog rows */}
            <tr className="text-center group h-auto">
              <td className="border border-invoice-black p-2 font-normal text-black align-top">1.</td>
              <td className="border border-invoice-black p-0 text-left align-top min-w-[200px]">
                <Text 
                  multiline
                  value={invoice.work} 
                  onChange={isEditable ? (v: string) => onUpdateInvoice?.('work', v) : null}
                  placeholder="Description of goods/services"
                  className="font-normal p-2 leading-[1.5]"
                />
              </td>
              <td className="border border-invoice-black p-2 align-top font-normal text-center pdf-numeric whitespace-nowrap tabular-nums">
                {sumWorkLogField(invoice.workLogs, 'rateDay').toLocaleString('en-IN')}
              </td>
              <td className="border border-invoice-black p-2 align-top font-normal text-center pdf-numeric whitespace-nowrap tabular-nums">
                {sumWorkLogField(invoice.workLogs, 'rateNight').toLocaleString('en-IN')}
              </td>
              <td className="border border-invoice-black p-2 font-normal bg-invoice-gray-50 text-black text-center pdf-numeric whitespace-nowrap tabular-nums">
                {totals.subtotalBeforeTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export text-center"></td>}
            </tr>
            {/* Totals row */}
            <tr className="bg-invoice-white">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold uppercase">Total Amount Before Tax.</td>
              <td className="border border-invoice-black p-2 text-center font-normal pdf-numeric whitespace-nowrap tabular-nums">
                {totals.subtotalBeforeTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            <tr className="bg-invoice-white">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left italic font-bold text-invoice-black">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1">
                    <span>Add- CGST @</span>
                    <Text 
                      type="number"
                      min="0"
                      step="any"
                      value={cgstRate} 
                      onChange={isEditable ? (v: string) => onUpdateInvoice?.('cgstRate', parseGstRate(v, 0)) : null}
                      className="w-10 inline-block font-normal text-center"
                    />
                    <span>%</span>
                  </div>
                  {isEditable && (
                    <button
                      type="button"
                      onClick={handleToggleGst}
                      className={`no-pdf-export print:hidden not-italic text-[9px] font-bold px-2 py-0.5 rounded border transition-colors cursor-pointer whitespace-nowrap ${
                        isNoGst
                          ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                          : 'bg-zinc-50 text-zinc-600 border-zinc-300 hover:bg-zinc-100'
                      }`}
                    >
                      {isNoGst ? 'Restore 9% GST' : 'No GST (0%)'}
                    </button>
                  )}
                </div>
              </td>
              <td className="border border-invoice-black p-2 text-center font-normal pdf-numeric whitespace-nowrap tabular-nums">
                {totals.cgstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            <tr className="bg-invoice-white">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left italic font-bold text-invoice-black">
                <div className="flex items-center gap-1">
                  <span>Add- SGST @</span>
                  <Text 
                    type="number"
                    min="0"
                    step="any"
                    value={sgstRate} 
                    onChange={isEditable ? (v: string) => onUpdateInvoice?.('sgstRate', parseGstRate(v, 0)) : null}
                    className="w-10 inline-block font-normal text-center"
                  />
                  <span>%</span>
                </div>
              </td>
              <td className="border border-invoice-black p-2 text-center font-normal pdf-numeric whitespace-nowrap tabular-nums">
                {totals.sgstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            <tr className="bg-invoice-white">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold uppercase">Total Tax Amount</td>
              <td className="border border-invoice-black p-2 text-center font-normal italic pdf-numeric whitespace-nowrap tabular-nums">
                {totals.totalTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            <tr className="bg-invoice-white">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold uppercase">Additional Bhatta</td>
              <td className="border border-invoice-black p-2 text-center font-normal italic pdf-numeric whitespace-nowrap tabular-nums">
                <Text 
                  type="number"
                  value={invoice.additionalBhatta} 
                  onChange={isEditable ? (v: string) => onUpdateInvoice?.('additionalBhatta', Number(v) || 0) : null}
                  className="text-center font-normal"
                />
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            {totals.totalBhattaFromLogs > 0 && (
              <tr className="bg-invoice-white">
                <td className="border border-invoice-black p-2"></td>
                <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold uppercase">Bhatta (Log Sheets)</td>
                <td className="border border-invoice-black p-2 text-center font-normal italic pdf-numeric whitespace-nowrap tabular-nums">
                  {totals.totalBhattaFromLogs.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
              </tr>
            )}
            <tr className="bg-invoice-gray-50">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold uppercase underline">Total After Tax Amount</td>
              <td className="border border-invoice-black p-2 text-center font-normal pdf-numeric whitespace-nowrap tabular-nums">
                {totals.totalAfterTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
            <tr className="bg-invoice-gray-200">
              <td className="border border-invoice-black p-2"></td>
              <td colSpan={3} className="border border-invoice-black p-2 text-left font-bold text-sm uppercase">Total Amount:</td>
              <td className="border border-invoice-black p-2 text-center font-normal text-sm pdf-numeric whitespace-nowrap tabular-nums">
                ₹ {totals.grandTotalRounded.toLocaleString('en-IN')}
              </td>
              {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
            </tr>
          </tbody>
        </table>
        {isEditable && (
          <div className="p-4 flex flex-col sm:flex-row gap-4 print:hidden no-pdf-export">
            <button 
              onClick={onAddWorkLog}
              className="flex items-center gap-2 text-[10px] font-black uppercase text-invoice-white bg-invoice-black px-4 py-2 rounded-lg hover:bg-gray-800 border-none cursor-pointer"
            >
              <PlusIcon /> Add Row
            </button>
          </div>
        )}
      </div>

      {/* Bottom Footer Section */}
      <div className="grid grid-cols-2 border border-invoice-black overflow-visible items-stretch mt-8 page-break-inside-avoid">
        <div className="border-r border-invoice-black p-3 px-4 text-xs">
          <span className="font-bold block mb-2 underline uppercase text-black">Bank Details:</span>
          <div className="grid grid-cols-[90px_1fr] gap-x-2 gap-y-1.5 leading-normal">
            <span className="font-bold text-black">Bank Name:</span>
            <Text value={invoice.bankDetails.bankName} onChange={isEditable ? (v: string) => onUpdateBankDetails?.('bankName', v) : null} placeholder="BANK NAME" className="text-black font-normal" />
            <span className="font-bold text-black">A/C Type:</span>
            <Text value={invoice.bankDetails.accountType} onChange={isEditable ? (v: string) => onUpdateBankDetails?.('accountType', v) : null} placeholder="SAVINGS/CURRENT" className="text-black font-normal" />
            <span className="font-bold text-black">A/C No:</span>
            <Text value={invoice.bankDetails.accountNo} onChange={isEditable ? (v: string) => onUpdateBankDetails?.('accountNo', v) : null} placeholder="0000000000" className="text-black font-normal" />
            <span className="font-bold text-black">IFSC Code:</span>
            <Text value={invoice.bankDetails.ifscCode} onChange={isEditable ? (v: string) => onUpdateBankDetails?.('ifscCode', v) : null} placeholder="IFSC0000000" className="text-black font-normal" />
            <span className="font-bold text-black">Branch:</span>
            <Text value={invoice.bankDetails.branch} onChange={isEditable ? (v: string) => onUpdateBankDetails?.('branch', v) : null} placeholder="BRANCH NAME" className="text-black font-normal" />
          </div>
        </div>
        <div className="p-3 flex flex-col justify-between text-center bg-transparent border-l border-invoice-black relative overflow-visible">
          <div className="text-[10px] leading-tight italic text-black font-semibold relative z-10">
            Certified that the particulars given above are <br/> true and correct
          </div>
          <div className="absolute inset-x-0 top-0 bottom-4 flex items-center justify-center pointer-events-none z-0">
            <img
              src={STAMP_URL}
              alt="Aarambh Infra Official Stamp"
              data-invoice-stamp="true"
              crossOrigin="anonymous"
              width={STAMP_WIDTH_PX}
              height={STAMP_HEIGHT_PX}
              style={{
                width: `${STAMP_WIDTH_PX}px`,
                height: `${STAMP_HEIGHT_PX}px`,
                transform: 'rotate(-12deg)',
              }}
              className="object-contain mix-blend-multiply opacity-90 select-none pointer-events-none"
            />
          </div>
          <div className="text-sm font-bold border-t border-invoice-black pt-3 mt-3 text-black relative z-10">
            Proprietor's Signature
          </div>
        </div>
      </div>
    </div> {/* End Page 1 */}

      {/* Page Break Indicator for UI removed from here and moved into logic */ }
    
      {/* Logs Sheets (Page 2 onward) */}
    {(() => {
      const logs = invoice.workLogs || [];
      if (logs.length === 0 && !isEditable) return null;
      
      // Professional pagination calculation
      // A4 is ~1123px. 
      // Header + Padding + Thead = ~200px.
      // Footer reserve = ~100px.
      // Usable ~820px. 
      // Each row h-[45px].
      // 820 / 45 = 18.2. So 18 rows per page is safe.
      const ROWS_PER_PAGE = 18; 
      const logPages = [];
      
      if (logs.length === 0) {
        logPages.push([]);
      } else {
        for (let i = 0; i < logs.length; i += ROWS_PER_PAGE) {
          logPages.push(logs.slice(i, i + ROWS_PER_PAGE));
        }
      }

      return logPages.map((pageLogs, pageIndex) => {
        const isFirstLogPage = pageIndex === 0;
        const isLastPage = pageIndex === logPages.length - 1;
        
        // Cumulative totals
        const previousRowsCount = pageIndex * ROWS_PER_PAGE;
        const cumulativeLogs = logs.slice(0, previousRowsCount + pageLogs.length);
        const cumulativeTotals = isLastPage
          ? totals
          : calculateInvoiceTotals(cumulativeLogs, cgstRate, sgstRate, 0);
        const runningTotalAmount = cumulativeTotals.subtotalBeforeTax;
        const runningTotalBhatta = cumulativeTotals.totalBhattaFromLogs;

        return (
          <div 
            key={`log-page-${pageIndex}`} 
            className="flex flex-col pdf-log-page"
            style={{ pageBreakBefore: 'always' }}
          >
            {/* Page Break Indicator for UI - Hidden in PDF to prevent blank pages */}
            <div className="my-10 border-t-2 border-dashed border-invoice-gray-200 relative no-pdf-export print:hidden">
              <span className="absolute left-1/2 -translate-x-1/2 -top-3 bg-white px-4 text-[8px] font-bold uppercase text-invoice-gray-200 tracking-widest">
                {isFirstLogPage ? "Detailed Logs Start on Page 2" : `Log Page ${pageIndex + 2} Continuation`}
              </span>
            </div>

            <div 
              className="bg-invoice-white pt-10 px-[10mm] flex flex-col" 
              style={{ 
                minHeight: isLastPage ? 'auto' : '1080px', 
              }}
            >
              {/* Log Page Header */}
              <div className="flex justify-between items-start border-b-2 border-invoice-black pb-2 mb-4">
                <div className="flex items-start gap-4">
                  <img 
                    src={LOGO_URL}
                    data-invoice-logo="true"
                    alt="Aarambh Infra Logo"
                    width={LOGO_WIDTH_PX}
                    height={LOGO_HEIGHT_PX}
                    style={{
                      height: `${LOGO_HEIGHT_PX}px`,
                      width: `${LOGO_WIDTH_PX}px`,
                      objectFit: 'contain',
                      display: 'block'
                    }}
                    className="object-contain" 
                  />
                </div>
                <div className="text-right">
                  <div className="text-invoice-blue font-bold text-sm">Prop: {invoice.company.proprietor}</div>
                  <div className="text-[10px] font-black text-gray-500 uppercase tracking-tighter">
                    Activity Log | Page {pageIndex + 1} of {logPages.length}
                  </div>
                </div>
              </div>

              {/* Table Wrapper */}
              <div className="border border-invoice-black">
                <table className="w-full border-collapse text-[10px] uppercase">
                  <thead className="bg-invoice-gray-50 font-bold text-center text-invoice-black">
                    <tr>
                      <td className="border border-invoice-black p-3 w-20">Date</td>
                      <td className="border border-invoice-black p-3 min-w-[100px]">Vehicle No</td>
                      <td className="border border-invoice-black p-3 w-16">Chl No.</td>
                      <td className="border border-invoice-black p-3 w-16">Rate/Day</td>
                      <td className="border border-invoice-black p-3 w-16">Rate/Night</td>
                      <td className="border border-invoice-black p-3 min-w-[120px]">Work</td>
                      <td className="border border-invoice-black p-3 w-20">Amount</td>
                      <td className="border border-invoice-black p-3 w-16 text-invoice-blue font-bold">Bhatta</td>
                      {isEditable && <td className="border border-invoice-black p-1 w-8 print:hidden no-pdf-export"></td>}
                    </tr>
                  </thead>
                  <tbody>
                    {pageLogs.map((log) => {
                      const outlierWarning = isEditable ? getRowOutlierWarning(logs, log) : null;
                      return (
                      <tr key={log.id} style={{ pageBreakInside: 'avoid' }} className={`text-center group odd:bg-invoice-gray-50 h-[45px] break-inside-avoid ${outlierWarning ? 'bg-amber-50/60' : ''}`}>
                        <td className="border border-invoice-black p-2 align-middle">
                          <Text value={log.date} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'date', v) : null} placeholder="DD/MM" />
                        </td>
                        <td className="border border-invoice-black p-2 align-middle">
                          <Text value={log.vehicleNo} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'vehicleNo', v) : null} placeholder="MH-XX..." className="font-normal" />
                        </td>
                        <td className="border border-invoice-black p-2 align-middle">
                          <Text value={log.chlNo} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'chlNo', v) : null} />
                        </td>
                        <td className="border border-invoice-black p-2 align-middle">
                          <Text type="number" value={log.rateDay} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'rateDay', Number(v) || 0) : null} className="text-center" />
                        </td>
                        <td className="border border-invoice-black p-2 align-middle">
                          <Text type="number" value={log.rateNight} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'rateNight', Number(v) || 0) : null} className="text-center" />
                        </td>
                        <td className="border border-invoice-black p-0 align-middle text-left">
                          <Text value={log.work} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'work', v) : null} placeholder="DETAILS" className="font-normal px-2" />
                        </td>
                        <td className="border border-invoice-black p-2 align-middle font-normal italic text-black pdf-numeric whitespace-nowrap tabular-nums">
                          <div className="flex items-center justify-center gap-1">
                            <span>{(Number(log.amount) || 0).toLocaleString('en-IN')}</span>
                            {outlierWarning && (
                              <span
                                className="no-pdf-export print:hidden inline-flex items-center text-amber-600 cursor-help shrink-0"
                                title={`Check typo: ₹${outlierWarning.rowRatePerTrip.toLocaleString('en-IN')}/trip is ${outlierWarning.ratio}× higher than other rows' avg (₹${outlierWarning.avgOtherRatePerTrip.toLocaleString('en-IN')}/trip)`}
                              >
                                <AlertTriangle size={12} strokeWidth={2.5} />
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="border border-invoice-black p-2 align-middle text-invoice-blue font-normal bg-invoice-gray-50 pdf-numeric whitespace-nowrap tabular-nums">
                          <Text type="number" value={log.bhatta} onChange={isEditable ? (v: string) => onUpdateWorkLog?.(log.id, 'bhatta', Number(v) || 0) : null} className="font-normal text-center" />
                        </td>
                        {isEditable && (
                          <td className="border border-invoice-black p-1 align-middle print:hidden no-pdf-export text-center">
                            <button 
                              onClick={() => onDeleteWorkLog?.(log.id)}
                              className="text-red-400 hover:text-red-600 transition-all bg-transparent border-none cursor-pointer"
                            >
                              <TrashIcon />
                            </button>
                          </td>
                        )}
                      </tr>
                      );
                    })}
                    
                    {/* Final Totals row - ONLY ON LAST LOG PAGE */}
                    {isLastPage && (
                      <tr className="bg-invoice-gray-100 font-black text-[11px] text-invoice-black uppercase h-10">
                        <td colSpan={6} className="border border-invoice-black p-2 text-right">Final Total (Log Sheets):</td>
                        <td className="border border-invoice-black p-2 text-center font-black pdf-numeric whitespace-nowrap tabular-nums">
                          {runningTotalAmount.toLocaleString('en-IN')}
                        </td>
                        <td className="border border-invoice-black p-2 text-center text-invoice-blue font-black italic pdf-numeric whitespace-nowrap tabular-nums">
                          {runningTotalBhatta.toLocaleString('en-IN')}
                        </td>
                        {isEditable && <td className="border border-invoice-black p-1 print:hidden no-pdf-export"></td>}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Add Log Entry - Last Page Only */}
              {isEditable && isLastPage && (
                <div className="mt-8 print:hidden no-pdf-export">
                  <button 
                    onClick={onAddWorkLog}
                    className="flex items-center gap-2 text-[10px] font-black uppercase text-invoice-black border-2 border-invoice-gray-200 px-6 py-2.5 rounded-lg hover:bg-gray-50 bg-white shadow-sm transition-all cursor-pointer"
                  >
                    <PlusIcon /> Add Log Entry
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      });
    })()}
    </div>
  </div>
  );
});

InvoiceTemplate.displayName = 'InvoiceTemplate';
