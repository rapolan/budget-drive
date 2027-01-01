import React, { useState } from 'react';
import { Button, StatusLabel } from '@/components/common';
import { OnOffSwitch } from '@/components/common/OnOffSwitch';
import { tenantsApi } from '@/api';
import { useTenant } from '@/contexts/TenantContext';

interface StepOfferingsProps {
  onContinue: (enabledDriverEducation: boolean) => void;
}

/**
 * Step 3: not skippable (per the settled decision). Behind-the-wheel is
 * always on - no toggle needed, it's the base product. Driver Education
 * and certificate tracking are both off by default and can be turned on
 * here. Saving this step's enableDriverEducation=true is what makes
 * Classroom appear in the menus - layout/nav.ts already reads this exact
 * flag from TenantContext, so no extra wiring is needed beyond calling
 * refreshSettings() after the save.
 */
export const StepOfferings: React.FC<StepOfferingsProps> = ({ onContinue }) => {
  const { settings, refreshSettings } = useTenant();

  const [enableDriverEducation, setEnableDriverEducation] = useState(settings?.enableDriverEducation ?? false);
  const [enableCertificates, setEnableCertificates] = useState(settings?.enableCertificates ?? false);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleContinue = async () => {
    setSaveError(null);
    setIsSaving(true);

    try {
      await tenantsApi.updateSettings({ enableDriverEducation, enableCertificates });
      // refreshSettings() - not just a cache invalidation - is what
      // actually updates the value layout/nav.ts's enableDriverEducation
      // check reads from useTenant(), making Classroom appear in the
      // nav without a full page reload.
      await refreshSettings();
      onContinue(enableDriverEducation);
    } catch (err: any) {
      setSaveError(err.response?.data?.error || 'Save may not have completed - please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-tx-primary">What does your school offer?</h2>
        <p className="text-sm text-tx-muted mt-1">You can change these any time in Settings.</p>
      </div>

      {saveError && (
        <div className="bg-status-danger-bg border border-status-danger-border rounded-xl p-3 text-sm text-status-danger-text">
          {saveError}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-edge-strong bg-surface p-4">
        <div>
          <p className="text-[0.9375rem] font-semibold text-tx-primary">Behind-the-wheel lessons</p>
          <p className="text-sm text-tx-muted mt-0.5">Always included.</p>
        </div>
        <StatusLabel tone="success">Always on</StatusLabel>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-edge-strong bg-surface p-4">
        <div>
          <p className="text-[0.9375rem] font-semibold text-tx-primary">Driver Education classroom</p>
          <p className="text-sm text-tx-muted mt-0.5">Adds the Classroom page and DE enrollment tracking.</p>
        </div>
        <OnOffSwitch label="Driver Education classroom" on={enableDriverEducation} onChange={setEnableDriverEducation} />
      </div>

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-edge-strong bg-surface p-4">
        <div>
          <p className="text-[0.9375rem] font-semibold text-tx-primary">Certificate tracking</p>
          <p className="text-sm text-tx-muted mt-0.5">Record DMV completion certificates as you issue them.</p>
        </div>
        <OnOffSwitch label="Certificate tracking" on={enableCertificates} onChange={setEnableCertificates} />
      </div>

      <div className="flex justify-end pt-2">
        <Button onClick={handleContinue} loading={isSaving}>
          Save &amp; Continue
        </Button>
      </div>
    </div>
  );
};
