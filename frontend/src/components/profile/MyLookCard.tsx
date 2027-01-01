import React, { useId, useState } from 'react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useMyLook } from '@/hooks/useMyLook';
import { changeMyLook, getMyLook, type Look, type LookMode } from '@/utils/myLook';
import { COLOR_PRESETS, sameColor } from '@/utils/colorPresets';

const MODES: { mode: LookMode; name: string; icon: typeof Sun }[] = [
  { mode: 'light', name: 'Light', icon: Sun },
  { mode: 'dark', name: 'Dark', icon: Moon },
  { mode: 'device', name: 'Match my device', icon: Monitor },
];

interface ChoiceProps {
  group: string;
  value: string;
  checked: boolean;
  onChoose: () => void;
  describedBy?: string;
  children: React.ReactNode;
}

/** One radio button, drawn as a box. The check mark shows it is selected, not only the color. */
const Choice: React.FC<ChoiceProps> = ({ group, value, checked, onChoose, describedBy, children }) => (
  <label className="relative block cursor-pointer">
    <input
      type="radio"
      name={group}
      value={value}
      checked={checked}
      onChange={onChoose}
      aria-describedby={describedBy}
      className="peer sr-only"
    />
    <span
      className={`flex h-full min-h-[44px] items-center gap-2 rounded-full border px-4 py-2 text-[15px] font-medium transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface ${
        checked
          ? 'border-primary bg-accent-soft text-primary'
          : 'border-edge-strong bg-surface text-tx-secondary hover:bg-surface2'
      }`}
    >
      {children}
      <Check className={`ml-auto h-4 w-4 flex-shrink-0 ${checked ? '' : 'invisible'}`} aria-hidden="true" />
    </span>
  </label>
);

const Swatch: React.FC<{ color: string }> = ({ color }) => (
  <span
    className="h-4 w-4 flex-shrink-0 rounded-full border border-edge-strong"
    style={{ background: color }}
    aria-hidden="true"
  />
);

/**
 * "My look" on My profile, for every role: light or dark and a color, for the
 * signed-in person only (docs/ARCHITECTURE.md section 100). Each choice applies
 * and is saved in this browser at once; nothing is sent to the server.
 * `inWindow`: on the instructor's Profile, in a window that has the title.
 */
export const MyLookCard: React.FC<{ inWindow?: boolean }> = ({ inWindow }) => {
  const { look, saved, device, schoolColor, color } = useMyLook();
  const id = useId();
  const [chosen, setChosen] = useState<{ look: Look; name: string } | null>(null);
  // A color reached through "Another color" stays there even if it equals a preset.
  const [ownColor, setOwnColor] = useState<string | null>(null);

  const choose = (change: Partial<Look>, name: string) => {
    changeMyLook(change);
    setChosen({ look: getMyLook().look, name });
  };
  const chooseOwnColor = (picked: string) => {
    setOwnColor(picked);
    choose({ color: picked }, 'Another color');
  };

  // Gone once the look changes some other way (the switch in the menus, another tab).
  let message = chosen?.look === look ? `Saved: ${chosen.name}.` : '';
  if (!saved) message = 'Your look could not be saved in this browser. It lasts until you close this page.';

  const isOwn = look.color !== null && ownColor !== null && sameColor(look.color, ownColor);
  const preset = isOwn ? undefined : COLOR_PRESETS.find((p) => look.color !== null && sameColor(p.color, look.color));

  return (
    <section
      {...(inWindow ? { 'aria-label': 'Look' } : { id: 'my-look', 'aria-labelledby': `${id}-heading` })}
      className={inWindow ? 'window-card space-y-5 rounded-[22px] p-4' : 'page-card scroll-mt-4 space-y-5 p-4 sm:p-6'}
    >
      <div>
        {!inWindow && (
          <h2 id={`${id}-heading`} tabIndex={-1} className="text-sm font-semibold text-tx-primary">
            My look
          </h2>
        )}
        <p className={inWindow ? 'text-[0.9375rem] leading-5 text-tx-secondary' : 'mt-1 text-sm text-tx-muted'}>Only you see this.{saved && ' Saved on this device.'}</p>
      </div>

      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium text-tx-secondary">Light or dark</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {MODES.map(({ mode, name, icon: Icon }) => (
            <Choice
              key={mode}
              group={`${id}-mode`}
              value={mode}
              checked={look.mode === mode}
              onChoose={() => choose({ mode }, name)}
              describedBy={mode === 'device' && look.mode === 'device' ? `${id}-device` : undefined}
            >
              <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {name}
            </Choice>
          ))}
        </div>
        {look.mode === 'device' && (
          <p id={`${id}-device`} className="mt-2 text-sm text-tx-muted">
            Your device is using {device} right now.
          </p>
        )}
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium text-tx-secondary">Color</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <div className="col-span-full">
            <Choice
              group={`${id}-color`}
              value="school"
              checked={look.color === null}
              onChoose={() => choose({ color: null }, 'School color')}
            >
              <Swatch color={schoolColor} />
              School color
            </Choice>
          </div>
          {COLOR_PRESETS.map((p) => (
            <Choice
              key={p.name}
              group={`${id}-color`}
              value={p.name}
              checked={preset === p}
              onChoose={() => choose({ color: p.color }, p.name)}
            >
              <Swatch color={p.color} />
              {p.name}
            </Choice>
          ))}
          <div className="col-span-full flex gap-2">
            <div className="min-w-0 flex-1">
              <Choice
                group={`${id}-color`}
                value="another"
                checked={look.color !== null && !preset}
                onChoose={() => chooseOwnColor(color)}
              >
                Another color
              </Choice>
            </div>
            <input
              type="color"
              aria-label="Pick another color"
              value={color.toLowerCase()}
              onChange={(e) => chooseOwnColor(e.target.value)}
              className="h-11 w-16 flex-shrink-0 cursor-pointer rounded-lg border border-edge-strong bg-surface p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            />
          </div>
        </div>
      </fieldset>

      <p role="status" className={`min-h-[1.25rem] text-sm ${saved ? 'text-tx-muted' : 'text-status-warning-text'}`}>
        {message}
      </p>
    </section>
  );
};
