import { describe, it, expect, vi } from 'vitest';
import type { Request, Response } from 'express';
import { validateOneOf } from '../middleware/validate';
import { AppError } from '../middleware/errorHandler';

const mockRes = {} as Response;
const ALLOWED = ['uncollectable', 'goodwill'] as const;

function run(body: Record<string, unknown>, options?: { required?: boolean }) {
  const req = { body } as Request;
  const next = vi.fn();
  let error: unknown;
  try {
    validateOneOf('writeOffReasonCode', ALLOWED, options)(req, mockRes, next);
  } catch (err) {
    error = err;
  }
  return { req, next, error };
}

// feat/student-close-out: the frontend sends explicit nulls for fields it
// isn't using (CloseOutDialog's writeOffReasonCode for "Keep owed"). An
// optional field must treat null exactly like a missing one.
describe('validateOneOf', () => {
  it('optional: a missing field passes', () => {
    const { next, error } = run({}, { required: false });
    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
  });

  it('optional: null passes and is removed, so later layers see "not provided"', () => {
    const { req, next, error } = run({ writeOffReasonCode: null, other: 1 }, { required: false });
    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
    expect('writeOffReasonCode' in req.body).toBe(false);
    expect(req.body.other).toBe(1);
  });

  it.each([[''], ['forgiven'], ['GOODWILL'], [7], [false], [[]]])('optional: %j is still a 400', (value) => {
    const { next, error } = run({ writeOffReasonCode: value }, { required: false });
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(400);
    expect(next).not.toHaveBeenCalled();
  });

  it('optional: an allowed value passes unchanged', () => {
    const { req, error } = run({ writeOffReasonCode: 'goodwill' }, { required: false });
    expect(error).toBeUndefined();
    expect(req.body.writeOffReasonCode).toBe('goodwill');
  });

  it.each([[undefined], [null], ['']])('required (the default): %j is a 400', (value) => {
    const { error } = run(value === undefined ? {} : { writeOffReasonCode: value });
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(400);
  });
});
