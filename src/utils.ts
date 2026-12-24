
import { v4 as uuidv4 } from 'uuid';
import { format, isValid, parseISO } from 'date-fns';
import { Invoice, InvoiceItem, WorkLogEntry, Note } from './types';
import {
  LOGO_URL,
  LOGO_WIDTH_PX,
  LOGO_HEIGHT_PX,
  LOGO_SVG_DATA_URL,
  STAMP_URL,
  STAMP_WIDTH_PX,
  STAMP_HEIGHT_PX,
} from './constants';

const STORAGE_KEY = 'aarambh_infra_invoices';
const NOTES_KEY = 'aarambh_infra_notes';

export const logoDataUrlCache: { [key: string]: string } = {};

export interface InvoiceTotalsResult {
  subtotalBeforeTax: number;
  totalBhattaFromLogs: number;
  cgstAmount: number;
  sgstAmount: number;
  totalTaxAmount: number;
  additionalBhatta: number;
  totalAfterTax: number;
  grandTotalRounded: number;
  // Backward-compatible aliases
  totalBeforeTax: number;
  cgst: number;
  sgst: number;
  totalTax: number;
}

export interface RowOutlierWarning {
  isOutlier: boolean;
  trips: number;
  rowRatePerTrip: number;
  avgOtherRatePerTrip: number;
  ratio: number;
}

/**
 * Strip all oklch and modern CSS color functions from element and add safe color overrides
 * This prevents html2pdf from crashing on unsupported color functions
 */
