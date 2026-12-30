import React, { useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { vehiclesApi, instructorsApi } from '@/api';
import type { Vehicle, CreateVehicleInput } from '@/types';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import { isChanged } from '@/utils/formChanges';

interface VehicleModalProps {
  vehicle: Vehicle | null;
  onClose: () => void;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

export const VehicleModal: React.FC<VehicleModalProps> = ({ vehicle, onClose, fallbackRef }) => {
  const queryClient = useQueryClient();
  const isEditing = Boolean(vehicle);

  const [formData, setFormData] = useState<CreateVehicleInput>({
    ownershipType: 'school_owned',
    ownerInstructorId: null,
    make: '',
    model: '',
    year: new Date().getFullYear(),
    licensePlate: '',
    vin: '',
    color: '',
    registrationExpiration: '',
    insuranceProvider: '',
    insurancePolicyNumber: '',
    insuranceExpiration: '',
    currentMileage: 0,
    notes: '',
  });
  // What it opened with: only something else than this is unsaved (§116).
  const [openedWith, setOpenedWith] = useState(formData);

  const { data: instructorsData } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
  });

  useEffect(() => {
    if (vehicle) {
      const onFile: CreateVehicleInput = {
        ownershipType: vehicle.ownershipType,
        ownerInstructorId: vehicle.ownerInstructorId || null,
        make: vehicle.make || '',
        model: vehicle.model || '',
        year: vehicle.year || new Date().getFullYear(),
        licensePlate: vehicle.licensePlate || '',
        vin: vehicle.vin || '',
        color: vehicle.color || '',
        registrationExpiration: vehicle.registrationExpiration
          ? new Date(vehicle.registrationExpiration).toISOString().split('T')[0]
          : '',
        insuranceProvider: vehicle.insuranceProvider || '',
        insurancePolicyNumber: vehicle.insurancePolicyNumber || '',
        insuranceExpiration: vehicle.insuranceExpiration
          ? new Date(vehicle.insuranceExpiration).toISOString().split('T')[0]
          : '',
        currentMileage: vehicle.currentMileage || 0,
        notes: vehicle.notes || '',
      };
      setFormData(onFile);
      setOpenedWith(onFile);
    }
  }, [vehicle]);

  const createMutation = useMutation({
    mutationFn: (data: CreateVehicleInput) => vehiclesApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      onClose();
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: CreateVehicleInput) => vehiclesApi.update(vehicle!.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      onClose();
    },
  });

  const activeMutation = isEditing ? updateMutation : createMutation;

  const { close, form } = useFormDialog({
    label: isEditing ? 'Edit vehicle' : 'Add a vehicle',
    dirty: isChanged(formData, openedWith),
    saving: activeMutation.isPending,
    onClose,
    fallbackRef,
  });

  const sendOnce = useSendOnce();
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // A failure is shown via activeMutation.isError below.
    sendOnce(() => activeMutation.mutateAsync(formData));
  };

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    const { name, value, type } = e.target;
    setFormData((prev) => {
      const next = {
        ...prev,
        [name]: type === 'number' ? (value === '' ? undefined : parseInt(value) || 0) : value,
      };
      // Owning instructor only makes sense for instructor-owned vehicles -
      // clear it when switching away so a stale id never gets submitted.
      if (name === 'ownershipType' && value !== 'instructor_owned') {
        next.ownerInstructorId = null;
      }
      return next;
    });
  };

  return (
    <GlassWindow
      title={isEditing ? 'Edit Vehicle' : 'Add New Vehicle'}
      width="2xl"
      form={form}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={activeMutation.isPending} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={activeMutation.isPending}>
            {activeMutation.isPending ? 'Saving...' : `${isEditing ? 'Update' : 'Create'} Vehicle`}
          </Button>
        </>
      }
    >
      <WindowCard>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Make */}
            <div>
              <label className={WINDOW_LABEL}>
                Make
              </label>
              <input
                type="text"
                name="make"
                value={formData.make}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="e.g., Toyota (can be filled in later)"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Model */}
            <div>
              <label className={WINDOW_LABEL}>
                Model
              </label>
              <input
                type="text"
                name="model"
                value={formData.model}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="e.g., Corolla (can be filled in later)"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Year */}
            <div>
              <label className={WINDOW_LABEL}>
                Year
              </label>
              <input
                type="number"
                name="year"
                value={formData.year || ''}
                onChange={handleChange}
                autoComplete="nope"
                min="1900"
                max={new Date().getFullYear() + 1}
                placeholder="Can be filled in later"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Color */}
            <div>
              <label className={WINDOW_LABEL}>
                Color
              </label>
              <input
                type="text"
                name="color"
                value={formData.color}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="e.g., Silver"
                className={WINDOW_FIELD}
              />
            </div>

            {/* License Plate */}
            <div>
              <label className={WINDOW_LABEL}>
                License Plate
              </label>
              <input
                type="text"
                name="licensePlate"
                value={formData.licensePlate}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="e.g., ABC 1234 (can be filled in later)"
                className={WINDOW_FIELD}
              />
            </div>

            {/* VIN */}
            <div>
              <label className={WINDOW_LABEL}>
                VIN
              </label>
              <input
                type="text"
                name="vin"
                value={formData.vin}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="Vehicle Identification Number (optional)"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Ownership Type */}
            <div>
              <label htmlFor="vehicle-ownership-type" className={WINDOW_LABEL}>
                Ownership Type *
              </label>
              <select
                id="vehicle-ownership-type"
                name="ownershipType"
                value={formData.ownershipType}
                onChange={handleChange}
                required
                className={WINDOW_FIELD}
              >
                <option value="school_owned">School Owned</option>
                <option value="instructor_owned">Instructor Owned</option>
                <option value="leased">Leased</option>
              </select>
            </div>

            {/* Owner Instructor - only when instructor-owned, and required in that case */}
            {formData.ownershipType === 'instructor_owned' && (
              <div>
                <label htmlFor="vehicle-owner-instructor" className={WINDOW_LABEL}>
                  Owning Instructor *
                </label>
                <select
                  id="vehicle-owner-instructor"
                  name="ownerInstructorId"
                  value={formData.ownerInstructorId || ''}
                  onChange={handleChange}
                  required
                  className={WINDOW_FIELD}
                >
                  <option value="">Select an instructor...</option>
                  {instructorsData?.data?.map((instructor) => (
                    <option key={instructor.id} value={instructor.id}>
                      {instructor.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Current Mileage */}
            <div>
              <label className={WINDOW_LABEL}>
                Current Mileage
              </label>
              <input
                type="number"
                name="currentMileage"
                value={formData.currentMileage}
                onChange={handleChange}
                min="0"
                autoComplete="nope"
                placeholder="e.g., 50000"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Registration Expiration */}
            <div>
              <label className={WINDOW_LABEL}>
                Registration Expiration
              </label>
              <input
                type="date"
                name="registrationExpiration"
                value={formData.registrationExpiration}
                onChange={handleChange}
                autoComplete="nope"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Insurance Expiration */}
            <div>
              <label className={WINDOW_LABEL}>
                Insurance Expiration
              </label>
              <input
                type="date"
                name="insuranceExpiration"
                value={formData.insuranceExpiration}
                onChange={handleChange}
                autoComplete="nope"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Insurance Provider */}
            <div>
              <label className={WINDOW_LABEL}>
                Insurance Provider
              </label>
              <input
                type="text"
                name="insuranceProvider"
                value={formData.insuranceProvider}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="e.g., State Farm"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Insurance Policy Number */}
            <div>
              <label className={WINDOW_LABEL}>
                Insurance Policy Number
              </label>
              <input
                type="text"
                name="insurancePolicyNumber"
                value={formData.insurancePolicyNumber}
                onChange={handleChange}
                autoComplete="nope"
                placeholder="Policy #"
                className={WINDOW_FIELD}
              />
            </div>

            {/* Notes */}
            <div className="col-span-1 sm:col-span-2">
              <label className={WINDOW_LABEL}>
                Notes
              </label>
              <textarea
                name="notes"
                value={formData.notes}
                onChange={handleChange}
                rows={3}
                className={WINDOW_FIELD}
              />
            </div>
          </div>

      </WindowCard>
      {/* A failed save must be visible (e.g. an instructor-owned vehicle with no
          owning instructor), or it looks like a dead button. */}
      {activeMutation.isError && (
        <WindowProblem>
          {(activeMutation.error as Error & { response?: { data?: { error?: string } } })?.response?.data?.error
            || 'Failed to save vehicle. Please try again.'}
        </WindowProblem>
      )}
    </GlassWindow>
  );
};
