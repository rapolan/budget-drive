/**
 * Instructor Controller
 * HTTP handlers for instructor-related endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import * as instructorService from '../services/instructorService';
import * as instructorServiceAreaService from '../services/instructorServiceAreaService';
import { getTenantId } from '../middleware/tenantContext';

/**
 * @route   GET /api/v1/instructors
 * @desc    Get all instructors for current tenant
 * @access  Private
 */
export const getAllInstructors = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);

  const instructors = await instructorService.getAllInstructors(tenantId);

  // driversLicenseNumber/driversLicenseExpiration is the instructor's own
  // personal driver's license (a distinct credential from the Driving
  // School Instructor License, intentionally unwired in the UI so far -
  // see docs/BLUEPRINTS.md), not something one instructor should see on
  // another instructor's record. Stripped for instructor-role callers the
  // same way payment/balance fields are stripped from student responses.
  const safeInstructors = req.user?.role === 'instructor'
    ? instructors.map(({ driversLicenseNumber: _dln, driversLicenseExpiration: _dle, ...rest }) => rest)
    : instructors;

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

  // Same driversLicenseNumber/driversLicenseExpiration stripping as
  // getAllInstructors - never shown to an instructor-role caller viewing a
  // DIFFERENT instructor's record. Viewing their own record via this route
  // (rather than the dedicated GET /instructors/me) still shows it - it's
  // their own PII.
  if (req.user?.role === 'instructor' && req.user?.instructorId !== id) {
    const { driversLicenseNumber: _dln, driversLicenseExpiration: _dle, ...safeInstructor } = instructor;
    res.json({
      success: true,
      data: safeInstructor,
    });
    return;
  }

  res.json({
    success: true,
    data: instructor,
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

  const instructor = await instructorService.updateInstructor(id, tenantId, req.body, userId);

  res.json({
    success: true,
    data: instructor,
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
