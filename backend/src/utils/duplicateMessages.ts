/**
 * What to tell somebody when the database refuses a second one of something
 * there may be only one of (docs/ARCHITECTURE.md section 95). By the name of
 * the unique index; one that isn't here stays an unexpected error.
 */
const MESSAGES: Record<string, string> = {
  idx_instructors_email_tenant: 'Another instructor already has this email.',
  idx_vehicles_license_plate_tenant: 'Another vehicle already has this license plate.',
  student_guardians_student_id_guardian_id_key: 'This guardian is already linked to this student.',
  idx_enrollments_one_active_driver_training: 'This student already has an active driver training program.',
};

const UNIQUE_VIOLATION = '23505';

export function duplicateMessage(error: unknown): string | undefined {
  const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
  if (code !== UNIQUE_VIOLATION || typeof constraint !== 'string') return undefined;
  return Object.entries(MESSAGES).find(([name]) => name === constraint)?.[1];
}
