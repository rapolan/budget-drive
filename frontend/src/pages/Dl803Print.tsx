import React from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { certificateStockApi } from '@/api';
import { FORM_TYPE_LABELS } from '@/api/certificateStock';
import { Button, LoadingSpinner } from '@/components/common';
import { formatCalendarDate } from '@/utils/timeFormat';

/**
 * DL 803 data for one batch (docs/ARCHITECTURE.md §74): a bare page (no
 * app shell) to print, plus the same rows as CSV. Only stored fields - the
 * student's name, address, date of birth and permit number are read from
 * the student record for a form issued to them, nothing else is invented.
 * Office only (owner/admin/staff).
 */
export const Dl803PrintPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['certificate-stock', 'dl803', id],
    queryFn: () => certificateStockApi.dl803(id as string),
    enabled: !!id,
  });
  const csv = useMutation({
    mutationFn: () => certificateStockApi.dl803Csv(id as string),
    onSuccess: (blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = data ? `dl803-${data.batch.firstSerial}-${data.batch.lastSerial}.csv` : 'dl803.csv';
      a.click();
      URL.revokeObjectURL(url);
    },
  });

  return (
    <div className="font-document min-h-screen bg-white text-black p-6 print:p-0">
      {isLoading && (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      )}
      {isError && <p className="text-sm text-status-danger-text text-center py-12">Couldn&apos;t load this batch.</p>}
      {data && (
        <div className="mx-auto max-w-5xl space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold">DL 803 data · {FORM_TYPE_LABELS[data.batch.formType]}</h1>
              <p className="text-sm">
                Serials {data.batch.firstSerial} to {data.batch.lastSerial} · {data.batch.quantity} forms · received{' '}
                {formatCalendarDate(data.batch.receivedOn)}
              </p>
            </div>
            <div className="flex gap-2 print:hidden">
              <Button variant="secondary" size="sm" onClick={() => csv.mutate()} loading={csv.isPending}>
                <Download className="h-4 w-4" />
                CSV
              </Button>
              <Button size="sm" onClick={() => window.print()}>
                <Printer className="h-4 w-4" />
                Print
              </Button>
            </div>
          </div>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                {['Serial', 'Status', 'Student name', 'Student address', 'Date of birth', 'Permit number', 'Date issued', 'Note'].map((h) => (
                  <th key={h} className="border border-gray-400 px-2 py-1 text-left font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.serialNumber}>
                  <td className="border border-gray-400 px-2 py-1 font-mono">{r.serialNumber}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.status}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.studentName ?? ''}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.studentAddress ?? ''}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.dateOfBirth ?? ''}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.permitNumber ?? ''}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.dateIssued ?? ''}</td>
                  <td className="border border-gray-400 px-2 py-1">{r.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
