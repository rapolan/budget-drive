import React from 'react';
import { CertificateStockSection } from '@/components/certificates/stock/CertificateStockSection';
import { stockPermissionsFor } from '@/components/certificates/stock/stockPermissions';
import { useAuth } from '@/contexts/AuthContext';

/**
 * Certificate stock for the viewer role (docs/ARCHITECTURE.md §74):
 * batches, reconcile counts, who holds which forms and the serial list,
 * read-only and with no student data (the server leaves names out for a
 * viewer). The office uses the Stock tab of the Certificates page instead.
 */
export const CertificateStockViewPage: React.FC = () => {
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-tx-primary">Certificate stock</h1>
        <p className="mt-1 text-sm text-tx-muted">Every batch of DMV certificate forms received, and where each form is now. Read-only.</p>
      </div>
      <CertificateStockSection permissions={stockPermissionsFor(user?.role)} />
    </div>
  );
};
