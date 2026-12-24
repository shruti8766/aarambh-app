export interface InvoiceItem {
  id: string;
  srNo: string;
  description: string;
  day: number;
  night: number;
  rateDay: number;
  rateNight: number;
  amount: number;
}

export interface WorkLogEntry {
  id: string;
  date: string;
  vehicleNo: string;
  chlNo: string;
  day: number;
  night: number;
  rateDay: number;
  rateNight: number;
  work: string;
  amount: number;
  bhatta: number;
}

export interface BankDetails {
  bankName: string;
  accountType: string;
  accountNo: string;
  ifscCode: string;
  branch: string;
}

export interface CompanyInfo {
  name: string;
  proprietor: string;
  contact: string;
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
}

export interface CustomerInfo {
  name: string;
  address: string;
  gstNo: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export interface Invoice {
  id: string;
  invoiceNo: string;
  date: string;
  work: string;
  hsnCode: string;
  company: CompanyInfo;
  customer: CustomerInfo;
  items: InvoiceItem[];
  workLogs: WorkLogEntry[];
  bankDetails: BankDetails;
  additionalBhatta: number;
  cgstRate: number;
  sgstRate: number;
  createdAt: number;
  status?: 'paid' | 'pending';
}

export type ExpenseCategory =
  | 'Diesel'
  | 'Repair & Spares'
  | 'Tyre'
  | 'Toll'
  | 'Site Expense'
  | 'Other';

export type ExpensePaymentMode =
  | 'Cash'
  | 'UPI'
  | 'Bank Transfer'
  | 'Credit at Pump';

export interface Expense {
  id: string;
  date: string; // YYYY-MM-DD
  vehicleNo: string;
  category: ExpenseCategory;
  litres: number | null;
  ratePerLitre: number | null;
  amount: number;
  paymentMode: ExpensePaymentMode;
  pumpOrVendor: string;
  notes: string;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export type WorkerRole = 'Operator' | 'Driver' | 'Helper' | 'Supervisor' | 'Other';
export type WorkerWageType = 'Monthly' | 'Daily';
export type WorkerStatus = 'Active' | 'Inactive';

export interface Worker {
  id: string;
  name: string;
  role: WorkerRole;
  phone: string;
  assignedVehicle: string;
  wageType: WorkerWageType;
  baseWage: number;
  status: WorkerStatus;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export type WorkerTransactionType =
  | 'Kharchi / Advance'
  | 'Bhatta'
  | 'Salary Paid'
  | 'Bonus'
  | 'Deduction';

export type WorkerPaymentMode = 'Cash' | 'UPI' | 'Bank Transfer';

export interface WorkerTransaction {
  id: string;
  workerId: string;
  date: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  type: WorkerTransactionType;
  daysWorked: number | null;
  amount: number;
  paymentMode: WorkerPaymentMode;
  notes: string;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export type VendorCategory =
  | 'Petrol Pump'
  | 'Hired Machinery'
  | 'Spare Parts & Repair'
  | 'Material Supplier'
  | 'Other';

export interface Vendor {
  id: string;
  name: string;
  category: VendorCategory;
  phone: string;
  vehicleOrMachine: string;
  notes: string;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export type VendorTransactionType = 'Bill / Credit' | 'Payment Made';

export type VendorPaymentMode =
  | 'Cash'
  | 'UPI'
  | 'Bank Transfer'
  | 'Cheque'
  | 'Credit';

export interface VendorTransaction {
  id: string;
  vendorId: string;
  date: string; // YYYY-MM-DD
  type: VendorTransactionType;
  amount: number;
  paymentMode: VendorPaymentMode;
  referenceNo: string;
  description: string;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export interface Client {
  id: string;
  companyName: string;
  contactPerson: string;
  phone: string;
  siteLocation: string;
  gstin: string;
  state: string;
  stateCode: string;
  address: string;
  notes: string;
  createdAt: string; // ISO timestamp
  updatedAt?: string;
}

export interface CloudNote {
  id: string;
  title: string;
  content: string;
  createdAt: string; // ISO timestamp
  updatedAt: string; // ISO timestamp
}
