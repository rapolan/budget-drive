import React, { useId } from 'react';

const BOX =
  'w-full min-w-0 rounded-xl border bg-surface px-3.5 text-base text-tx-primary focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary';
const edge = (problem?: string) => (problem ? 'border-status-danger-text' : 'border-edge-strong');
const LABEL = 'mb-1 block text-sm font-semibold text-tx-primary';

interface FieldProps {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  problem?: string;
  hint?: string;
  className?: string;
}

const useWords = ({ problem, hint }: Pick<FieldProps, 'problem' | 'hint'>) => {
  const id = useId();
  return {
    id,
    said: { 'aria-invalid': Boolean(problem) || undefined, 'aria-describedby': [problem && `${id}-problem`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined },
    words: (
      <>
        {hint && <p id={`${id}-hint`} className="mt-1 text-sm text-tx-secondary">{hint}</p>}
        {problem && <p id={`${id}-problem`} role="alert" className="mt-1 break-words text-sm font-medium text-status-danger-text">{problem}</p>}
      </>
    ),
  };
};

type InputProps = FieldProps & Pick<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'inputMode' | 'maxLength' | 'autoCapitalize' | 'required'>;

/** A label, its box, and what is wrong with it. Never kept by the browser: it is somebody else's. */
export const Field: React.FC<InputProps> = ({ label, name, value, onChange, problem, hint, className = '', ...input }) => {
  const { id, said, words } = useWords({ problem, hint });
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <input {...input} {...said} id={id} name={name} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" className={`${BOX} ${edge(problem)} h-[46px] appearance-none`} />
      {words}
    </div>
  );
};

export const TextField: React.FC<FieldProps> = ({ label, name, value, onChange, problem, hint, className = '' }) => {
  const { id, said, words } = useWords({ problem, hint });
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <textarea {...said} id={id} name={name} value={value} onChange={(e) => onChange(e.target.value)} rows={10} autoComplete="off" className={`${BOX} ${edge(problem)} block resize-y py-2.5 leading-6`} />
      {words}
    </div>
  );
};

export const Choice: React.FC<FieldProps & { children: React.ReactNode }> = ({ label, name, value, onChange, problem, hint, className = '', children }) => {
  const { id, said, words } = useWords({ problem, hint });
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select {...said} id={id} name={name} value={value} onChange={(e) => onChange(e.target.value)} className={`${BOX} ${edge(problem)} h-[46px]`}>{children}</select>
      {words}
    </div>
  );
};

/** Fields that belong together, under their own name. `quiet`: only read aloud. */
export const Group: React.FC<{ name: string; quiet?: boolean; children: React.ReactNode }> = ({ name, quiet, children }) => (
  <fieldset className="min-w-0">
    <legend className={quiet ? 'sr-only' : 'mb-2 text-[15px] font-semibold text-tx-secondary'}>{name}</legend>
    <div className="space-y-3">{children}</div>
  </fieldset>
);
