/**
 * Certificate Controller
 * HTTP handlers for certificate issuance tracking (13 CCR §340.27).
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import * as certificateService from '../services/certificateService';
import * as approvalService from '../services/approvalService';
import { actorFrom } from './approvalController';
import { getTenantId } from '../middleware/tenantContext';

/** The issue fields of a record / complete-and-issue body. */
function issueDetails(body: Record<string, unknown> | undefined, mode: 'record' | 'complete_and_issue') {
  const b = body ?? {};
  return {
    serialNumber: b.serialNumber,
    issueDate: b.issueDate,
    issuedByInstructorId: b.issuedByInstructorId ?? null,
    mode,
  };
}

/**
 * @route   GET /api/v1/certificates/worklist
 * @desc    Completed driver_training enrollments, minors as of their
 *          completion date, with no certificate recorded yet
 * @access  Private
 */
export const getWorklist = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const worklist = await certificateService.getAwaitingCertificateWorklist(tenantId);

  res.json({
    success: true,
    data: worklist,
  });
});

/**
 * @route   GET /api/v1/certificates/de-worklist
 * @desc    Driver Education's "ready for issuance" worklist - completed DE
 *          enrollments with no certificate yet, plus classroom DE
 *          enrollments that have reached 4/4 curriculum-day attendance but
 *          aren't marked complete yet (readyReason discriminates the two)
 * @access  Private
 */
export const getDeWorklist = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const worklist = await certificateService.getDeReadyForIssuanceWorklist(tenantId);

  res.json({
    success: true,
    data: worklist,
  });
});

/**
 * @route   GET /api/v1/certificates/counts
 * @desc    Issued/void tile counts for the Certificates page
 * @access  Private
 */
export const getCounts = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const counts = await certificateService.getIssuedVoidCounts(tenantId);

  res.json({
    success: true,
    data: counts,
  });
});

/**
 * @route   GET /api/v1/certificates/log
 * @desc    Every certificate record (issued and void) for the audit/browse
 *          log, newest issue date first
 * @access  Private
 */
export const getLog = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const log = await certificateService.getIssuedLog(tenantId);

  res.json({
    success: true,
    data: log,
  });
});

/**
 * @route   GET /api/v1/certificates/for-enrollments?enrollmentIds=a,b,c
 * @desc    Batched certificate lookup for a set of enrollments - used by
 *          the student record's Enrollments tab (not N+1 per enrollment)
 * @access  Private
 */
export const getForEnrollments = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const raw = req.query.enrollmentIds;
  const enrollmentIds = typeof raw === 'string' ? raw.split(',').filter(Boolean) : [];

  const certificatesByEnrollmentId = await certificateService.getCertificatesForEnrollments(enrollmentIds, tenantId);

  res.json({
    success: true,
    data: Object.fromEntries(certificatesByEnrollmentId),
  });
});

/**
 * @route   GET /api/v1/certificates/:id
 * @desc    Full assembled content of a single issued certificate (school
 *          identity, student, instructor, form type, dates) for the
 *          digital certificate view
 * @access  Private
 */
export const getCertificateDetail = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;

  const detail = await certificateService.getCertificateDetail(id, tenantId);

  res.json({
    success: true,
    data: detail,
  });
});

/**
 * @route   POST /api/v1/enrollments/:enrollmentId/certificate
 * @desc    Record a certificate against a completed enrollment - callable
 *          from the worklist or directly from any completed enrollment on
 *          a student record, regardless of age
 * @access  Private
 */
export const recordCertificate = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { enrollmentId } = req.params;

  // Issuing directly (§73): owner/admin always; staff only when the school
  // has "Staff can issue certificates" on (else 403 - staff prepare one for
  // review through POST /approvals instead). Logged as prepared and
  // approved by the same person.
  const certificate = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'certificate_issue',
    subjectId: enrollmentId,
    note: null,
    details: issueDetails(req.body, 'record'),
  });

  res.status(201).json({
    success: true,
    data: certificate,
    message: 'Certificate recorded',
  });
});

/**
 * @route   POST /api/v1/enrollments/:enrollmentId/complete-and-issue-de-certificate
 * @desc    Classroom DE's combined atomic action - marks the enrollment
 *          complete (requires 4/4 curriculum-day attendance) and records
 *          the certificate in one transaction
 * @access  Private
 */
export const completeAndIssueDeCertificate = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { enrollmentId } = req.params;

  // Same rule as recordCertificate above (§73).
  const result = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'certificate_issue',
    subjectId: enrollmentId,
    note: null,
    details: issueDetails(req.body, 'complete_and_issue'),
  });

  res.status(201).json({
    success: true,
    data: result,
    message: 'Enrollment completed and certificate recorded',
  });
});

/**
 * @route   POST /api/v1/certificates/:id/void-issued
 * @body    { reason, reissue?: { serialNumber, issueDate, issuedByInstructorId? } }
 * @desc    Void an ISSUED certificate (§73): the record stays, with its
 *          serial, who voided it, when and why. A correction is void +
 *          reissue - with `reissue`, a new certificate (new serial) is
 *          recorded on the same enrollment in the same step, linked back.
 *          Never an edit. Staff ask through POST /approvals.
 * @access  owner/admin
 */
export const voidIssuedCertificate = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const { id } = req.params;
  const body = req.body ?? {};

  const result = await approvalService.actDirectly(tenantId, actorFrom(req), {
    requestType: 'certificate_void',
    subjectId: id,
    note: body.reason ?? null,
    details: { reissue: body.reissue ?? null },
  });

  res.json({
    success: true,
    data: result,
    message: body.reissue ? 'Certificate voided and reissued' : 'Certificate voided',
  });
});

/**
 * @route   POST /api/v1/certificates/void
 * @desc    Record a spoiled/lost/stolen certificate (§340.27/DL 803
 *          accounting) - no enrollment, no student
 * @access  Private
 */
export const recordVoid = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = getTenantId(req);
  const userId = req.user?.userId;

  const certificate = await certificateService.recordVoid(tenantId, req.body, userId);

  res.status(201).json({
    success: true,
    data: certificate,
    message: 'Void certificate recorded',
  });
});
