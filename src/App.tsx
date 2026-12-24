import React, { useMemo, useState } from 'react';
import { Dashboard, DashboardTab } from './components/Dashboard';
import { InvoiceEditor } from './components/InvoiceEditor';
import { Invoice } from './types';
import { createDefaultInvoice } from './utils';
import { AppDataProvider, useAppData } from './context/AppDataContext';

type View = 'dashboard' | 'editor';

function AppShell() {
  const { cloudInvoices } = useAppData();
  const [view, setView] = useState<View>('dashboard');
  const [activeTab, setActiveTab] = useState<DashboardTab>('dashboard');
  const [currentInvoice, setCurrentInvoice] = useState<Invoice | null>(null);

  const lastInvoiceNo = useMemo(() => {
    const allNums: number[] = [];
    cloudInvoices.forEach((inv) => {
      const invNo = inv?.invoiceNo || '';
      const match = String(invNo).match(/INV-(\d+)/i);
      if (match) {
        allNums.push(parseInt(match[1], 10));
      }
    });
    if (allNums.length === 0) return 'INV-000';
    return `INV-${String(Math.max(...allNums)).padStart(3, '0')}`;
  }, [cloudInvoices]);

  const handleCreateNew = () => {
    let nextNo = 'INV-001';
    const match = lastInvoiceNo.match(/INV-(\d+)/i);
    if (match) {
      const nextVal = parseInt(match[1], 10) + 1;
      nextNo = `INV-${String(nextVal).padStart(3, '0')}`;
    }

    setCurrentInvoice(createDefaultInvoice(nextNo));
    setView('editor');
  };

  const handleEdit = (invoice: Invoice) => {
    setCurrentInvoice(invoice);
    setView('editor');
  };

  const handleBack = () => {
    setView('dashboard');
    setCurrentInvoice(null);
  };

  return (
    <div className="antialiased text-gray-900 font-sans">
      {view === 'dashboard' ? (
        <Dashboard
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onCreate={handleCreateNew}
          onEdit={handleEdit}
        />
      ) : (
        currentInvoice && (
          <InvoiceEditor
            initialInvoice={currentInvoice}
            onBack={handleBack}
          />
        )
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppDataProvider>
      <AppShell />
    </AppDataProvider>
  );
}
