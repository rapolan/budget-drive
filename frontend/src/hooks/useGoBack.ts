import { useLocation, useNavigate } from 'react-router-dom';

/** The way back to wherever the person came from; opened by its address: to `otherwise`. */
export function useGoBack(otherwise: string) {
  const navigate = useNavigate();
  const { key } = useLocation();
  return () => {
    // The router numbers its places in the browser's history.
    const at = (window.history.state as { idx?: number } | null)?.idx;
    if (at === undefined ? key !== 'default' : at > 0) navigate(-1);
    else navigate(otherwise, { replace: true });
  };
}
