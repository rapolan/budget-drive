import React, { useEffect, useState } from 'react';
import { CheckCircle, FileText } from 'lucide-react';
import { Student } from '@/types';
import { SlotWithProximity } from './GroupedAvailabilityView';
import { Button } from '@/components/common';
import { OutstandingFeeFlagsBanner } from './SetupStep';
import { PaymentNeededBanner } from './PaymentNeededBanner';
import { NOTE_FOR_INSTRUCTOR_HINT } from '@/components/lessons/noteCopy';

interface ConfirmStepProps {
  selectedStudent: Student | undefined;
  selectedSlot: SlotWithProximity;
  lessonType: string;
  duration: number;
  pickupAddress: string;
  lessonNumber: number | null;
  setLessonNumber: (value: number | null) => void;
  cost: number;
  setCost: (value: number) => void;
  notes: string;
  setNotes: (value: string) => void;
  loading: boolean;
  formatShortDate: (date: string) => string;
  formatTime: (time: string) => string;
  getProximityBadge: (score: number) => { label: string; class: string };
  onBack: () => void;
  onConfirm: () => void;
  // payment-reminder-only: the caller (index.tsx) decides this from
  // !isReschedule - never computed in here, so "never shown on
  // reschedule" stays visible at the one call site rather than duplicated
  // as a condition inside this component too. There is no setting to gate
  // on any more - the reminder shows for any non-reschedule booking where
  // PaymentNeededBanner's own check finds the lesson isn't covered.
  showPaymentNeededBanner: boolean;
}

export const ConfirmStep: React.FC<ConfirmStepProps> = ({
  selectedStudent,
  selectedSlot,
  lessonType,
  duration,
  pickupAddress,
  lessonNumber,
  setLessonNumber,
  cost,
  setCost,
  notes,
  setNotes,
  loading,
  formatShortDate,
  formatTime,
  getProximityBadge,
  onBack,
  onConfirm,
  showPaymentNeededBanner,
}) => {
  // The cost box shows the text as typed; the parent keeps the number.
  // Bound straight to the number, React wrote "0" into a cleared box and
  // typing then showed "099". The text follows `cost` when it changes from
  // outside (the tenant default arriving, a reset), unless it already reads
  // as that number.
  const [costText, setCostText] = useState(String(cost));
  useEffect(() => {
    setCostText((text) => ((parseFloat(text) || 0) === cost ? text : String(cost)));
  }, [cost]);

  return (
    <div className="p-6 space-y-6">
      <div className="bg-status-info-bg rounded-lg p-6 border border-status-info-border">
        <h3 className="text-lg font-semibold text-tx-primary mb-4 flex items-center">
          <CheckCircle className="h-5 w-5 text-status-success-text mr-2" />
          Booking Summary
        </h3>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-tx-secondary">Student</span>
            <span className="font-semibold text-tx-primary">{selectedStudent?.fullName}</span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-tx-secondary">Instructor</span>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-tx-primary">{selectedSlot.instructorName}</span>
              {/* 0: a time picked on the calendar, whose distance nobody worked out. */}
              {selectedSlot.proximityScore > 0 && (
                <span className={`text-xs px-2 py-0.5 rounded-full ${getProximityBadge(selectedSlot.proximityScore).class}`}>
                  {getProximityBadge(selectedSlot.proximityScore).label}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-edge pt-4">
            <span className="text-sm text-tx-secondary">Date & Time</span>
            <div className="text-right">
              <div className="font-semibold text-tx-primary">{formatShortDate(selectedSlot.date)}</div>
              <div className="text-sm text-tx-secondary">
                {formatTime(selectedSlot.startTimeLocal)} - {formatTime(selectedSlot.endTimeLocal)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-tx-secondary">Lesson Type</span>
            <span className="font-semibold text-tx-primary capitalize">{lessonType.replace(/_/g, ' ')}</span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-tx-secondary">Duration</span>
            <span className="font-semibold text-tx-primary">{duration} minutes</span>
          </div>

          <div className="flex items-start justify-between">
            <span className="text-sm text-tx-secondary">Pickup</span>
            <span className="font-semibold text-tx-primary text-right max-w-xs">{pickupAddress}</span>
          </div>
        </div>
      </div>

      {selectedStudent && <OutstandingFeeFlagsBanner studentId={selectedStudent.id} />}
      {selectedStudent && showPaymentNeededBanner && (
        <PaymentNeededBanner student={selectedStudent} lessonCost={cost} />
      )}

      {/* Editable fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-tx-secondary mb-1.5">
            Lesson # (auto-suggested)
          </label>
          <select
            title="Select lesson number"
            value={lessonNumber || ''}
            onChange={(e) => setLessonNumber(e.target.value ? parseInt(e.target.value) : null)}
            className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
          >
            <option value="">Not set</option>
            {Array.from({ length: 20 }, (_, i) => i + 1).map(num => (
              <option key={num} value={num}>Lesson #{num}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-tx-secondary mb-1.5">
            Cost ($) - Edit for discounts
          </label>
          <input
            type="number"
            title="Lesson cost"
            placeholder="Enter cost"
            value={costText}
            onChange={(e) => {
              setCostText(e.target.value);
              setCost(parseFloat(e.target.value) || 0);
            }}
            min="0"
            step="0.01"
            autoComplete="nope"
            className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
          />
        </div>
      </div>

      {/* The booking note (lessons.notes) - shown on the instructor's
          calendar event (docs/ARCHITECTURE.md §93). */}
      <div>
        <label htmlFor="booking-note-for-instructor" className="block text-sm font-medium text-tx-secondary mb-1.5">
          <FileText className="h-4 w-4 inline mr-1" />
          Note for the instructor <span className="font-normal text-tx-muted">(optional)</span>
        </label>
        <textarea
          id="booking-note-for-instructor"
          aria-describedby="booking-note-for-instructor-hint"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Add any notes for the instructor..."
          rows={2}
          className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm resize-none"
        />
        <p id="booking-note-for-instructor-hint" className="mt-1 text-xs text-tx-muted">
          {NOTE_FOR_INSTRUCTOR_HINT}
        </p>
      </div>

      {/* Action Buttons */}
      <div className="flex space-x-3 pt-4">
        <Button type="button" variant="secondary" onClick={onBack} className="flex-1">
          ← Back
        </Button>
        <Button
          type="button"
          variant="primary"
          onClick={onConfirm}
          disabled={loading}
          loading={loading}
          className="flex-1"
        >
          {loading ? 'Booking...' : `Confirm Booking - $${cost.toFixed(2)}`}
        </Button>
      </div>
    </div>
  );
};
