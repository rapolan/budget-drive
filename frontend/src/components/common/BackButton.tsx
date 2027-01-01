import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { Button } from './Button';

interface BackButtonProps {
  /** Left out: the page that was open before this one. */
  to?: string;
}

/** The round arrow beside the title of a page, as on a student's page: <PageHeader back={<BackButton />}>. */
export const BackButton: React.FC<BackButtonProps> = ({ to }) => {
  const navigate = useNavigate();
  return (
    <Button
      variant="secondary"
      aria-label="Back"
      title="Back"
      className="!w-11 shrink-0 !px-0 !text-tx-primary"
      onClick={() => (to ? navigate(to) : navigate(-1))}
    >
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
  );
};
