import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Edit, Trash2, Car, Gauge, Hash } from 'lucide-react';
import { vehiclesApi } from '@/api';
import type { Vehicle } from '@/types';
import { VehicleModal } from '@/components/vehicles/VehicleModal';
import { EmptyState, LoadingSpinner, BackButton, PageHeader } from '@/components/common';
import { useSessionState } from '@/hooks/useSessionState';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { StatusLabel, type StatusTone } from '@/components/common/StatusLabel';
import { TableOrCards } from '@/components/common/TableOrCards';
import { SearchField } from '@/components/common/SearchField';

type ViewMode = 'table' | 'cards';
const isViewMode = (v: string): v is ViewMode => v === 'table' || v === 'cards';

export const VehiclesPage: React.FC = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useSessionState<ViewMode>('vehicles-view-mode', 'table', isViewMode);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['vehicles'],
    queryFn: () => vehiclesApi.getAll(),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => vehiclesApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      setDeleting(null);
    },
  });
  const [deleting, setDeleting] = useState<string | null>(null);
  const sendOnce = useSendOnce();

  const handleEdit = (vehicle: Vehicle) => {
    setSelectedVehicle(vehicle);
    setIsModalOpen(true);
  };

  const handleDelete = (id: string) => {
    deleteMutation.reset();
    setDeleting(id);
  };

  const handleAddNew = () => {
    setSelectedVehicle(null);
    setIsModalOpen(true);
  };

  const filteredVehicles = data?.data?.filter((vehicle) => {
    const term = searchTerm.toLowerCase();
    return (
      (vehicle.make || '').toLowerCase().includes(term) ||
      (vehicle.model || '').toLowerCase().includes(term) ||
      (vehicle.licensePlate || '').toLowerCase().includes(term)
    );
  });

  const getStatusTone = (status: string): StatusTone =>
    status === 'active' ? 'success' : status === 'maintenance' ? 'warning' : status === 'retired' ? 'danger' : 'neutral';

  const getOwnershipLabel = (type: string) => {
    switch (type) {
      case 'school_owned':
        return 'School Owned';
      case 'instructor_owned':
        return 'Instructor Owned';
      case 'leased':
        return 'Leased';
      default:
        return type;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        back={<BackButton />}
        title="Vehicles"
        subtitle="Manage your driving school vehicles"
        actions={
          <>
            {/* View Toggle */}
            <TableOrCards value={viewMode} onChange={setViewMode} />
            <Button
              type="button"
              onClick={handleAddNew}
            >
              <Plus className="h-5 w-5 flex-shrink-0" />
              Add Vehicle
            </Button>
          </>
        }
      />

      {/* Search */}
      <SearchField value={searchTerm} onChange={setSearchTerm} placeholder="Search vehicles by make, model, or plate..." />

      {/* Card View - Mobile Friendly */}
      {viewMode === 'cards' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {isLoading ? (
            <div className="col-span-full py-12">
              <LoadingSpinner />
            </div>
          ) : filteredVehicles?.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                icon={<Car className="h-12 w-12" />}
                title="No vehicles found"
                description={
                  searchTerm
                    ? `No vehicles match your search for "${searchTerm}"`
                    : "Get started by adding your first vehicle to the fleet"
                }
                action={
                  <Button
                    type="button"
                    onClick={handleAddNew}
                  >
                    <Plus className="h-4 w-4" />
                    Add Vehicle
                  </Button>
                }
              />
            </div>
          ) : (
            filteredVehicles?.map((vehicle) => (
              <div
                key={vehicle.id}
                onClick={() => handleEdit(vehicle)}
                className={`bg-surface rounded-xl shadow-sm border-2 p-5 hover:shadow-md transition-all cursor-pointer ${
                  vehicle.status === 'active' ? 'border-status-success-border hover:brightness-90' :
                  vehicle.status === 'maintenance' ? 'border-status-warning-border' :
                  vehicle.status === 'retired' ? 'border-status-danger-border' :
                  'border-edge hover:brightness-110 hover:border-primary'
                }`}
              >
                {/* Header - Vehicle Name & Status */}
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-lg bg-accent-soft flex items-center justify-center text-primary flex-shrink-0">
                      <Car className="h-6 w-6" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-tx-primary truncate">
                        {vehicle.year || vehicle.make
                          ? `${vehicle.year || ''} ${vehicle.make || ''}`.trim()
                          : 'Details not yet entered'}
                      </h3>
                      <p className="text-sm text-tx-muted truncate">{vehicle.model || '—'}</p>
                    </div>
                  </div>
                  <StatusLabel tone={getStatusTone(vehicle.status)} className="capitalize">
                    {vehicle.status}
                  </StatusLabel>
                </div>

                {/* Vehicle Details */}
                <div className="space-y-2 mb-4">
                  <div className="flex items-center gap-2 text-sm">
                    <Hash className="h-4 w-4 text-tx-muted flex-shrink-0" />
                    <span className="font-medium text-tx-primary">{vehicle.licensePlate || 'No plate on file'}</span>
                  </div>
                  {vehicle.color && (
                    <div className="flex items-center gap-2 text-sm text-tx-secondary">
                      <div
                        className="w-4 h-4 rounded-full border border-edge-strong flex-shrink-0"
                        style={{ backgroundColor: vehicle.color.toLowerCase() }}
                      />
                      <span className="capitalize">{vehicle.color}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 text-sm text-tx-secondary">
                    <Gauge className="h-4 w-4 text-tx-muted flex-shrink-0" />
                    <span>{vehicle.currentMileage?.toLocaleString() || 0} mi</span>
                  </div>
                </div>

                {/* Ownership Badge */}
                <div className="mb-4">
                  <StatusLabel tone="neutral">
                    {getOwnershipLabel(vehicle.ownershipType)}
                  </StatusLabel>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-3 border-t border-edge">
                  <Button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEdit(vehicle);
                    }}
                    size="sm" className="flex-1"
                  >
                    <Edit className="h-4 w-4" />
                    Edit
                  </Button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(vehicle.id);
                    }}
                    className="p-2 text-tx-secondary hover:text-status-danger-text hover:bg-status-danger-bg rounded-lg transition-colors"
                    title="Delete"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Table */}
      {viewMode === 'table' && (
      <div className="page-card">
        <div className="overflow-x-auto overscroll-x-contain">
          <table className="min-w-full divide-y divide-edge">
          <thead className="bg-surface2">
            <tr>
              <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                Vehicle
              </th>
              <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                License Plate
              </th>
              <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                Ownership
              </th>
              <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                Mileage
              </th>
              <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                Status
              </th>
              <th className="px-6 py-3 text-right text-sm font-medium text-tx-muted">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-edge bg-surface">
            {isLoading ? (
              <tr>
                <td colSpan={6} className="py-12">
                  <LoadingSpinner />
                </td>
              </tr>
            ) : filteredVehicles?.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-2">
                  <EmptyState
                    icon={<Car className="h-12 w-12" />}
                    title="No vehicles found"
                    description={
                      searchTerm
                        ? `No vehicles match your search for "${searchTerm}"`
                        : "Get started by adding your first vehicle to the fleet"
                    }
                    action={
                      <Button
                        type="button"
                        onClick={handleAddNew}
                      >
                        <Plus className="h-4 w-4" />
                        Add Vehicle
                      </Button>
                    }
                  />
                </td>
              </tr>
            ) : (
              filteredVehicles?.map((vehicle) => (
                <tr key={vehicle.id} className="hover:bg-surface2">
                  <td className="whitespace-nowrap px-6 py-4">
                    <div className="font-medium text-tx-primary">
                      {vehicle.year || vehicle.make || vehicle.model
                        ? `${vehicle.year || ''} ${vehicle.make || ''} ${vehicle.model || ''}`.trim()
                        : 'Details not yet entered'}
                    </div>
                    {vehicle.color && (
                      <div className="text-sm text-tx-muted">{vehicle.color}</div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-6 py-4 text-sm text-tx-primary">
                    {vehicle.licensePlate || 'No plate on file'}
                  </td>
                  <td className="whitespace-nowrap px-6 py-4">
                    <div className="text-sm text-tx-primary">
                      {getOwnershipLabel(vehicle.ownershipType)}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-6 py-4 text-sm text-tx-muted">
                    {vehicle.currentMileage?.toLocaleString()} mi
                  </td>
                  <td className="whitespace-nowrap px-6 py-4">
                    <StatusLabel tone={getStatusTone(vehicle.status)}>
                      {vehicle.status}
                    </StatusLabel>
                  </td>
                  <td className="whitespace-nowrap px-6 py-4 text-right text-sm font-medium">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => handleEdit(vehicle)}
                        className="p-2 text-primary hover:brightness-75 hover:bg-status-info-bg rounded transition-colors"
                        title="Edit vehicle"
                      >
                        <Edit className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(vehicle.id)}
                        className="p-2 text-status-danger-text hover:brightness-75 hover:bg-status-danger-bg rounded transition-colors"
                        title="Delete vehicle"
                      >
                        <Trash2 className="h-5 w-5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {/* Modal */}
      {isModalOpen && (
        <VehicleModal
          vehicle={selectedVehicle}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedVehicle(null);
          }}
        />
      )}
      {deleting && (
        <Ask
          question="Are you sure you want to delete this vehicle?"
          no="Cancel"
          yes="Delete"
          loading={deleteMutation.isPending}
          problem={deleteMutation.isError ? apiErrorMessage(deleteMutation.error, 'Could not delete this vehicle. Please try again.') : null}
          onNo={() => setDeleting(null)}
          onYes={() => sendOnce(() => deleteMutation.mutateAsync(deleting))}
        />
      )}
    </div>
  );
};
