import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { certificatesApi } from '@/api';
import { Button, LoadingSpinner } from '@/components/common';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { CertificateDocument } from './CertificateDocument';

interface CertificateViewProps {
  certificateId: string;
  onClose: () => void;
}

/**
 * A self-contained digital reference copy of a certificate's record - NOT
 * a compliance-grade reproduction of the physical DMV form (DL 400D),
 * which the school prints and hands to the student. Fetches its own data
 * from a certificate id, so it can be dropped into any surface (today: the
 * Certificates page log; a student-record entry point is a planned
 * follow-up) with no rebuild - just a new call site passing certificateId.
 *
 * Print opens the dedicated /certificates/:id/print route in a new tab
 * rather than printing this window in place: a fixed-position, scroll-
 * clipped window fights Chromium's print pagination (content gets
 * truncated or mis-paginated depending on how the CSS is coerced around
 * it). The print route renders the exact same CertificateDocument on a
 * bare page with no window around it, so print() there just works.
 */
export const CertificateView: React.FC<CertificateViewProps> = ({ certificateId, onClose }) => {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['certificates', 'detail', certificateId],
    queryFn: () => certificatesApi.getDetail(certificateId),
  });

  const certificate = data?.data;

  return (
    <GlassWindow
      title="Certificate"
      line="Digital reference copy"
      width="2xl"
      closeLabel="Close certificate"
      onClose={onClose}
      justShows
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          {certificate && (
            <Button onClick={() => window.open(`/certificates/${certificateId}/print`, '_blank', 'noopener')}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print
            </Button>
          )}
        </>
      }
    >
      {isLoading && (
        <WindowCard className="flex justify-center !py-12">
          <LoadingSpinner />
        </WindowCard>
      )}
      {isError && (
        <WindowCard className="!py-12 text-center !text-status-danger-text">Couldn&apos;t load this certificate.</WindowCard>
      )}
      {/* The paper itself, as it is printed: it brings its own card. */}
      {certificate && <div className="[overflow-wrap:anywhere]"><CertificateDocument certificate={certificate} /></div>}
    </GlassWindow>
  );
};
