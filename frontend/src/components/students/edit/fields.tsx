import React, { useId } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/common/Button';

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

/** Hours that can be typed, or go by half an hour. The buttons stay above 0. */
export const HoursStepper: React.FC<Omit<FieldProps, 'hint'> & { describedBy?: string }> = ({ label, name, value, onChange, problem, describedBy, className = '' }) => {
  const { id, said, words } = useWords({ problem });
  const now = Number(value) || 0;
  const step = (by: number) => {
    if (now + by > 0) onChange(String(now + by));
  };
  const side = '!w-11 shrink-0 !px-0 !text-tx-primary';
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className={`flex h-[46px] items-center rounded-xl border bg-surface focus-within:border-primary ${edge(problem)}`}>
        <Button variant="ghost" className={side} aria-label="Half an hour less" onClick={() => step(-0.5)}><Minus className="h-4 w-4" aria-hidden="true" /></Button>
        <input
          {...said} aria-describedby={[said['aria-describedby'], describedBy].filter(Boolean).join(' ') || undefined}
          id={id} name={name} value={value} onChange={(e) => onChange(e.target.value)} inputMode="decimal" autoComplete="off"
          className="h-11 w-0 min-w-0 flex-1 rounded-lg bg-transparent text-right text-base text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
        <span aria-hidden="true" className="flex-auto pl-1 text-base text-tx-primary">{now === 1 ? 'hour' : 'hours'}</span>
        <Button variant="ghost" className={side} aria-label="Half an hour more" onClick={() => step(0.5)}><Plus className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
      {words}
    </div>
  );
};

/** One of a few, all of them in sight. The one chosen has a check mark too. */
export const OneOf: React.FC<Omit<FieldProps, 'hint' | 'className'> & { options: { value: string; word: string }[] }> = ({ label, name, value, onChange, problem, options }) => {
  const { id, said, words } = useWords({ problem });
  return (
    <div role="radiogroup" aria-labelledby={id} tabIndex={-1} {...said} className="rounded-xl focus:outline-none">
      <span id={id} className={LABEL}>{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className="relative cursor-pointer">
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="peer sr-only" />
            <span className={`flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-[15px] peer-checked:border-primary peer-checked:bg-accent-soft peer-checked:font-semibold peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary ${edge(problem)} text-tx-primary`}>
              {value === option.value && <Check className="h-4 w-4" aria-hidden="true" />}
              {option.word}
            </span>
          </label>
        ))}
      </div>
      {words}
    </div>
  );
};

/** Something to confirm, with room for a finger. */
export const Tick: React.FC<Pick<FieldProps, 'name' | 'problem'> & { checked: boolean; onChange: (ticked: boolean) => void; children: React.ReactNode }> = ({ name, problem, checked, onChange, children }) => {
  const { said, words } = useWords({ problem });
  return (
    <div>
      <label className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-[15px] leading-5 text-tx-primary ${edge(problem)}`}>
        <input type="checkbox" {...said} name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-[22px] w-[22px] shrink-0 accent-primary" />
        {children}
      </label>
      {words}
    </div>
  );
};