export const convertModernColorsToHex = (element: HTMLElement): void => {
  // 1. Create a style tag that overrides all colors with safe values
  const style = document.createElement('style');
  style.textContent = `
    * {
      --color-primary: #000000 !important;
      --color-secondary: #ffffff !important;
      --text-color: #000000 !important;
      color: #000000 !important;
      border-color: #000000 !important;
      background-color: transparent !important;
    }
    /* Safe overrides for common Tailwind classes that might use oklch */
    .bg-invoice-white { background-color: #ffffff !important; }
    .bg-invoice-gray-50 { background-color: #f9fafb !important; }
    .bg-invoice-gray-100 { background-color: #f3f4f6 !important; }
    .bg-invoice-gray-200 { background-color: #e5e7eb !important; }
    .border-invoice-black { border-color: #000000 !important; }
    .border-invoice-gray-200 { border-color: #e5e7eb !important; }
    .text-invoice-black { color: #000000 !important; }
    .text-invoice-blue { color: #1e3a8a !important; }
    .text-invoice-gray-200 { color: #e5e7eb !important; }
  `;
  element.appendChild(style);

  // 2. Recursively clean inline styles
  const walk = (el: Element) => {
    const inlineStyle = el.getAttribute('style') || '';

    // Remove any oklch, oklab, lch, lab, hwb color functions
    if (/oklch|oklab|lch\(|lab\(|hwb\(/.test(inlineStyle)) {
      const cleanedStyle = inlineStyle
        .split(';')
        .filter(prop => {
          if (!prop.trim()) return false;
          const value = prop.split(':').slice(1).join(':').trim();

          // Remove any property with modern color functions
          if (/oklch|oklab|lch\(|lab\(|hwb\(/.test(value)) {
            return false;
          }
          return true;
        })
        .join(';');

      if (cleanedStyle.trim()) {
        el.setAttribute('style', cleanedStyle);
      } else {
        el.removeAttribute('style');
      }
    }

    // Process all children
    Array.from(el.children).forEach(child => walk(child));
  };

  walk(element);
};

/**
 * Load the same-origin local /logo.png and convert it to an inline Base64 Data URL
 * so html2canvas always renders it crisply with zero CORS issues.
 */
export const getLogoAsDataUrl = async (): Promise<string> => {
  const cacheKey = LOGO_URL;

  if (logoDataUrlCache[cacheKey]) {
    return logoDataUrlCache[cacheKey];
  }

  try {
    const response = await fetch(LOGO_URL, { cache: 'force-cache' });
    if (!response.ok) {
      throw new Error(`Failed to fetch logo: ${response.status}`);
    }
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
          resolve(reader.result);
        } else {
          reject(new Error('Invalid data URL generated for logo'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
    logoDataUrlCache[cacheKey] = dataUrl;
    return dataUrl;
  } catch (error) {
    console.warn('Could not convert /logo.png to Base64 data URL, using fallback:', error);
    return LOGO_URL || LOGO_SVG_DATA_URL;
  }
};

/**
 * Load the same-origin local /stamp.png and convert it to an inline Base64 Data URL
 * so html2canvas always renders the proprietor stamp in PDFs with zero CORS issues.
 */
export const getStampAsDataUrl = async (): Promise<string> => {
  const cacheKey = STAMP_URL;

  if (logoDataUrlCache[cacheKey]) {
    return logoDataUrlCache[cacheKey];
  }

  try {
    const response = await fetch(STAMP_URL, { cache: 'force-cache' });
    if (!response.ok) {
      throw new Error(`Failed to fetch stamp: ${response.status}`);
    }
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
          resolve(reader.result);
        } else {
          reject(new Error('Invalid data URL generated for stamp'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
    logoDataUrlCache[cacheKey] = dataUrl;
    return dataUrl;
  } catch (error) {
    console.warn('Could not convert /stamp.png to Base64 data URL, using direct path:', error);
    return STAMP_URL;
  }
};

/**
 * Wait until every <img> inside a container reports complete && naturalWidth > 0.
 */
export const waitForImagesLoaded = async (root: HTMLElement, timeoutMs = 8000): Promise<void> => {
  const images = Array.from(root.getElementsByTagName('img'));
  await Promise.all(
    images.map(async (img) => {
      if (img.complete && img.naturalWidth > 0) {
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => {});
        }
        return;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          img.removeEventListener('load', onLoad);
          img.removeEventListener('error', onError);
          resolve();
        };
        const onLoad = () => done();
        const onError = () => {
          console.warn('Image failed to load for PDF:', img.src);
          done();
        };
        const timer = setTimeout(done, timeoutMs);
        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
      });

      if (img.complete && img.naturalWidth > 0 && typeof img.decode === 'function') {
        await img.decode().catch(() => {});
      }
    })
  );
};

/**
 * Format YYYY-MM-DD strings as dd-MM-yyyy for PDF display.
 */
const formatDateForPdf = (raw: string): string => {
  if (!raw) return '';
  try {
    const parsed = parseISO(raw);
    if (isValid(parsed)) {
      return format(parsed, 'dd-MM-yyyy');
    }
  } catch {
    // ignore parse failure and return original string
  }
  return raw;
};

/**
 * Build a sanitized off-screen clone of an invoice element ready for html2pdf().
 * - Inlines the company logo as a Base64 data URL with explicit pixel dimensions
 * - Replaces <input>/<textarea> controls with static <div> nodes without clipping currency/commas/digits
 * - Removes .no-pdf-export elements ONLY inside the clone (leaving the live UI untouched)
 */
export const preparePdfClone = async (
  sourceElement: HTMLElement
): Promise<{ exportContainer: HTMLDivElement; clone: HTMLElement; cleanup: () => void }> => {
  // 1. Pre-load inline Base64 logo + stamp and wait for live images to finish loading
  const [logoDataUrl, stampDataUrl] = await Promise.all([
    getLogoAsDataUrl(),
    getStampAsDataUrl(),
    waitForImagesLoaded(sourceElement)
  ]);

  // 2. Mount off-screen A4-width container (96dpi A4 width = 794px)
  const exportContainer = document.createElement('div');
  exportContainer.style.position = 'fixed';
  exportContainer.style.left = '-9999px';
  exportContainer.style.top = '0';
  exportContainer.style.width = '794px';
  exportContainer.style.backgroundColor = '#ffffff';
  document.body.appendChild(exportContainer);

  const clone = sourceElement.cloneNode(true) as HTMLElement;
  clone.style.width = '794px';
  clone.style.margin = '0 auto';
  clone.style.boxShadow = 'none';
  clone.style.position = 'relative';
  clone.style.left = '0';
  clone.style.top = '0';
  clone.style.transform = 'none';
  clone.style.backgroundColor = '#ffffff';

  exportContainer.appendChild(clone);

  // 3. Remove UI-only elements (.no-pdf-export) exclusively from the clone
  clone.querySelectorAll('.no-pdf-export').forEach((el) => {
    el.remove();
  });

  // 4. Inline logo & stamp images with Base64 data URLs + explicit dimensions
  const clonedImages = Array.from(clone.getElementsByTagName('img'));
  clonedImages.forEach((img) => {
    const isStamp =
      img.getAttribute('data-invoice-stamp') === 'true' ||
      img.alt.toLowerCase().includes('stamp') ||
      (img.getAttribute('src') || '').toLowerCase().includes('stamp.png');

    if (isStamp) {
      img.src = stampDataUrl.startsWith('data:image/') ? stampDataUrl : STAMP_URL;
      img.removeAttribute('srcset');
      img.setAttribute('width', String(STAMP_WIDTH_PX));
      img.setAttribute('height', String(STAMP_HEIGHT_PX));
      img.style.width = `${STAMP_WIDTH_PX}px`;
      img.style.height = `${STAMP_HEIGHT_PX}px`;
      img.style.maxWidth = 'none';
      img.style.objectFit = 'contain';
      img.style.display = 'block';
      img.style.transform = 'rotate(-12deg)';
      img.style.transformOrigin = 'center center';
      img.style.opacity = '0.9';
      img.style.mixBlendMode = 'multiply';
      img.style.visibility = 'visible';
      return;
    }

    const isLogo =
      img.getAttribute('data-invoice-logo') === 'true' ||
      img.alt.toLowerCase().includes('logo') ||
      img.getAttribute('src')?.includes('logo.png');

    if (isLogo && logoDataUrl.startsWith('data:image/')) {
      img.src = logoDataUrl;
    } else if (isLogo) {
      img.src = LOGO_URL;
    }

    img.removeAttribute('srcset');
    img.setAttribute('width', String(LOGO_WIDTH_PX));
    img.setAttribute('height', String(LOGO_HEIGHT_PX));
    img.style.width = `${LOGO_WIDTH_PX}px`;
    img.style.height = `${LOGO_HEIGHT_PX}px`;
    img.style.minWidth = `${LOGO_WIDTH_PX}px`;
    img.style.minHeight = `${LOGO_HEIGHT_PX}px`;
    img.style.objectFit = 'contain';
    img.style.display = 'block';
    img.style.opacity = '1';
    img.style.visibility = 'visible';
  });

  // 5. Replace all inputs & textareas with static divs, syncing live DOM values carefully
  const sourceInputs = Array.from(sourceElement.querySelectorAll('input, textarea')) as (
    | HTMLInputElement
    | HTMLTextAreaElement
  )[];
  const clonedInputs = Array.from(clone.querySelectorAll('input, textarea')) as (
    | HTMLInputElement
    | HTMLTextAreaElement
  )[];

  // Note: some source inputs may have been inside .no-pdf-export which we removed in the clone,
  // so filter source inputs with the exact same rule to keep indices aligned.
  const visibleSourceInputs = sourceInputs.filter((el) => !el.closest('.no-pdf-export'));

  clonedInputs.forEach((inputEl, idx) => {
    const liveEl = visibleSourceInputs[idx];
    const rawVal = liveEl ? liveEl.value : inputEl.value;
    const isDateInput = inputEl.tagName === 'INPUT' && (inputEl as HTMLInputElement).type === 'date';
    const isNumberInput = inputEl.tagName === 'INPUT' && (inputEl as HTMLInputElement).type === 'number';
    const isTextarea = inputEl.tagName === 'TEXTAREA';

    const displayVal = isDateInput ? formatDateForPdf(rawVal) : rawVal ?? '';
    const classes = inputEl.className || '';
    const isCentered = classes.includes('text-center');
    const isRight = classes.includes('text-right');
    const isInline = classes.includes('inline-block');

    const div = document.createElement('div');
    div.textContent = displayVal;

    // Strip narrow fixed width / clipping classes that can slice off digits or currency symbols
    const safeClasses = classes
      .replace(/\bw-\d+\b/g, '')
      .replace(/\boverflow-hidden\b/g, '')
      .replace(/\bplaceholder:[^\s]+/g, '')
      .replace(/\bresize-none\b/g, '');

    div.className = safeClasses;
    div.style.whiteSpace = isTextarea ? 'pre-wrap' : 'nowrap';
    div.style.wordBreak = isTextarea ? 'break-word' : 'normal';
    div.style.overflow = 'visible';
    div.style.display = isInline ? 'inline-flex' : 'flex';
    div.style.alignItems = isTextarea ? 'flex-start' : 'center';
    div.style.justifyContent = isCentered ? 'center' : isRight ? 'flex-end' : 'flex-start';
    div.style.width = isInline ? 'auto' : '100%';
    div.style.minWidth = isNumberInput || isInline ? 'max-content' : '0';
    div.style.padding = isNumberInput || isInline ? '0 2px' : '0';
    div.style.minHeight = isTextarea ? '1.4em' : '1.25em';
    div.style.lineHeight = '1.35';
    div.style.fontVariantNumeric = 'tabular-nums';
    div.style.color = '#000000';
    div.style.border = 'none';
    div.style.backgroundColor = 'transparent';
    div.style.transform = 'none';

    inputEl.parentNode?.replaceChild(div, inputEl);
  });

  // 6. Strip modern CSS color functions & add crisp PDF style overrides
  convertModernColorsToHex(clone);

  const forceStyle = document.createElement('style');
  forceStyle.textContent = `
    * {
      color: #000000 !important;
      opacity: 1 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      font-family: "Inter", Arial, sans-serif !important;
    }
    .bg-invoice-white, .pdf-page-1, .pdf-page-2, #invoice-paper {
      background-color: #ffffff !important;
    }
    .bg-invoice-gray-50 {
      background-color: #f9fafb !important;
    }
    .bg-invoice-gray-100 {
      background-color: #f3f4f6 !important;
    }
    .bg-invoice-gray-200 {
      background-color: #e5e7eb !important;
    }
    .text-invoice-blue {
      color: #1e3a8a !important;
    }
    .border, .border-b, .border-t, .border-r, .border-l, .border-b-2 {
      border-color: #000000 !important;
    }
    [class*="text-zinc-"], [class*="text-gray-"] {
      color: #000000 !important;
    }
    img {
      display: block !important;
      opacity: 1 !important;
      visibility: visible !important;
    }
    .pdf-numeric {
      white-space: nowrap !important;
      font-variant-numeric: tabular-nums !important;
      overflow: visible !important;
    }
  `;
  clone.appendChild(forceStyle);

  // 7. Wait for cloned Base64 images to decode completely before html2canvas captures
  await waitForImagesLoaded(clone);

  const cleanup = () => {
    if (exportContainer.parentNode) {
      exportContainer.parentNode.removeChild(exportContainer);
    }
  };

  return { exportContainer, clone, cleanup };
};

export const calculateItemAmount = (item: Pick<InvoiceItem, 'day' | 'night' | 'rateDay' | 'rateNight'>) => {
  const dayPaise = Math.round((Number(item?.day) || 0) * (Number(item?.rateDay) || 0) * 100);
  const nightPaise = Math.round((Number(item?.night) || 0) * (Number(item?.rateNight) || 0) * 100);
  return (dayPaise + nightPaise) / 100;
};

export const calculateWorkLogAmount = (log: Pick<WorkLogEntry, 'rateDay' | 'rateNight'>) => {
  const rateDayPaise = Math.round((Number(log?.rateDay) || 0) * 100);
  const rateNightPaise = Math.round((Number(log?.rateNight) || 0) * 100);
  return (rateDayPaise + rateNightPaise) / 100;
};

/**
 * Sum a numeric field across work logs using integer paise to prevent
 * string concatenation or IEEE-754 floating-point drift.
 */
export const sumWorkLogField = (
  workLogs: WorkLogEntry[] = [],
  field: 'rateDay' | 'rateNight' | 'amount' | 'bhatta'
): number => {
  const safeLogs = Array.isArray(workLogs) ? workLogs : [];
  const totalPaise = safeLogs.reduce(
    (sum, row) => sum + Math.round((Number(row?.[field]) || 0) * 100),
    0
  );
  return totalPaise / 100;
};

/**
 * Parse a GST percentage cleanly without ever treating 0 as falsy or producing NaN.
 * - undefined / null -> fallback (defaults to 0 in calculator, 9 for missing legacy invoice fields)
 * - '' -> 0
 * - finite non-negative number -> that number (so 0 stays 0)
 * - NaN / invalid / negative -> 0
 */
export const parseGstRate = (val: unknown, fallback = 0): number => {
  if (val === null || val === undefined) return fallback;
  if (val === '') return 0;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : 0;
};

/**
 * Pure, bulletproof GST & Invoice total calculation engine using integer paise.
 * Zero string concatenation, zero floating-point drift, 0% GST fully supported.
 */
export const calculateInvoiceTotals = (
  workLogs: WorkLogEntry[] = [],
  cgstPercent: number | string | null | undefined = 0,
  sgstPercent: number | string | null | undefined = 0,
  additionalBhatta: number | string | null | undefined = 0
): InvoiceTotalsResult => {
  const safeLogs = Array.isArray(workLogs) ? workLogs : [];
  const safeCgstPercent = parseGstRate(cgstPercent, 0);
  const safeSgstPercent = parseGstRate(sgstPercent, 0);
  const rawAdditional = additionalBhatta === '' || additionalBhatta === null || additionalBhatta === undefined ? 0 : Number(additionalBhatta);
  const additionalBhattaPaise = Math.round((Number.isFinite(rawAdditional) ? rawAdditional : 0) * 100);

  const subtotalPaise = safeLogs.reduce((sum, row) => {
    const n = Number(row?.amount);
    return sum + Math.round((Number.isFinite(n) ? n : 0) * 100);
  }, 0);
  const totalBhattaFromLogsPaise = safeLogs.reduce((sum, row) => {
    const n = Number(row?.bhatta);
    return sum + Math.round((Number.isFinite(n) ? n : 0) * 100);
  }, 0);

  const subtotalBeforeTax = subtotalPaise / 100;
  const totalBhattaFromLogs = totalBhattaFromLogsPaise / 100;
  const safeAdditionalBhatta = additionalBhattaPaise / 100;

  // Tax calculations performed in integer paise to avoid floating-point drift
  const cgstPaise = safeCgstPercent === 0 ? 0 : Math.round((subtotalPaise * safeCgstPercent) / 100);
  const sgstPaise = safeSgstPercent === 0 ? 0 : Math.round((subtotalPaise * safeSgstPercent) / 100);
  const cgstAmount = cgstPaise / 100;
  const sgstAmount = sgstPaise / 100;
  const totalTaxAmount = Number((cgstAmount + sgstAmount).toFixed(2));
  const totalAfterTax = Number(
    ((subtotalPaise + cgstPaise + sgstPaise + additionalBhattaPaise + totalBhattaFromLogsPaise) / 100).toFixed(2)
  );
  const grandTotalRounded = Math.round(totalAfterTax);

  return {
    subtotalBeforeTax,
    totalBhattaFromLogs,
    cgstAmount,
    sgstAmount,
    totalTaxAmount,
    additionalBhatta: safeAdditionalBhatta,
    totalAfterTax,
    grandTotalRounded,
    // Legacy aliases
    totalBeforeTax: subtotalBeforeTax,
    cgst: cgstAmount,
    sgst: sgstAmount,
    totalTax: totalTaxAmount
  };
};

export const calculateTotals = (invoice: Invoice): InvoiceTotalsResult => {
  return calculateInvoiceTotals(
    invoice?.workLogs || [],
    invoice?.cgstRate ?? 9,
    invoice?.sgstRate ?? 9,
    invoice?.additionalBhatta ?? 0
  );
};

/**
 * Extract effective trip/unit count from a work log row.
 * Prefers explicit "<n> trip(s)" text inside work description, otherwise falls back to day + night (min 1).
 */
export const getWorkLogTripCount = (log: WorkLogEntry): number => {
  const workText = typeof log?.work === 'string' ? log.work : '';
  const match = workText.match(/(\d+(?:\.\d+)?)\s*trips?\b/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const dayNight = (Number(log?.day) || 0) + (Number(log?.night) || 0);
  return dayNight > 0 ? dayNight : 1;
};

/**
 * Detect potential extra-zero typos on Page 2 Activity Log Sheet.
 * Flags a row if its per-trip amount is strictly more than 3× higher than
 * the weighted average per-trip rate of the other positive rows on the same invoice.
 */
export const getRowOutlierWarning = (
  logs: WorkLogEntry[],
  targetLog: WorkLogEntry
): RowOutlierWarning | null => {
  const rowAmount = Number(targetLog?.amount) || 0;
  if (rowAmount <= 0 || !Array.isArray(logs) || logs.length < 2) return null;

  const otherLogs = logs.filter((l) => l.id !== targetLog.id && (Number(l?.amount) || 0) > 0);
  if (otherLogs.length === 0) return null;

  const otherTotalPaise = otherLogs.reduce(
    (sum, l) => sum + Math.round((Number(l?.amount) || 0) * 100),
    0
  );
  const otherTotalTrips = otherLogs.reduce((sum, l) => sum + getWorkLogTripCount(l), 0);
  if (otherTotalTrips <= 0 || otherTotalPaise <= 0) return null;

  const avgOtherRatePerTrip = otherTotalPaise / 100 / otherTotalTrips;
  const trips = getWorkLogTripCount(targetLog);
  const rowRatePerTrip = rowAmount / trips;
  const ratio = rowRatePerTrip / avgOtherRatePerTrip;

  if (ratio > 3) {
    return {
      isOutlier: true,
      trips,
      rowRatePerTrip: Number(rowRatePerTrip.toFixed(2)),
      avgOtherRatePerTrip: Number(avgOtherRatePerTrip.toFixed(2)),
      ratio: Number(ratio.toFixed(1))
    };
  }

  return null;
};

export const getInvoices = (): Invoice[] => {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored ? JSON.parse(stored) : [];
};

export const saveInvoice = (invoice: Invoice) => {
  const invoices = getInvoices();
  const index = invoices.findIndex(i => i.id === invoice.id);
  if (index >= 0) {
    invoices[index] = invoice;
  } else {
    invoices.push(invoice);
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(invoices));
};

export const deleteInvoice = (id: string) => {
  const invoices = getInvoices().filter(i => i.id !== id);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(invoices));
};

export const getNotes = (): Note[] => {
  const stored = localStorage.getItem(NOTES_KEY);
  return stored ? JSON.parse(stored) : [];
};

export const saveNote = (note: Note) => {
  const notes = getNotes();
  const index = notes.findIndex(n => n.id === note.id);
  if (index >= 0) {
    notes[index] = note;
  } else {
    notes.push(note);
  }
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
};

export const deleteNote = (id: string) => {
  const notes = getNotes().filter(n => n.id !== id);
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
};

export const createDefaultInvoice = (nextInvoiceNo: string = ''): Invoice => {
  return {
    id: uuidv4(),
    invoiceNo: nextInvoiceNo,
    date: new Date().toISOString().split('T')[0],
    work: '',
    hsnCode: '',
    company: {
      name: 'AARAMBH INFRA.',
      proprietor: 'Pro.Suraj Gaikwad',
      contact: '930951-246',
      address: 'Sai Nagar, Kondhwa BK, Pune -411048',
      gstin: '',
      state: 'Maharashtra',
      stateCode: '12'
    },
    customer: {
      name: '',
      address: '',
      gstNo: ''
    },
    items: [],
    workLogs: [
      { 
        id: uuidv4(), 
        date: new Date().toISOString().split('T')[0], 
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
    ],
    bankDetails: {
      bankName: '',
      accountType: '',
      accountNo: '',
      ifscCode: '',
      branch: ''
    },
    additionalBhatta: 0,
    cgstRate: 9,
    sgstRate: 9,
    createdAt: Date.now()
  };
};
