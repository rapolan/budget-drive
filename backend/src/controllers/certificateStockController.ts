/**
 * Certificate stock controller (feat/certificate-inventory, docs/ARCHITECTURE.md §74).
 *
 * Who may call which route is decided at the route (certificateStockRoutes);
 * the one role-dependent read here is batch serials, where a viewer gets no
 * student name.
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { getTenantId } from '../middleware/tenantContext';
import * as stockService from '../services/certificateStockService';
import { actorFrom } from './approvalController';

/** @route GET /api/v1/certificate-stock  @access owner/admin/staff/viewer */
export const getSummary = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getSummary(getTenantId(req)) });
});

/** @route GET /api/v1/certificate-stock/held-too-long  @access owner/admin/staff/viewer */
export const getHeldTooLong = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getHeldTooLong(getTenantId(req)) });
});

/** @route GET /api/v1/certificate-stock/batches/:id/serials  @access owner/admin/staff/viewer (viewer: no student name) */
export const getBatchSerials = asyncHandler(async (req: Request, res: Response) => {
  const includeStudent = req.user?.role !== 'viewer';
  res.json({ success: true, data: await stockService.getBatchSerials(getTenantId(req), req.params.id, includeStudent) });
});

/** @route POST /api/v1/certificate-stock/batches/preview  @access owner/admin */
export const previewBatch = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.previewBatch(getTenantId(req), req.body ?? {}) });
});

/** @route POST /api/v1/certificate-stock/batches  @access owner/admin */
export const receiveBatch = asyncHandler(async (req: Request, res: Response) => {
  const batch = await stockService.receiveBatch(getTenantId(req), actorFrom(req), req.body ?? {});
  res.status(201).json({ success: true, data: batch, message: `${batch.quantity} forms added to stock` });
});

/** @route GET /api/v1/certificate-stock/next?formType=&count=  @access owner/admin/staff */
export const suggestNext = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.suggestNext(getTenantId(req), req.query.formType, req.query.count) });
});

/** @route GET /api/v1/certificate-stock/serials/:serialNumber  @access owner/admin/staff */
export const lookupSerial = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.lookupSerial(getTenantId(req), req.params.serialNumber) });
});

/** @route GET /api/v1/certificate-stock/instructors/:instructorId/held  @access owner/admin/staff */
export const getHeldByInstructor = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getHeldByInstructor(getTenantId(req), req.params.instructorId) });
});

/** @route GET /api/v1/certificate-stock/students/:studentId/btw  @access owner/admin/staff */
export const getStudentBtw = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getStudentBtwSummary(getTenantId(req), req.params.studentId) });
});

/** @route POST /api/v1/certificate-stock/hand-out  @body { instructorId, serials: [{ serialNumber, expectedVersion }] }  @access owner/admin/staff */
export const handOut = asyncHandler(async (req: Request, res: Response) => {
  const out = await stockService.handOut(getTenantId(req), actorFrom(req), req.body ?? {});
  res.json({ success: true, data: out, message: `${out.count} form${out.count === 1 ? '' : 's'} handed to ${out.instructorName}` });
});

/** @route POST /api/v1/certificate-stock/return  @body { serials }  @access owner/admin/staff */
export const returnToOffice = asyncHandler(async (req: Request, res: Response) => {
  const out = await stockService.returnToOffice(getTenantId(req), actorFrom(req), req.body ?? {});
  res.json({ success: true, data: out, message: `${out.count} form${out.count === 1 ? '' : 's'} returned to the office` });
});

/** @route POST /api/v1/certificate-stock/lost-stolen  @body { serials, lostOn, note }  @access owner */
export const markLostStolen = asyncHandler(async (req: Request, res: Response) => {
  const out = await stockService.markLostStolen(getTenantId(req), actorFrom(req), req.body ?? {});
  res.json({
    success: true,
    data: out,
    message: `${out.count} form${out.count === 1 ? '' : 's'} marked lost or stolen. Report ${out.count === 1 ? 'it' : 'them'} to the DMV (DL 803).`,
  });
});

/** @route POST /api/v1/certificate-stock/worksheet  @body { instructorId, entries }  @access owner/admin/staff */
export const recordWorksheet = asyncHandler(async (req: Request, res: Response) => {
  const out = await stockService.recordWorksheet(getTenantId(req), actorFrom(req), req.body ?? {});
  res.json({ success: true, data: out, message: 'Worksheet recorded' });
});

/** @route GET /api/v1/certificate-stock/batches/:id/dl803[?format=csv]  @access owner/admin/staff */
export const getDl803 = asyncHandler(async (req: Request, res: Response) => {
  const report = await stockService.getDl803(getTenantId(req), req.params.id);
  if (req.query.format === 'csv') {
    const name = `dl803-${report.batch.formType}-${report.batch.firstSerial}-${report.batch.lastSerial}.csv`.replace(/[^\w.-]/g, '_');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(stockService.dl803Csv(report.rows));
    return;
  }
  res.json({ success: true, data: report });
});

/** @route GET /api/v1/certificate-stock/mine  @access instructor (own forms only) */
export const getMine = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getMine(getTenantId(req), req.user?.instructorId) });
});

/** @route GET /api/v1/certificate-stock/existing-certificates-report  @access owner/admin (read-only dry run) */
export const getExistingCertificatesReport = asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await stockService.getExistingCertificatesReport(getTenantId(req)) });
});
