import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { useGoBack } from '@/hooks/useGoBack';
import { Button } from './Button';

/** The round arrow of a page with an address of its own: back to where the person was, or to `otherwise` when the address was opened first. */
export const RoundBack: React.FC<{ otherwise: string }> = ({ otherwise }) => (
  <Button variant="secondary" aria-label="Back" title="Back" className="!w-11 shrink-0 !px-0 !text-tx-primary" onClick={useGoBack(otherwise)}>
    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
  </Button>
);
