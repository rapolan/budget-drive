import { describe, it, expect, vi, beforeEach } from 'vitest';

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock('./client', () => ({ apiClient: { post, get } }));

import { certificateStockApi, inSentence, newWorksheetEntry, studentChangesFrom } from './certificateStock';

/**
 * §74: the worksheet and stock calls send what the backend's real-Postgres
 * tests send (certificateStockRealDb.integration.test.ts): every key, null
 * where empty, false for an unticked box. Numbers that arrive as strings
 * are coerced here, at the boundary.
 */
beforeEach(() => {
  post.mockReset();
  get.mockReset();
});

describe('newWorksheetEntry', () => {
  it('carries every key the server reads, nulls and falses kept', () => {
    expect(newWorksheetEntry({ serialNumber: 'CS0000001', expectedVersion: 2 })).toEqual({
      serialNumber: 'CS0000001',
      expectedVersion: 2,
      outcome: 'still_with_instructor',
      studentId: null,
      enrollmentId: null,
      issueDate: null,
      recordMatchesWorksheet: false,
      voidReason: null,
      spoiledReturned: false,
      confirmNotAssigned: false,
      studentChanges: null,
    });
  });
});

describe('studentChangesFrom', () => {
  const record = { dateOfBirth: '2009-03-14', learnerPermitNumber: 'I1234567', learnerPermitIssueDate: null, learnerPermitExpiration: '2026-04-01' };

  it('sends only typed values that differ from the record', () => {
    expect(studentChangesFrom(record, { learnerPermitIssueDate: '2025-04-01', learnerPermitNumber: ' I7654321 ' })).toEqual({
      learnerPermitIssueDate: '2025-04-01',
      learnerPermitNumber: 'I7654321',
    });
  });

  it('never sends an empty value or the same value again; null when nothing changed', () => {
    expect(studentChangesFrom(record, {})).toBeNull();
    expect(studentChangesFrom(record, { dateOfBirth: '2009-03-14', learnerPermitNumber: 'I1234567 ', learnerPermitExpiration: '', learnerPermitIssueDate: '   ' })).toBeNull();
  });
});

describe('certificateStockApi', () => {
  it('recordWorksheet posts { instructorId, entries } with full entries', async () => {
    post.mockResolvedValue({ data: { success: true, data: { results: [] } } });
    const e = newWorksheetEntry({ serialNumber: 'CS0000001', expectedVersion: 1 }, { outcome: 'voided', voidReason: 'Torn' });
    await certificateStockApi.recordWorksheet('instructor-1', [e]);
    expect(post).toHaveBeenCalledWith('/certificate-stock/worksheet', { instructorId: 'instructor-1', entries: [e] });
    expect(Object.keys(post.mock.calls[0][1].entries[0]).sort()).toEqual(
      ['serialNumber', 'expectedVersion', 'outcome', 'studentId', 'enrollmentId', 'issueDate', 'recordMatchesWorksheet', 'voidReason', 'spoiledReturned', 'confirmNotAssigned', 'studentChanges'].sort()
    );
  });

  it('receiveBatch sends issuedBeforeBdp: null when none were issued on paper', async () => {
    post.mockResolvedValue({ data: { success: true, data: {} } });
    await certificateStockApi.receiveBatch({ formType: 'DL_400D', firstSerial: 'CS0000001', lastSerial: 'CS0000050', receivedOn: '2026-11-03', issuedBeforeBdp: null });
    expect(post).toHaveBeenCalledWith('/certificate-stock/batches', {
      formType: 'DL_400D',
      firstSerial: 'CS0000001',
      lastSerial: 'CS0000050',
      receivedOn: '2026-11-03',
      issuedBeforeBdp: null,
    });
  });

  it('lost/stolen sends lostOn and note even when empty (the server answers 400)', async () => {
    post.mockResolvedValue({ data: { success: true, data: { count: 1, serials: [] } } });
    await certificateStockApi.markLostStolen([{ serialNumber: 'CS0000001', expectedVersion: 0 }], null, null);
    expect(post).toHaveBeenCalledWith('/certificate-stock/lost-stolen', {
      serials: [{ serialNumber: 'CS0000001', expectedVersion: 0 }],
      lostOn: null,
      note: null,
    });
  });

  it('summary coerces counts and days that arrive as strings', async () => {
    const counts = { inOffice: '3', withInstructor: '1', issued: '0', issuedBeforeBdp: '0', voided: '0', lostStolen: '0' };
    get.mockResolvedValue({
      data: {
        success: true,
        data: {
          batches: [{ id: 'b', formType: 'DL_400D', firstSerial: 'A1', lastSerial: 'A4', quantity: '4', receivedOn: '2026-11-03', counts, addsUp: true }],
          withInstructors: [{ instructorId: 'i', instructorName: 'Maria', count: '1', heldTooLongCount: '0', serials: [{ serialNumber: 'A1', expectedVersion: '1', daysHeld: '46', heldTooLong: true }] }],
          heldTooLongDays: 45,
          totals: { ...counts, received: '4' },
        },
      },
    });
    const s = await certificateStockApi.summary();
    expect(s.batches[0].quantity).toBe(4);
    expect(s.batches[0].counts.inOffice).toBe(3);
    expect(s.withInstructors[0].serials[0].daysHeld).toBe(46);
    expect(s.withInstructors[0].serials[0].expectedVersion).toBe(1);
    expect(s.totals.received).toBe(4);
  });

  it('studentBtw coerces hours that arrive as numeric strings (shown as "0 of 6", not "0.00 of 6.00")', async () => {
    get.mockResolvedValue({
      data: {
        success: true,
        data: {
          studentId: 's',
          studentName: 'Marcus Lee',
          archived: false,
          dateOfBirth: '2004-11-01',
          permitNumber: null,
          enrollments: [
            { enrollmentId: 'e1', completed: true, completionDate: '2026-12-10', hoursCompleted: '0.00', hoursTotal: '1.75', otherSchools: [{ schoolName: 'Golden State', hours: '1.75' }], hoursRequired: '6.00', underRequired: true, lessonsCompleted: '0', hasIssuedCertificate: false },
            { enrollmentId: 'e2', completed: false, completionDate: null, hoursCompleted: '2.50', hoursTotal: '2.50', otherSchools: [], hoursRequired: null, underRequired: false, lessonsCompleted: '1', hasIssuedCertificate: false },
          ],
        },
      },
    });
    const s = await certificateStockApi.studentBtw('s');
    expect(s.enrollments[0]).toMatchObject({ hoursCompleted: 0, hoursTotal: 1.75, otherSchools: [{ schoolName: 'Golden State', hours: 1.75 }], hoursRequired: 6, lessonsCompleted: 0 });
    expect(s.enrollments[1]).toMatchObject({ hoursCompleted: 2.5, hoursRequired: null, lessonsCompleted: 1 });
    expect(`${s.enrollments[0].hoursCompleted} of ${s.enrollments[0].hoursRequired}`).toBe('0 of 6');
  });
});

describe('inSentence', () => {
  it('lower-cases only the first letter, so a name keeps its case', () => {
    expect(inSentence('Issued before DL 400')).toBe('issued before DL 400');
    expect(inSentence('Lost or stolen')).toBe('lost or stolen');
  });
});
