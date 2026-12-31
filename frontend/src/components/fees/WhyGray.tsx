import React from 'react';

/**
 * Why the button beside it is gray; its `aria-describedby` is this `id`. First in the
 * footer and drawn under the buttons, as the main button has to be the last one there.
 */
export const WhyGray: React.FC<{ id: string; why: string | null }> = ({ id, why }) =>
  why && (
    <p id={id} className="order-last basis-full text-center text-sm text-tx-secondary">
      {why}
    </p>
  );
