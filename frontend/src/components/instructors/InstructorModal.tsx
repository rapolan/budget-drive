import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, UserCheck, Mail, Phone, Briefcase, DollarSign, MapPin, FileText, Calendar, AlertCircle } from 'lucide-react';
import { instructorsApi } from '@/api';
import { NumberInput } from '@/components/common/NumberInput';
import { blankWhenZero } from '@/components/common/blankWhenZero';
import { usersApi } from '@/api/users';
import type { Instructor, CreateInstructorInput } from '@/types';
import { CalendarFeedSettings } from './CalendarFeedSettings';
import { InstructorServiceAreas } from './InstructorServiceAreas';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { useTenant } from '@/contexts/TenantContext';
import { useAuth } from '@/contexts/AuthContext';
import { computeLicenseStatus } from '@/utils/licenseExpiry';
import { Button } from '@/components/common/Button';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import { isChanged } from '@/utils/formChanges';

interface InstructorModalProps {
  instructor: Instructor | null;
  onClose: () => void;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

export const InstructorModal: React.FC<InstructorModalProps> = ({ instructor, onClose, fallbackRef }) => {
  const queryClient = useQueryClient();
  const isEditing = Boolean(instructor);
  const { tenantNow } = useTenant();
  // Pay, service areas and app access are owner/admin only (§72).
  const { user } = useAuth();
  const canManagePay = user?.role === 'owner' || user?.role === 'admin';
  // Only set for the missing-email guard below - a real API failure surfaces
  // through inviteMutation.error instead (see grantAccessErrorMessage).
  const [missingEmailError, setMissingEmailError] = useState<string | null>(null);
  const licenseStatus = tenantNow
    ? computeLicenseStatus(instructor?.instructorLicenseExpiration ? String(instructor.instructorLicenseExpiration).split('T')[0] : null, tenantNow.today)
    : null;

  const [formData, setFormData] = useState<CreateInstructorInput>({
    fullName: '',
    firstName: '',
    middleName: '',
    lastName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    instructorLicenseNumber: '',
    instructorLicenseExpiration: '',
    isDeTeacher: false,
    deCredentialNumber: '',
    deCredentialExpiration: '',
    employmentType: 'w2_employee',
    hireDate: new Date().toISOString().split('T')[0],
    hourlyRate: 0,
    notes: '',
  });
  // What it opened with: only something else than this is unsaved (§116).
  const [openedWith, setOpenedWith] = useState(formData);

  useEffect(() => {
    if (instructor) {
      // instructors only stores a single full_name column - split it
      // naively (first word / last word / everything between) so the
      // edit form can pre-fill the first/middle/last inputs.
      const nameParts = instructor.fullName.trim().split(/\s+/);
      const firstName = nameParts[0] || '';
      const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';
      const middleName = nameParts.length > 2 ? nameParts.slice(1, -1).join(' ') : '';

      const onFile: CreateInstructorInput = {
        fullName: instructor.fullName,
        firstName,
        middleName,
        lastName,
        email: instructor.email,
        phone: instructor.phone,
        dateOfBirth: instructor.dateOfBirth ? new Date(instructor.dateOfBirth).toISOString().split('T')[0] : '',
        addressLine1: instructor.addressLine1 || '',
        addressLine2: instructor.addressLine2 || '',
        city: instructor.city || '',
        state: instructor.state || '',
        zipCode: instructor.zipCode || '',
        instructorLicenseNumber: instructor.instructorLicenseNumber || '',
        instructorLicenseExpiration: instructor.instructorLicenseExpiration
          ? new Date(instructor.instructorLicenseExpiration).toISOString().split('T')[0]
          : '',
        isDeTeacher: instructor.isDeTeacher === true,
        deCredentialNumber: instructor.deCredentialNumber || '',
        deCredentialExpiration: instructor.deCredentialExpiration
          ? new Date(instructor.deCredentialExpiration).toISOString().split('T')[0]
          : '',
        employmentType: instructor.employmentType,
        hireDate: new Date(instructor.hireDate).toISOString().split('T')[0],
        // Postgres numeric columns arrive as strings ("25.00", not 25) - `||`
        // only falls back on falsy values, it doesn't coerce a non-empty string.
        hourlyRate: Number(instructor.hourlyRate) || 0,
        notes: instructor.notes || '',
      };
      setFormData(onFile);
      setOpenedWith(onFile);
    }
  }, [instructor]);

  const createMutation = useMutation({
    mutationFn: (data: CreateInstructorInput) => instructorsApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['instructors'] });
      onClose();
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Create instructor error:', error);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: CreateInstructorInput) => instructorsApi.update(instructor!.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['instructors'] });
      onClose();
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Update instructor error:', error);
    },
  });

  // Get error message from mutation
  const errorMessage = createMutation.error?.response?.data?.error ||
                       updateMutation.error?.response?.data?.error ||
                       (createMutation.isError ? 'Failed to create instructor' : '') ||
                       (updateMutation.isError ? 'Failed to update instructor' : '');

  const inviteMutation = useMutation({
    mutationFn: usersApi.invite,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['team-members'] });
      alert('Instructor invited successfully to the app!');
    },
    onError: (err: Error & { response?: { data?: { error?: string } } }) => {
      // err.message is axios's own generic transport string ("Request
      // failed with status code 409"), never the backend's actual error
      // text - which lives at err.response.data.error, matching the
      // extraction pattern TeamSettings.tsx's own invite flow already uses.
      alert(err.response?.data?.error || 'Failed to invite instructor. Please try again.');
    }
  });

  const handleGrantAccess = () => {
    if (!instructor?.email) {
      // Previously a silent no-op - clicking Grant Access with no email on
      // file gave zero feedback either way. This is a real, reachable state
      // (the email field on this same edit form can be cleared and saved
      // via the normal Update Instructor flow, which has no required-email
      // validation), not just a hypothetical.
      setMissingEmailError('This instructor needs an email address before you can grant them access. Add one above and save, then try again.');
      return;
    }
    setMissingEmailError(null);
    inviteMutation.mutate({
      email: instructor.email,
      role: 'instructor',
      instructorId: instructor.id
    });
  };

  const { close, dialog } = useFormDialog({
    label: isEditing ? 'Edit instructor' : 'Add an instructor',
    dirty: isChanged(formData, openedWith),
    saving: createMutation.isPending || updateMutation.isPending || inviteMutation.isPending,
    onClose,
    fallbackRef,
  });

  const sendOnce = useSendOnce();
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const generatedFullName = [formData.firstName, formData.middleName, formData.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();

    const submitData = {
      ...formData,
      fullName: generatedFullName,
      // An empty (or 0) rate is "not set" - sent as null, stored as NULL,
      // shown as N/A - never a $0.00 rate (§87).
      hourlyRate: formData.hourlyRate || null,
    };

    // A failure is shown via errorMessage (createMutation/updateMutation.onError) below.
    sendOnce(() => (isEditing ? updateMutation : createMutation).mutateAsync(submitData));
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => ({ ...prev, [name]: checked }));
      return;
    }
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'number' ? parseFloat(value) || 0 : value,
    }));
  };

  return dialog(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto overscroll-contain rounded-xl bg-surface shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 bg-surface border-b border-edge px-6 py-4 z-10">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-gradient-to-br from-purple-500 to-purple-600 rounded-xl shadow-lg shadow-purple-500/20">
                <UserCheck className="h-5 w-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-tx-primary">
                  {isEditing && instructor ? instructor.fullName : 'Add New Instructor'}
                </h2>
                {!isEditing && (
                  <p className="text-sm text-tx-muted">Fill in the instructor details below</p>
                )}
                {isEditing && instructor?.email && (
                  <p className="text-sm text-tx-muted">{instructor.email}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={close}
              className="p-2 text-tx-muted hover:text-tx-secondary hover:bg-surface2 rounded-lg transition-all"
              aria-label="Close modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Personal Information Section */}
          <div>
            <div className="flex items-center gap-2 mb-4">
              <UserCheck className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Personal Information</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Name */}
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-sm font-medium text-tx-secondary">
                  Name *
                </label>
                <div className="mt-1 grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    name="instructor_firstname_input"
                    value={formData.firstName || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, firstName: e.target.value }))}
                    required
                    autoComplete="given-name"
                    placeholder="First"
                    className="w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                  <input
                    type="text"
                    name="instructor_middlename_input"
                    value={formData.middleName || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, middleName: e.target.value }))}
                    autoComplete="additional-name"
                    placeholder="Middle"
                    className="w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                  <input
                    type="text"
                    name="instructor_lastname_input"
                    value={formData.lastName || ''}
                    onChange={(e) => setFormData(prev => ({ ...prev, lastName: e.target.value }))}
                    required
                    autoComplete="family-name"
                    placeholder="Last"
                    className="w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
              </div>

              {/* Email */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Email *
                </label>
                <div className="mt-1 relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-tx-muted" />
                  <input
                    type="email"
                    name="email"
                    value={formData.email}
                    onChange={handleChange}
                    required
                    autoComplete="nope"
                    placeholder="instructor@email.com"
                    className="w-full rounded-lg border border-edge-strong pl-10 pr-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
              </div>

              {/* Phone */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Phone *
                </label>
                <div className="mt-1 relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-tx-muted" />
                  <input
                    type="tel"
                    name="phone"
                    value={formData.phone}
                    onChange={(e) => setFormData(prev => ({ ...prev, phone: formatPhoneNumber(e.target.value) }))}
                    required
                    autoComplete="nope"
                    placeholder="(555) 123-4567"
                    className="w-full rounded-lg border border-edge-strong pl-10 pr-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
              </div>

              {/* Date of Birth */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Date of Birth
                </label>
                <input
                  type="date"
                  name="dateOfBirth"
                  value={formData.dateOfBirth}
                  onChange={handleChange}
                  autoComplete="nope"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Driving School Instructor License Section */}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <FileText className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Driving School Instructor License</h3>
              {isEditing && licenseStatus && licenseStatus !== 'valid' && (
                <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                  licenseStatus === 'missing' || licenseStatus === 'expired'
                    ? 'bg-status-danger-bg text-status-danger-text'
                    : 'bg-status-warning-bg text-status-warning-text'
                }`}>
                  {licenseStatus === 'missing' ? 'Missing' : licenseStatus === 'expired' ? 'Expired' : 'Expiring soon'}
                </span>
              )}
            </div>
            <p className="text-xs text-tx-muted mb-4">
              The CA DMV credential to teach behind-the-wheel lessons - not a driver's license. Renews every 3 years.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Instructor License Number */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  License Number
                </label>
                <input
                  type="text"
                  name="instructorLicenseNumber"
                  value={formData.instructorLicenseNumber}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="DSI-123456"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* Instructor License Expiration */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  License Expiration
                </label>
                <input
                  type="date"
                  name="instructorLicenseExpiration"
                  value={formData.instructorLicenseExpiration}
                  onChange={handleChange}
                  autoComplete="nope"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Driver Education Classroom Teacher Section */}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <FileText className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Driver Education Classroom Teacher</h3>
            </div>
            <p className="text-xs text-tx-muted mb-4">
              A separate credential from the Driving School Instructor License above - an instructor may hold either, both, or neither.
            </p>
            <div className="flex items-start gap-3 mb-4">
              <input
                id="instructor-is-de-teacher"
                type="checkbox"
                name="isDeTeacher"
                checked={formData.isDeTeacher}
                onChange={handleChange}
                className="mt-1 h-4 w-4 rounded border-edge-strong text-purple-600 focus:ring-purple-500"
              />
              <label htmlFor="instructor-is-de-teacher" className="text-sm font-medium text-tx-secondary">
                Qualified to teach driver education classes
              </label>
            </div>
            {formData.isDeTeacher && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="instructor-de-credential-number" className="block text-sm font-medium text-tx-secondary">
                    Credential Number
                  </label>
                  <input
                    id="instructor-de-credential-number"
                    type="text"
                    name="deCredentialNumber"
                    value={formData.deCredentialNumber}
                    onChange={handleChange}
                    autoComplete="nope"
                    className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="instructor-de-credential-expiration" className="block text-sm font-medium text-tx-secondary">
                    Credential Expiration
                  </label>
                  <input
                    id="instructor-de-credential-expiration"
                    type="date"
                    name="deCredentialExpiration"
                    value={formData.deCredentialExpiration}
                    onChange={handleChange}
                    autoComplete="nope"
                    className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Employment Section */}
          <div>
            <div className="flex items-center gap-2 mb-4">
              <Briefcase className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Employment Details</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Employment Type */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Employment Type
                </label>
                <select
                  name="employmentType"
                  value={formData.employmentType}
                  onChange={handleChange}
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                >
                  <option value="w2_employee">W2 Employee</option>
                  <option value="independent_contractor">Independent Contractor</option>
                </select>
              </div>

              {/* Hire Date */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Hire Date
                </label>
                <input
                  type="date"
                  name="hireDate"
                  value={formData.hireDate}
                  onChange={handleChange}
                  autoComplete="nope"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* Hourly Rate - owner/admin only (§72); the server neither
                  sends it to staff nor saves it from them. */}
              {canManagePay && (
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  Hourly Rate
                </label>
                <div className="mt-1 relative">
                  <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-tx-muted" />
                  <NumberInput
                    name="hourlyRate"
                    value={formData.hourlyRate ?? undefined}
                    onValueChange={(hourlyRate) => setFormData(prev => ({ ...prev, hourlyRate }))}
                    format={blankWhenZero}
                    min="0"
                    step="0.01"
                    autoComplete="nope"
                    placeholder="35.00"
                    className="w-full rounded-lg border border-edge-strong pl-10 pr-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                  />
                </div>
                <p className="mt-1 text-xs text-tx-muted">Leave empty if no rate is set - it shows as N/A, never $0.</p>
              </div>
              )}
            </div>
          </div>

          {/* Address Section */}
          <div>
            <div className="flex items-center gap-2 mb-4">
              <MapPin className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Address</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Address Line 1 */}
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-sm font-medium text-tx-secondary">
                  Street Address
                </label>
                <input
                  type="text"
                  name="addressLine1"
                  value={formData.addressLine1}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="123 Main St"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* Address Line 2 */}
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-sm font-medium text-tx-secondary">
                  Apt, Suite, Unit (optional)
                </label>
                <input
                  type="text"
                  name="addressLine2"
                  value={formData.addressLine2}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="Apt 4B"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* City */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  City
                </label>
                <input
                  type="text"
                  name="city"
                  value={formData.city}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="San Diego"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* State */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  State
                </label>
                <input
                  type="text"
                  name="state"
                  value={formData.state}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="CA"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>

              {/* ZIP Code */}
              <div>
                <label className="block text-sm font-medium text-tx-secondary">
                  ZIP Code
                </label>
                <input
                  type="text"
                  name="zipCode"
                  value={formData.zipCode}
                  onChange={handleChange}
                  autoComplete="nope"
                  placeholder="92101"
                  className="mt-1 w-full rounded-lg border border-edge-strong px-3 py-2 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Service Area - only manageable once the instructor exists;
              owner/admin only (§72) */}
          {canManagePay && (
          <div className="border-t border-edge pt-6">
            <div className="flex items-center gap-2 mb-4">
              <MapPin className="h-4 w-4 text-purple-600" />
              <h3 className="text-sm font-semibold text-tx-primary">Service Area</h3>
            </div>
            {isEditing && instructor ? (
              <InstructorServiceAreas instructorId={instructor.id} />
            ) : (
              <p className="text-sm text-tx-muted">
                Service areas can be added once this instructor has been created.
              </p>
            )}
          </div>
          )}

          {/* Calendar Feed Settings - only show when editing */}
          {isEditing && instructor && (
            <div className="border-t border-edge pt-6">
              <div className="flex items-center gap-2 mb-4">
                <Calendar className="h-4 w-4 text-purple-600" />
                <h3 className="text-sm font-semibold text-tx-primary">Calendar Integration</h3>
              </div>
              <CalendarFeedSettings instructorId={instructor.id} />
            </div>
          )}

          {/* App Access Integration - only show when editing; inviting a
              user is user management, owner/admin only (§72) */}
          {canManagePay && isEditing && instructor && (
            <div className="border-t border-edge pt-6">
              <div className="flex items-center gap-2 mb-4">
                <UserCheck className="h-4 w-4 text-purple-600" />
                <h3 className="text-sm font-semibold text-tx-primary">App Access</h3>
              </div>
              <div className="bg-purple-50 p-4 rounded-lg flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-medium text-purple-900">Instructor Dashboard Access</h4>
                  <p className="text-sm text-purple-700 mt-1">
                    Grant this instructor access to the app so they can manage their own schedule and students.
                  </p>
                </div>
                <Button
                  type="button"
                  onClick={handleGrantAccess}
                  disabled={inviteMutation.isPending}
                >
                  {inviteMutation.isPending ? 'Sending Invite...' : 'Grant Access'}
                </Button>
              </div>
              {missingEmailError && (
                <div className="mt-2 bg-status-danger-bg rounded-lg px-4 py-3 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-status-danger-text mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-status-danger-text">{missingEmailError}</p>
                </div>
              )}
            </div>
          )}

          {/* Error Message */}
          {errorMessage && (
            <div className="bg-status-danger-bg rounded-lg px-4 py-3 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-status-danger-text mt-0.5 flex-shrink-0" />
              <p className="text-sm text-status-danger-text">{errorMessage}</p>
            </div>
          )}

          {/* Submit Buttons */}
          <div className="flex justify-end gap-3 pt-6 border-t border-edge">
            <button
              type="button"
              onClick={close}
              className="rounded-lg border border-edge-strong bg-surface px-4 py-2.5 text-sm font-medium text-tx-secondary hover:bg-surface2 transition-colors"
            >
              Cancel
            </button>
            <Button
              type="submit"
            >
              {isEditing ? 'Update' : 'Create'} Instructor
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
