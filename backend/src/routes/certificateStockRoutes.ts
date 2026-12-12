/**
 * Certificate stock routes (feat/certificate-inventory, docs/ARCHITECTURE.md §74).
 *
 *   owner/admin             receive batches, existing-certificate dry run
 *   owner only              lost / stolen
 *   office (owner/admin/staff)  hand out, return, worksheet, lookups, DL 803
 *   viewer                  stock + reconcile, no student data
 *   instructor              /mine only (their own forms, no DOB / permit)
 *
 * Mounted at the generic API prefix, so every route names its own rule
 * (never router.use(rule)), placed before any validator.
 */

import { Router } from 'express';
import * as controller from '../controllers/certificateStockController';
import { authenticate } from '../middleware/auth';
import { requireTenantContext } from '../middleware/tenantContext';
import { validateUUID } from '../middleware/validate';
import { allowRoles, NOT_INSTRUCTOR, OFFICE, OWNER_ADMIN } from '../middleware/requireRole';

const router = Router();

const signedIn = [authenticate, requireTenantContext];
const readers = allowRoles(...NOT_INSTRUCTOR);
const office = allowRoles(...OFFICE);
const ownerAdmin = allowRoles(...OWNER_ADMIN);
const ownerOnly = allowRoles('owner');
const instructorOnly = allowRoles('instructor');

router.get('/certificate-stock', signedIn, readers, controller.getSummary);
router.get('/certificate-stock/held-too-long', signedIn, readers, controller.getHeldTooLong);
router.get('/certificate-stock/mine', signedIn, instructorOnly, controller.getMine);
router.get('/certificate-stock/next', signedIn, office, controller.suggestNext);
router.get(
  '/certificate-stock/existing-certificates-report',
  signedIn,
  ownerAdmin,
  controller.getExistingCertificatesReport
);
router.get('/certificate-stock/serials/:serialNumber', signedIn, office, controller.lookupSerial);
router.get(
  '/certificate-stock/instructors/:instructorId/held',
  signedIn,
  office,
  validateUUID('instructorId'),
  controller.getHeldByInstructor
);
router.get(
  '/certificate-stock/students/:studentId/btw',
  signedIn,
  office,
  validateUUID('studentId'),
  controller.getStudentBtw
);
router.get('/certificate-stock/batches/:id/serials', signedIn, readers, validateUUID('id'), controller.getBatchSerials);
router.get('/certificate-stock/batches/:id/dl803', signedIn, office, validateUUID('id'), controller.getDl803);

router.post('/certificate-stock/batches/preview', signedIn, ownerAdmin, controller.previewBatch);
router.post('/certificate-stock/batches', signedIn, ownerAdmin, controller.receiveBatch);
router.post('/certificate-stock/hand-out', signedIn, office, controller.handOut);
router.post('/certificate-stock/return', signedIn, office, controller.returnToOffice);
router.post('/certificate-stock/worksheet', signedIn, office, controller.recordWorksheet);
router.post('/certificate-stock/lost-stolen', signedIn, ownerOnly, controller.markLostStolen);

export default router;
