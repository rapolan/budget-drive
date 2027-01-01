import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { Users, Mail, Phone, Star, Plus } from 'lucide-react';
import { guardiansApi } from '@/api';
import type { Guardian, CreateGuardianInput, LinkedStudent } from '@/types';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { EmptyState, LoadingSpinner } from '@/components/common';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import { isChanged } from '@/utils/formChanges';
import { logProblem } from '@/utils/logProblem';

interface GuardianModalProps {
  guardian: Guardian | null;
  onClose: () => void;
  onEnrollAnother?: (guardian: Guardian, primaryStudent: LinkedStudent | null) => void;
  onOpenStudent?: (studentId: string) => void;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

export const GuardianModal: React.FC<GuardianModalProps> = ({
  guardian,
  onClose,
  onEnrollAnother,
  onOpenStudent,
  fallbackRef,
}) => {
  const queryClient = useQueryClient();
  const isEditing = Boolean(guardian);

  const [formData, setFormData] = useState<CreateGuardianInput>({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
  });
  // What it opened with: only something else than this is unsaved (§116).
  const [openedWith, setOpenedWith] = useState(formData);
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (guardian) {
      const onFile: CreateGuardianInput = {
        firstName: guardian.firstName || '',
        lastName: guardian.lastName || '',
        email: guardian.email || '',
        phone: guardian.phone || '',
      };
      setFormData(onFile);
      setOpenedWith(onFile);
    }
  }, [guardian]);

  const { data: linkedStudentsData, isLoading: linkedStudentsLoading } = useQuery({
    queryKey: ['guardians', guardian?.id, 'students'],
    queryFn: () => guardiansApi.getStudentsForGuardian(guardian!.id),
    enabled: isEditing,
  });

  const linkedStudents = linkedStudentsData?.data ?? [];

  const createMutation = useMutation({
    mutationFn: (data: CreateGuardianInput) => guardiansApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guardians'] });
      onClose();
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      logProblem('Create guardian error:', error);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: CreateGuardianInput) => guardiansApi.update(guardian!.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guardians'] });
      onClose();
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      logProblem('Update guardian error:', error);
    },
  });

  const errorMessage =
    validationError ||
    createMutation.error?.response?.data?.error ||
    updateMutation.error?.response?.data?.error ||
    (createMutation.isError ? 'Failed to create guardian' : '') ||
    (updateMutation.isError ? 'Failed to update guardian' : '');

  const hasContact = Boolean(formData.email?.trim() || formData.phone?.trim());

  const { close, leaveFor, form } = useFormDialog({
    label: isEditing ? 'Edit guardian' : 'Add a guardian',
    dirty: isChanged(formData, openedWith),
    saving: createMutation.isPending || updateMutation.isPending,
    onClose,
    fallbackRef,
  });

  const sendOnce = useSendOnce();
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError('');

    if (!hasContact) {
      setValidationError('At least one of email or phone is required');
      return;
    }

    // A failure is shown via errorMessage.
    sendOnce(() => (isEditing ? updateMutation : createMutation).mutateAsync(formData));
  };

  const handleEnrollAnother = () => {
    if (!guardian || !onEnrollAnother) return;
    const primary = linkedStudents.find((s) => s.isPrimary) ?? linkedStudents[0] ?? null;
    leaveFor(() => onEnrollAnother(guardian, primary));
  };

  const saving = createMutation.isPending || updateMutation.isPending;

  return (
    <GlassWindow
      title={isEditing ? `${formData.firstName || ''} ${formData.lastName || ''}`.trim() || 'Guardian' : 'New Guardian'}
      line={isEditing ? undefined : 'Fill in the details below'}
      closeLabel="Close modal"
      width="2xl"
      form={form}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={saving} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={saving || !hasContact}>
            {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Guardian'}
          </Button>
        </>
      }
    >
      <WindowCard className="space-y-4">
            <div>
              <label className={WINDOW_LABEL}>Name</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={formData.firstName || ''}
                  onChange={(e) => setFormData((prev) => ({ ...prev, firstName: e.target.value }))}
                  autoComplete="new-password"
                  className={WINDOW_FIELD}
                  placeholder="First"
                />
                <input
                  type="text"
                  value={formData.lastName || ''}
                  onChange={(e) => setFormData((prev) => ({ ...prev, lastName: e.target.value }))}
                  autoComplete="new-password"
                  className={WINDOW_FIELD}
                  placeholder="Last"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={WINDOW_LABEL}>Email</label>
                <input
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
                  autoComplete="new-password"
                  className={WINDOW_FIELD}
                  placeholder="email@example.com"
                />
              </div>
              <div>
                <label className={WINDOW_LABEL}>Phone</label>
                <input
                  type="tel"
                  value={formData.phone || ''}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, phone: formatPhoneNumber(e.target.value) }))
                  }
                  autoComplete="new-password"
                  className={WINDOW_FIELD}
                  placeholder="(555) 123-4567"
                />
              </div>
            </div>

            {!hasContact && (
              <p className="text-sm text-status-danger-text">At least one of email or phone is required.</p>
            )}

      </WindowCard>
      {errorMessage && <WindowProblem>{errorMessage}</WindowProblem>}

          {/* Linked Students - present-only, the backend has no unlink
              history, so this section deliberately does not claim "past" */}
          {isEditing && (
            <WindowCard className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <h3 className="text-sm font-semibold text-tx-primary flex items-center gap-2">
                  <Users className="h-4 w-4 text-tx-secondary" />
                  Linked Students
                </h3>
                {onEnrollAnother && linkedStudents.length > 0 && (
                  <Button type="button" variant="ghost" onClick={handleEnrollAnother} className="!px-2 !text-primary">
                    <Plus className="h-4 w-4" />
                    Enroll another student
                  </Button>
                )}
              </div>

              {linkedStudentsLoading ? (
                <LoadingSpinner />
              ) : linkedStudents.length === 0 ? (
                <EmptyState
                  icon={<Users className="h-10 w-10" />}
                  title="No students linked to this guardian yet"
                  action={
                    onEnrollAnother && (
                      <Button
                        type="button"
                        onClick={handleEnrollAnother}
                      >
                        <Plus className="h-4 w-4" />
                        Enroll a student
                      </Button>
                    )
                  }
                />
              ) : (
                <div className="space-y-2">
                  {linkedStudents.map((s) => (
                    <button
                      type="button"
                      key={s.id}
                      onClick={() => onOpenStudent && leaveFor(() => onOpenStudent(s.id))}
                      className="w-full min-h-[48px] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 bg-surface2 rounded-2xl hover:bg-surface3 transition-colors text-left"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 max-w-full">
                        <span className="min-w-0 font-medium text-tx-primary break-words [overflow-wrap:anywhere]">{s.fullName}</span>
                        {s.relationship && (
                          <span className="text-sm px-2 py-0.5 rounded-full bg-surface3 text-tx-secondary capitalize flex-shrink-0">
                            {s.relationship.replace('_', ' ')}
                          </span>
                        )}
                        {s.isPrimary && (
                          <Star className="h-3.5 w-3.5 text-status-warning-text flex-shrink-0" fill="currentColor" />
                        )}
                      </div>
                      {s.email && (
                        <span className="text-sm text-tx-secondary flex items-center gap-1">
                          <Mail className="h-3 w-3" />
                          {s.email}
                        </span>
                      )}
                      {!s.email && s.phone && (
                        <span className="text-sm text-tx-secondary flex items-center gap-1">
                          <Phone className="h-3 w-3" />
                          {s.phone}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </WindowCard>
          )}
    </GlassWindow>
  );
};
