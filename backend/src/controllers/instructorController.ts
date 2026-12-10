/**
 * Instructor Controller
 * HTTP handlers for instructor-related endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import * as instructorService from '../services/instructorService';
import * as instructorServiceAreaService from '../services/instructorServiceAreaService';
import { getTenantId } from '../middleware/tenantContext';
import * as feeFlagService from '../services/feeFlagService';
import { feeFlagForInstructorView } from './feeFlagController';
import type { Instructor } from '../types';

/**
 * An instructor's personal fields: home address, date of birth and their
 * own driver's license (a different credential from the instructor
 * license). Only the office (owner/admin/staff), or the instructor reading
 * their own record, sees them; a viewer or any other caller gets the record
 * without them (docs/ARCHITECTURE.md §71). Work contact (email, phone),
 * credentials and pay are not personal in this sense and stay.
 */
const PERSONAL_FIELDS = [
  'dateOfBirth',
  'address',
  'addressLine1',
  'addressLine2',
  'city',
  'state',
  'zipCode',
  'driversLicenseNumber',
  'driversLicenseExpiration',
] as const satisfies readonly (keyof Instructor)[];

/**
 * An instructor's pay fields. Staff have no instructor pay or earnings
 * (docs/ARCHITECTURE.md §72): staff reads come without them, and a staff
 * edit ignores them (the instructor form still sends them).
 */
const PAY_FIELDS = ['hourlyRate', 'mileageReimbursementRate'] as const satisfies readonly (keyof Instructor)[];

export function instructorForCaller(req: Request, instructor: Instructor): Partial<Instructor> {
  const role = req.user?.role;
  if (role === 'owner' || role === 'admin') return instructor;
  if (role === 'instructor' && req.user?.instructorId === instructor.id) return instructor;
  const safe: Partial<Instructor> = { ...instructor };
  if (role === 'staff') {
    for (const field of PAY_FIELDS) delete safe[field];
    return safe;
  }
  for (const field of PERSONAL_FIELDS) delete safe[field];
  return safe;
}

/**
 * @route   GET /api/v1/instructors
 * @desc    Get all instructors for current tenant
 * @access  Private
 */
export const getAllInstructors = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const instructors = await instructorService.getAllInstructors(tenantId);

  // Personal fields (home address, date of birth, own driver's license) are
  // removed for every caller outside the office - a viewer today; an
  // instructor is refused this route before it runs (§70).
  const safeInstructors = instructors.map((instructor) => instructorForCaller(req, instructor));

  res.json({
    success: true,
    data: safeInstructors,
    count: safeInstructors.length,
  });
});

/**
 * @route   GET /api/v1/instructors/me
 * @desc    Get the logged-in instructor's own instructor record
 * @access  Private (instructor-role callers with a linked instructor record)
 */
export const getMyInstructorProfile = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  if (!req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'No instructor profile linked to this account',
    });
    return;
  }

  const instructor = await instructorService.getInstructorById(req.user.instructorId, tenantId);

  if (!instructor) {
    res.status(404).json({
      success: false,
      error: 'Instructor not found',
    });
    return;
  }

  res.json({
    success: true,
    data: instructor,
  });
});

/**
 * @route   GET /api/v1/instructors/:id
 * @desc    Get instructor by ID
 * @access  Private
 */
export const getInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const instructor = await instructorService.getInstructorById(id, tenantId);

  if (!instructor) {
    res.status(404).json({
      success: false,
      error: 'Instructor not found',
    });
    return;
  }

  // Same personal-field removal as getAllInstructors.
  res.json({
    success: true,
    data: instructorForCaller(req, instructor),
  });
});

/**
 * @route   POST /api/v1/instructors
 * @desc    Create new instructor
 * @access  Private
 */
export const createInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;

  const instructor = await instructorService.createInstructor(tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: instructor,
    message: 'Instructor created successfully',
  });
});

/**
 * @route   PUT /api/v1/instructors/:id
 * @desc    Update instructor
 * @access  Private
 */
export const updateInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;
  const { id } = req.params;

  // Staff edit contact, schedule and availability, never pay (§72): the
  // pay fields the form sends are dropped, so the stored rate is untouched.
  const updates = { ...req.body };
  if (req.user?.role === 'staff') {
    for (const field of PAY_FIELDS) delete updates[field];
  }

  const instructor = await instructorService.updateInstructor(id, tenantId, updates, userId);

  res.json({
    success: true,
    data: instructorForCaller(req, instructor),
    message: 'Instructor updated successfully',
  });
});

/**
 * @route   DELETE /api/v1/instructors/:id
 * @desc    Delete instructor (soft delete)
 * @access  Private
 */
export const deleteInstructor = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  await instructorService.deleteInstructor(id, tenantId);

  res.json({
    success: true,
    message: 'Instructor deleted successfully',
  });
});

/**
 * @route   GET /api/v1/instructors/:id/earnings
 * @desc    Get instructor earnings
 * @access  Private
 */
export const getInstructorEarnings = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const { startDate, endDate } = req.query;

  if (req.user?.role === 'instructor' && id !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only view your own earnings',
    });
    return;
  }

  // An instructor's own copy (§72): lessons, hours, their rate and their own
  // fee flags (owed to them only) - no lesson prices, gross/net or school
  // revenue at any depth.
  if (req.user?.role === 'instructor') {
    const [own, flags] = await Promise.all([
      instructorService.getInstructorOwnEarnings(id, tenantId, startDate as string | undefined, endDate as string | undefined),
      feeFlagService.getFeeFlagsForInstructor(tenantId, id, { instructorPayeeOnly: true }),
    ]);
    res.json({
      success: true,
      data: { ...own, feeFlags: flags.map(feeFlagForInstructorView) },
    });
    return;
  }

  const earnings = await instructorService.getInstructorEarnings(
    id,
    tenantId,
    startDate as string | undefined,
    endDate as string | undefined
  );

  res.json({
    success: true,
    data: earnings,
  });
});

/**
 * @route   GET /api/v1/instructors/:id/service-areas
 * @desc    Get the ZIP codes an instructor serves (empty = serves everywhere)
 * @access  Private
 */
export const getServiceAreas = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  if (req.user?.role === 'instructor' && id !== req.user?.instructorId) {
    res.status(403).json({
      success: false,
      error: 'Access denied: You can only view your own service areas',
    });
    return;
  }

  const zipCodes = await instructorServiceAreaService.getServiceAreas(id, tenantId);

  res.json({
    success: true,
    data: zipCodes,
  });
});

/**
 * @route   PUT /api/v1/instructors/:id/service-areas
 * @desc    Replace the full list of ZIP codes an instructor serves
 * @access  Private
 */
export const setServiceAreas = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const zipCodes = await instructorServiceAreaService.setServiceAreas(id, tenantId, req.body.zipCodes);

  res.json({
    success: true,
    data: zipCodes,
  });
});
