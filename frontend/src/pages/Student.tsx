import React, { useEffect, useRef } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/common/Button';
import { PageCorner } from '@/components/layout/pageBar';
import { ROUND, StudentRecord } from '@/components/students/page/StudentRecord';
import { onceOnThePage } from '@/hooks/useBackCloses';

/** The way back to wherever the person came from; opened by its address: to Students. */
function useGoBack() {
  const navigate = useNavigate();
  const { key } = useLocation();
  return () => {
    // The router numbers its places in the browser's history.
    const at = (window.history.state as { idx?: number } | null)?.idx;
    if (at === undefined ? key !== 'default' : at > 0) navigate(-1);
    else navigate('/students', { replace: true });
  };
}

const BackRound: React.FC = () => (
  <Button variant="secondary" aria-label="Back" title="Back" className={ROUND} onClick={useGoBack()}>
    <ChevronLeft className="h-5 w-5" aria-hidden="true" />
  </Button>
);

/** /students/:id. Another student is another page: nothing of the last one stays. */
export const StudentPage: React.FC = () => {
  const { id = '' } = useParams();
  return <OneStudent key={id} id={id} />;
};

/** A student's own page (docs/ARCHITECTURE.md §111). What is on it is StudentRecord's, shared with Side by side (§115). */
const OneStudent: React.FC<{ id: string }> = ({ id }) => {
  const navigate = useNavigate();
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = topRef.current?.closest('main');
    if (area) area.scrollTop = 0;
  }, []);
  return (
    <div ref={topRef}>
      <PageCorner />
      <StudentRecord id={id} back={<BackRound />} onDeleted={() => onceOnThePage(() => navigate('/students', { replace: true }))} />
    </div>
  );
};
