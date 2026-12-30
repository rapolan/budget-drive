/**
 * Request Validation Middleware
 * Input validation and sanitization
 */

import { Request, Response, NextFunction } from 'express';
import { AppError } from './errorHandler';
import type { ProofKind } from '../types';
import { isCalendarDate } from '../utils/studentDateRules';
import { MOST_LESSONS_AT_ONCE, timeToMinutes } from '../utils/bookingRules';
import { PAYMENT_TYPES } from '../utils/paymentMethods';

// UUID validation
export const isValidUUID = (uuid: string): boolean => {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(uuid);
};

// Validate UUID parameter
export const validateUUID = (paramName: string = 'id') => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const uuid = req.params[paramName];

    if (!uuid) {
      throw new AppError(`Missing parameter: ${paramName}`, 400);
    }

    if (!isValidUUID(uuid)) {
      throw new AppError(`Invalid UUID format for ${paramName}`, 400);
    }

    next();
  };
};

// Same check as validateUUID, but for a query string parameter (e.g.
// ?excludeLessonId=<id>) rather than a route param - req.params and
// req.query are separate Express objects, so validateUUID itself can't
// reach a query param no matter the name passed to it.
export const validateUUIDQuery = (paramName: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const uuid = req.query[paramName];

    if (!uuid || typeof uuid !== 'string') {
      throw new AppError(`Missing query parameter: ${paramName}`, 400);
    }

    if (!isValidUUID(uuid)) {
      throw new AppError(`Invalid UUID format for ${paramName}`, 400);
    }

    next();
  };
};

// Validate required fields in body
export const validateRequired = (fields: string[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const missingFields: string[] = [];

    for (const field of fields) {
      if (!req.body[field] && req.body[field] !== 0 && req.body[field] !== false) {
        missingFields.push(field);
      }
    }

    if (missingFields.length > 0) {
      throw new AppError(
        `Missing required fields: ${missingFields.join(', ')}`,
        400
      );
    }

    next();
  };
};

// Validate that at least one of several field groups is fully present in
// the body. Useful when an endpoint accepts more than one equivalent
// request shape (e.g. a composed scheduledStart/scheduledEnd datetime pair,
// or separate date/startTime/endTime fields) and any one complete group is
// sufficient.
export const validateRequiredOneOf = (fieldGroups: string[][]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const groupSatisfied = (fields: string[]) =>
      fields.every((field) => req.body[field] || req.body[field] === 0 || req.body[field] === false);

    if (fieldGroups.some(groupSatisfied)) {
      next();
      return;
    }

    const optionsDescription = fieldGroups.map((fields) => fields.join('+')).join(' OR ');
    throw new AppError(`Missing required fields: one of (${optionsDescription})`, 400);
  };
};

// Validate an optional start/end date pair in the body: passes if neither
// field is present (caller wants the endpoint's own default), or both are
// present as valid YYYY-MM-DD strings with end >= start. Rejects one-sided
// pairs and malformed strings early, before the request reaches a service
// that would otherwise have to re-derive the same check. This is a cheap,
// HTTP-layer guard only - the service itself remains the authoritative
// check for any non-HTTP caller (see schedulingService.findRankedAvailableSlots).
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const validateDateRangePair = (startField: string, endField: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const start = req.body[startField];
    const end = req.body[endField];

    if (start === undefined && end === undefined) {
      next();
      return;
    }

    if (start === undefined || end === undefined) {
      throw new AppError(`${startField} and ${endField} must both be provided, or both omitted`, 400);
    }

    if (typeof start !== 'string' || !DATE_ONLY_PATTERN.test(start)) {
      throw new AppError(`${startField} must be a YYYY-MM-DD date string`, 400);
    }
    if (typeof end !== 'string' || !DATE_ONLY_PATTERN.test(end)) {
      throw new AppError(`${endField} must be a YYYY-MM-DD date string`, 400);
    }
    if (end < start) {
      throw new AppError(`${endField} must not be before ${startField}`, 400);
    }

    next();
  };
};

// Same shape as validateDateRangePair, but for a query-string range
// (?start=&end=) rather than a request body pair - GET endpoints (period
// summaries, CSV export) can't use the body-based validator above. Unlike
// validateDateRangePair, both params are REQUIRED here (no "both omitted
// is fine" case) - every caller of this validator has no sensible default
// range to fall back to silently. An endpoint that can also answer for "all
// time" uses validateDateRangeOrAllQuery below, where that is asked for
// explicitly and never by leaving the dates out.
export const validateDateRangeQuery = (startField: string, endField: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const start = req.query[startField];
    const end = req.query[endField];

    if (typeof start !== 'string' || !DATE_ONLY_PATTERN.test(start)) {
      throw new AppError(`${startField} query parameter must be a YYYY-MM-DD date string`, 400);
    }
    if (typeof end !== 'string' || !DATE_ONLY_PATTERN.test(end)) {
      throw new AppError(`${endField} query parameter must be a YYYY-MM-DD date string`, 400);
    }
    if (end < start) {
      throw new AppError(`${endField} must not be before ${startField}`, 400);
    }

    next();
  };
};

// A query-string range (?start=&end=) OR an explicit ?all=true meaning no
// date limits (fix/payments-all-time, docs/ARCHITECTURE.md section 98).
// Leaving the dates out without all=true is still a 400: a caller that lost
// its dates must not quietly get every record. all=true sent together with a
// date (even an empty one) is contradictory, and any value of `all` other
// than exactly "true" is refused, "false" included.
export const validateDateRangeOrAllQuery = (startField: string, endField: string) => {
  const validateDates = validateDateRangeQuery(startField, endField);
  return (req: Request, res: Response, next: NextFunction) => {
    const { all } = req.query;

    if (all === undefined) {
      validateDates(req, res, next);
      return;
    }
    if (all !== 'true') {
      throw new AppError('all query parameter must be true when it is sent', 400);
    }
    if (req.query[startField] !== undefined || req.query[endField] !== undefined) {
      throw new AppError(`Send either all=true or ${startField} and ${endField}, not both`, 400);
    }

    next();
  };
};

// Optional query parameters of a filtered list (GET /lessons/search). One left
// out is fine; one that is sent, even empty, must be right. `?a=1&a=2` and
// `?a[b]=1` arrive as an array or an object, and are refused too.
const queryText = (req: Request, field: string): string | undefined => {
  const value = req.query[field];
  if (value === undefined || typeof value === 'string') return value;
  throw new AppError(`${field} query parameter must be sent once, as text`, 400);
};

/** Free text. The message never repeats it: refusal reasons are logged. */
export const validateSearchTextQuery = (field: string, maxLength: number) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = queryText(req, field) ?? '';
    if (value.length > maxLength) {
      throw new AppError(`${field} query parameter must be at most ${maxLength} characters`, 400);
    }
    // PostgreSQL text can't hold it.
    if (value.includes('\u0000')) {
      throw new AppError(`${field} query parameter contains a character that can't be searched`, 400);
    }
    next();
  };
};

/** Two real YYYY-MM-DD days, both optional, also one without the other. */
export const validateOptionalDateBoundsQuery = (startField: string, endField: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const [start, end] = [startField, endField].map((field) => {
      const value = queryText(req, field);
      if (value !== undefined && !isCalendarDate(value)) {
        throw new AppError(`${field} query parameter must be a real date (YYYY-MM-DD)`, 400);
      }
      return value;
    });
    if (start !== undefined && end !== undefined && start > end) {
      throw new AppError(`${startField} must not be after ${endField}`, 400);
    }
    next();
  };
};

export const validateOptionalOneOfQuery = (field: string, allowed: readonly string[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = queryText(req, field);
    if (value !== undefined && !allowed.includes(value)) {
      throw new AppError(`${field} query parameter must be one of: ${allowed.join(', ')}`, 400);
    }
    next();
  };
};

export const validateOptionalUUIDQuery = (field: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = queryText(req, field);
    if (value !== undefined && !isValidUUID(value)) {
      throw new AppError(`Invalid UUID format for ${field}`, 400);
    }
    next();
  };
};

/** `page` from 1 and `limit` from 1 to `maxLimit`, whole numbers. */
export const validatePagingQuery = (maxLimit: number) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    // Nine digits is more than any list has, and fits in an SQL OFFSET.
    const isCount = (value: string) => /^[1-9]\d{0,8}$/.test(value);
    const page = queryText(req, 'page');
    if (page !== undefined && !isCount(page)) {
      throw new AppError('page query parameter must be a whole number from 1', 400);
    }
    const limit = queryText(req, 'limit');
    if (limit !== undefined && !(isCount(limit) && Number(limit) <= maxLimit)) {
      throw new AppError(`limit query parameter must be a whole number from 1 to ${maxLimit}`, 400);
    }
    next();
  };
};

// Coerce and validate numeric fields in the body. Postgres numeric/decimal
// columns come back through pg as JS strings ("60.00", not 60) - a value
// read from one query and passed straight into another request (e.g. a
// lesson's stored duration reused to prefill a new search) carries that
// string all the way into arithmetic deep in a service, where `+` silently
// string-concatenates instead of adding. Only present fields are checked -
// this composes with validateRequired for fields that must also be present.
// Unlike every other validator in this file, this one MUTATES req.body:
// on success it overwrites each field with its coerced Number(), so every
// downstream layer (controller, service) receives a guaranteed real number
// rather than a string that merely looks numeric.
export const validateNumeric = (fields: string[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const invalidFields: string[] = [];

    for (const field of fields) {
      if (req.body[field] === undefined || req.body[field] === null) {
        continue;
      }
      const coerced = Number(req.body[field]);
      if (Number.isNaN(coerced)) {
        invalidFields.push(field);
        continue;
      }
      req.body[field] = coerced;
    }

    if (invalidFields.length > 0) {
      throw new AppError(
        `Invalid numeric value for: ${invalidFields.join(', ')}`,
        400
      );
    }

    next();
  };
};

// Number fields with a floor - the school's settings boxes
// (fix/112-followups, docs/ARCHITECTURE.md section 87). Each rule names the
// field, the label the Settings screen shows, the floor, and whether the
// floor itself is allowed: { min: 0, allowMin: true } accepts 0 (a 0-hour
// late-cancellation window means "no late fee"); { min: 0, allowMin: false }
// means "more than 0" (a $0 default lesson cost is never right). Only
// present fields are checked (undefined/null = not provided, same as every
// optional validator here). Read-only: never changes req.body. Every broken
// field is reported in one plain-words message.
export interface NumberFloorRule {
  field: string;
  label: string;
  min: number;
  allowMin: boolean;
  hint?: string;
  /** Optional ceiling, allowed itself (fix/phase1-polish, section 91). */
  max?: number;
  /** Whole numbers only - for integer columns (fix/phase1-polish, section 91). */
  integer?: boolean;
}

export const validateNumberFloors = (rules: NumberFloorRule[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const problems: string[] = [];

    for (const { field, label, min, allowMin, hint, max, integer } of rules) {
      const raw = req.body?.[field];
      if (raw === undefined || raw === null) continue;
      const value = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
      if (typeof raw === 'boolean' || Number.isNaN(value)) {
        problems.push(`${label} must be a number.`);
        continue;
      }
      if (allowMin ? value < min : value <= min) {
        const rule =
          allowMin && min === 0 ? "can't be less than 0" : allowMin ? `must be at least ${min}` : `must be more than ${min}`;
        problems.push(`${label} ${rule}.${hint ? ` ${hint}` : ''}`);
        continue;
      }
      if (max !== undefined && value > max) {
        problems.push(`${label} must be ${max} or less.`);
        continue;
      }
      if (integer && !Number.isInteger(value)) {
        problems.push(`${label} must be a whole number.`);
      }
    }

    if (problems.length > 0) {
      throw new AppError(problems.join(' '), 400);
    }

    next();
  };
};

// Training hours (enrollments.hours_required) - every route that accepts them
// (fix/phase1-polish, docs/ARCHITECTURE.md section 91). More than 0 (a
// 0-hour program can never be completed) and at most TRAINING_HOURS_MAX
// (California behind-the-wheel is 6 h and driver education 30 h; 200 leaves
// room for long programs but catches a typo like 600). undefined and null =
// not provided, so an edit that doesn't send the box is never checked; ''
// is an empty box sent on purpose and is refused. On success the value is
// coerced to a Number (like validateNumeric, which this replaces on PUT).
// `nestedIn` reads e.g. req.body.student.hoursRequired.
export const TRAINING_HOURS_MAX = 200;

export const trainingHoursProblem = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) return null;
  const value = typeof raw === 'string' && raw.trim() === '' ? NaN : Number(raw);
  if (typeof raw === 'boolean' || typeof raw === 'object' || Number.isNaN(value)) {
    return 'Training hours must be a number.';
  }
  if (value <= 0) return 'Training hours must be more than 0.';
  if (value > TRAINING_HOURS_MAX) return `Training hours must be ${TRAINING_HOURS_MAX} or less.`;
  return null;
};

export const validateTrainingHours = (field: string = 'hoursRequired', nestedIn?: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const holder = nestedIn ? req.body?.[nestedIn] : req.body;
    if (!holder || typeof holder !== 'object') return next();
    const raw = holder[field];
    const problem = trainingHoursProblem(raw);
    if (problem) throw new AppError(problem, 400);
    if (raw !== undefined && raw !== null) holder[field] = Number(raw);
    next();
  };
};

// The form "Hours from another school" (docs/ARCHITECTURE.md section 123).
// Every box is required. Whether the date is in the future depends on the
// school's clock: otherSchoolHoursService checks that.
export const PROOF_KINDS: readonly ProofKind[] = ['transcript', 'letter', 'other'];
export const OTHER_SCHOOL_NAME_MAX = 120;

const otherSchoolHoursProblem = ({ schoolName, hours, proofDate, proofKind, proofSeen }: Record<string, unknown>): string | null => {
  if (typeof schoolName !== 'string' || !schoolName.trim()) return "Enter the school's name.";
  if (schoolName.includes('\u0000')) return "The school's name has a character that can't be saved.";
  if (schoolName.trim().length > OTHER_SCHOOL_NAME_MAX) return `The school's name can be at most ${OTHER_SCHOOL_NAME_MAX} characters.`;
  if (typeof hours !== 'number' || !Number.isFinite(hours)) return 'Enter the driving hours as a number.';
  if (hours <= 0) return 'The driving hours must be more than 0.';
  if (hours > TRAINING_HOURS_MAX) return `The driving hours can be at most ${TRAINING_HOURS_MAX}.`;
  if (!Number.isInteger(hours * 4)) return 'Enter the driving hours in quarter hours, for example 1.75.';
  if (typeof proofDate !== 'string' || !isCalendarDate(proofDate)) return 'Enter the date on the proof as a real date.';
  if (!PROOF_KINDS.some((kind) => kind === proofKind)) return 'Choose the proof: Transcript, Letter or Other.';
  if (proofSeen !== true) return 'Tick the box when you have seen the proof and a copy is in your files.';
  return null;
};

export const validateOtherSchoolHours = (req: Request, _res: Response, next: NextFunction) => {
  const problem = otherSchoolHoursProblem(req.body ?? {});
  if (problem) throw new AppError(problem, 400);
  next();
};

// Time-of-day values (instructor hours, schedules, time off). A wall-clock
// time in 24-hour form: H:MM, HH:MM or HH:MM:SS, hours 0-23 - what an HTML
// <input type="time"> sends and what a Postgres `time` column returns.
// Anything else ("25:99", "abc", 930, "9.30") used to reach Postgres and come
// back as a generic 500; these validators turn it into a clear 400 first
// (fix/availability-remaining-gates, docs/ARCHITECTURE.md section 58).
// Read-only: they never change req.body.
const TIME_OF_DAY = /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export const isValidTimeOfDay = (value: unknown): boolean =>
  typeof value === 'string' && TIME_OF_DAY.test(value);

const invalidTimeMessage = (label: string) =>
  `Invalid time for ${label}. Use 24-hour HH:MM, for example 09:30.`;

/**
 * Checks optional time fields in the body. `undefined`/`null` mean "not
 * sent" and pass (null can clear an optional time). An empty string is
 * rejected (send null to clear) unless `emptyIsAbsent` is set - only for a
 * create path that has always treated '' as "no time".
 */
export const validateTimeFields = (fields: string[], options: { emptyIsAbsent?: boolean } = {}) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    for (const field of fields) {
      const value = req.body?.[field];
      if (value === undefined || value === null) continue;
      if (value === '' && options.emptyIsAbsent) continue;
      if (!isValidTimeOfDay(value)) {
        throw new AppError(
          value === '' ? `${invalidTimeMessage(field)} To clear it, send null.` : invalidTimeMessage(field),
          400
        );
      }
    }
    next();
  };
};

/**
 * Same check for a list of entries in the body (e.g. `schedule`, `days`).
 * The list must be an array of objects. `required` fields must be present
 * on every checked entry; `onlyWhen` limits checking to entries that will
 * actually be saved (e.g. week days marked as working).
 */
export const validateTimeFieldsInList = (
  listField: string,
  fields: string[],
  options: { required?: boolean; onlyWhen?: (entry: Record<string, unknown>) => boolean } = {}
) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const list = req.body?.[listField];
    if (!Array.isArray(list)) {
      throw new AppError(`${listField} must be a list`, 400);
    }
    list.forEach((entry: unknown, index: number) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new AppError(`${listField}[${index}] must be an object`, 400);
      }
      const item = entry as Record<string, unknown>;
      if (options.onlyWhen && !options.onlyWhen(item)) return;
      for (const field of fields) {
        const value = item[field];
        const label = `${listField}[${index}].${field}`;
        if (value === undefined || value === null || value === '') {
          if (options.required) throw new AppError(`Missing time for ${label}.`, 400);
          continue;
        }
        if (!isValidTimeOfDay(value)) throw new AppError(invalidTimeMessage(label), 400);
      }
    });
    next();
  };
};

/**
 * A body field that must be exactly one of a closed list (e.g. a value a
 * database CHECK constraint enforces), so a wrong value is a 400 that
 * names the allowed choices instead of a database 500. Exact match, no
 * case-folding ("Vacation" is rejected - the stored value is "vacation").
 * Surrounding spaces never reach here: app.ts runs sanitizeBody (which
 * trims every body string) before any route. `required: false` lets an absent field (undefined) through,
 * for partial updates; anything that IS sent, including '' or null, must be
 * in the list. Read-only (fix/time-off-reason-dropdown, section 59).
 */
export const validateOneOf = (
  field: string,
  allowed: readonly string[],
  options: { required?: boolean } = {}
) => {
  const { required = true } = options;
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = req.body?.[field];
    // Optional: undefined AND null both mean "not provided" (the frontend
    // sends explicit nulls, e.g. CloseOutDialog's writeOffReasonCode for
    // "Keep owed"). A null is removed from the body so later layers see it
    // exactly as a missing field - never as "set this to NULL" (a time-off
    // update with reason: null keeps the reason, it doesn't 500 on NOT NULL).
    // '' and any other non-allowed value is still rejected below.
    if ((value === undefined || value === null) && !required) {
      if (req.body && value === null) delete req.body[field];
      next();
      return;
    }
    if (typeof value !== 'string' || !allowed.includes(value)) {
      throw new AppError(`Invalid ${field}. Choose one of: ${allowed.join(', ')}.`, 400);
    }
    next();
  };
};

// An optional #RRGGBB color (docs/ARCHITECTURE.md section 99). undefined and
// null = not provided: a null is removed from the body, like validateOneOf's,
// so it can never be stored as "no color". Anything else must be complete -
// the Branding box used to save a half-typed "#3".
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const validateHexColor = (field: string, label: string = field) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = req.body?.[field];
    if (value === undefined || value === null) {
      if (req.body && value === null) delete req.body[field];
      next();
      return;
    }
    if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
      throw new AppError(`${label} must be # and 6 characters (0-9, A-F), like #3B82F6.`, 400);
    }
    next();
  };
};

// A person's full name as typed into a profile/invite form. Trims (in
// place - like validateNumeric, this MUTATES req.body so downstream layers
// only ever see the trimmed value), requires a non-empty string of at most
// FULL_NAME_MAX_LENGTH characters (counted as Unicode characters, so an
// accented or non-Latin name isn't penalized), and rejects control
// characters. Apostrophes, hyphens and accents are all legitimate in names
// and are deliberately NOT restricted. `required: false` treats a missing
// or blank value as "not provided" (req.body[field] becomes undefined)
// rather than an error - used where an older client can't send a name yet.
export const FULL_NAME_MAX_LENGTH = 100;
const hasControlCharacter = (text: string): boolean =>
  Array.from(text).some((char) => {
    const code = char.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });

export const validateFullName = (field: string = 'fullName', options: { required?: boolean } = {}) => {
  const required = options.required !== false;
  return (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.body?.[field];

    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      throw new AppError('Full name must be text', 400);
    }

    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) {
      if (required) {
        throw new AppError('Full name is required', 400);
      }
      if (req.body) req.body[field] = undefined;
      next();
      return;
    }

    if (Array.from(value).length > FULL_NAME_MAX_LENGTH) {
      throw new AppError(`Full name must be ${FULL_NAME_MAX_LENGTH} characters or fewer`, 400);
    }
    if (hasControlCharacter(value)) {
      throw new AppError('Full name contains invalid characters', 400);
    }

    req.body[field] = value;
    next();
  };
};

// An optional phone number. Absent (undefined) means "leave unchanged";
// null or a blank string means "clear it" (normalized to null); anything
// else is trimmed and must look like a phone number and fit users.phone's
// varchar(20). Mutates req.body like validateFullName.
export const PHONE_MAX_LENGTH = 20;
const PHONE_PATTERN = /^[0-9+().\-#xX\s]+$/;

export const validateOptionalPhone = (field: string = 'phone') => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.body?.[field];

    if (raw === undefined) {
      next();
      return;
    }
    if (raw !== null && typeof raw !== 'string') {
      throw new AppError('Phone must be text', 400);
    }

    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value) {
      req.body[field] = null;
      next();
      return;
    }

    if (value.length > PHONE_MAX_LENGTH) {
      throw new AppError(`Phone must be ${PHONE_MAX_LENGTH} characters or fewer`, 400);
    }
    if (!PHONE_PATTERN.test(value)) {
      throw new AppError('Phone contains invalid characters', 400);
    }

    req.body[field] = value;
    next();
  };
};

// An optional true/false. undefined and null both mean "not provided" (a null
// is removed from the body); "true", 1 and everything else is a 400.
export const validateOptionalBoolean = (field: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const value = req.body?.[field];
    if (value === null) delete req.body[field];
    else if (value !== undefined && typeof value !== 'boolean') {
      throw new AppError(`${field} must be true or false`, 400);
    }
    next();
  };
};

// Optional free text (e.g. the instructor's after-lesson note, §72). Absent
// (undefined) passes through untouched; null or blank becomes null ("no
// note"); otherwise trimmed and at most `maxLength` characters. Mutates
// req.body like validateOptionalPhone.
export const validateOptionalText = (field: string, maxLength: number, label: string = field) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.body?.[field];
    if (raw === undefined) {
      next();
      return;
    }
    if (raw !== null && typeof raw !== 'string') {
      throw new AppError(`${label} must be text`, 400);
    }
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value.length > maxLength) {
      throw new AppError(`${label} must be ${maxLength} characters or fewer`, 400);
    }
    req.body[field] = value || null;
    next();
  };
};

// Rejects a request body carrying any field outside the allowed list.
// Self-service endpoints use this so a caller can never smuggle in a field
// the endpoint must not touch (email, role, tenant or user id) - the
// rejection is explicit rather than a silent ignore, so a mistaken client
// finds out immediately. Only field NAMES appear in the error, never values.
export const rejectUnknownBodyFields = (allowed: string[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const body = req.body;
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('Request body must be a JSON object', 400);
    }

    const unsupported = Object.keys(body).filter((key) => !allowed.includes(key));
    if (unsupported.length > 0) {
      throw new AppError(`Unsupported field(s): ${unsupported.join(', ')}`, 400);
    }

    next();
  };
};

// Sanitize input (basic XSS prevention)
export const sanitizeInput = (input: any): any => {
  if (typeof input === 'string') {
    return input
      .trim()
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/javascript:/gi, '');
  }

  if (typeof input === 'object' && input !== null) {
    const sanitized: any = Array.isArray(input) ? [] : {};
    for (const key in input) {
      sanitized[key] = sanitizeInput(input[key]);
    }
    return sanitized;
  }

  return input;
};

// Sanitize request body
export const sanitizeBody = (
  req: Request,
  _res: Response,
  next: NextFunction
) => {
  if (req.body) {
    req.body = sanitizeInput(req.body);
  }
  next();
};

/** Text without a NUL, which Postgres can't store, or nothing. */
const isOptionalText = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && !value.includes('\0'));

/** The ways to pay that a payment can be recorded with today (PaymentModal and the booking form). */
export const EVERYDAY_PAYMENT_METHODS: readonly string[] = ['cash', 'credit', 'zelle', 'venmo', 'check', 'paypal'];
/** payments.amount is numeric(12,2). */
const PAYMENT_AMOUNT_MAX = 9_999_999_999.99;
const PAYMENT_REFERENCE_MAX = 100;
const PAYMENT_TRANSACTION_ID_MAX = 255;
const LESSON_PAYMENT_FIELDS = ['amount', 'paymentMethod', 'referenceNumber'];

// One rule for each part of a payment, for the booking form and the payment routes.
const paymentAmountProblem = (amount: unknown): string | null => {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return 'The payment amount must be a number above 0.';
  if (amount > PAYMENT_AMOUNT_MAX) return 'The payment amount is too large.';
  // The number as it was written: 0.29 is money, although 0.29 * 100 is not a whole number here.
  return Number(amount.toFixed(2)) !== amount ? 'The payment amount can have at most 2 decimals.' : null;
};
const paymentMethodProblem = (method: unknown, known: readonly string[] = EVERYDAY_PAYMENT_METHODS): string | null =>
  typeof method !== 'string' || !known.includes(method) ? `The payment method must be one of: ${known.join(', ')}` : null;
const paymentReferenceProblem = (reference: unknown): string | null => {
  if (!isOptionalText(reference)) return 'The reference number must be text.';
  return typeof reference === 'string' && reference.trim().length > PAYMENT_REFERENCE_MAX ? `The reference number must be ${PAYMENT_REFERENCE_MAX} characters or fewer.` : null;
};

const lessonPaymentProblem = (payment: unknown): string | null => {
  if (typeof payment !== 'object' || payment === null || Array.isArray(payment)) return 'The payment must be an object with an amount and a method.';
  const unsupported = Object.keys(payment).filter((key) => !LESSON_PAYMENT_FIELDS.includes(key));
  if (unsupported.length > 0) return `Unsupported field(s) in the payment: ${unsupported.join(', ')}`;
  const { amount, paymentMethod, referenceNumber } = payment as Record<string, unknown>;
  return paymentAmountProblem(amount) ?? paymentMethodProblem(paymentMethod) ?? paymentReferenceProblem(referenceNumber);
};

/** What is wrong with the body of a new or changed payment, or null. Only what was given is checked. */
const paymentBodyProblem = (body: Record<string, unknown>, methods: readonly string[]): string | null => {
  const { studentId, lessonId, amount, paymentMethod, paymentType, status, date, notes, referenceNumber, bsvTransactionId } = body;
  const given = (value: unknown) => value !== undefined;
  if (given(studentId) && (typeof studentId !== 'string' || !isValidUUID(studentId))) return 'A student is needed.';
  if (given(lessonId) && (typeof lessonId !== 'string' || !isValidUUID(lessonId))) return 'The lesson is not a valid one.';
  const problem = (given(amount) ? paymentAmountProblem(amount) : null) ?? (given(paymentMethod) ? paymentMethodProblem(paymentMethod, methods) : null);
  if (problem) return problem;
  if (given(paymentType) && (typeof paymentType !== 'string' || !PAYMENT_TYPES.includes(paymentType))) return `The payment type must be one of: ${PAYMENT_TYPES.join(', ')}`;
  if (given(status) && status !== 'confirmed' && status !== 'pending') return 'The payment status must be confirmed or pending.';
  if (given(date) && (typeof date !== 'string' || !isCalendarDate(date))) return 'The payment date must be a real date (YYYY-MM-DD).';
  if (!isOptionalText(notes)) return 'The note must be text.';
  if (!isOptionalText(bsvTransactionId)) return 'The transaction ID must be text.';
  if (typeof bsvTransactionId === 'string' && bsvTransactionId.length > PAYMENT_TRANSACTION_ID_MAX) return `The transaction ID must be ${PAYMENT_TRANSACTION_ID_MAX} characters or fewer.`;
  return paymentReferenceProblem(referenceNumber);
};

/**
 * The body of POST /payments and PUT /payments/:id (docs/ARCHITECTURE.md §107):
 * the rules of a payment taken while booking, and only the methods, types and
 * statuses the app knows. `null` is not given, but for the texts, which it
 * empties. A plain number written as text ("12.50") is that number.
 */
export const validatePaymentBody = ({ isNew, bsvOn }: { isNew: boolean; bsvOn: () => boolean }) =>
  (req: Request, _res: Response, next: NextFunction) => {
    const body: Record<string, unknown> = { ...req.body };
    for (const field of ['studentId', 'lessonId', 'amount', 'paymentMethod', 'paymentType', 'status', 'date']) {
      if (body[field] === null) delete body[field];
    }
    if (isNew) {
      // No lesson, and the school's own today.
      for (const field of ['lessonId', 'date']) if (body[field] === '') delete body[field];
    }
    if (typeof body.amount === 'string' && /^\d+(\.\d+)?$/.test(body.amount)) body.amount = Number(body.amount);
    const problem = paymentBodyProblem(body, bsvOn() ? [...EVERYDAY_PAYMENT_METHODS, 'bsv', 'mnee'] : EVERYDAY_PAYMENT_METHODS);
    if (problem) throw new AppError(problem, 400);
    if (typeof body.referenceNumber === 'string') body.referenceNumber = body.referenceNumber.trim();
    req.body = body;
    next();
  };

/**
 * The optional `payment` of POST /lessons (docs/ARCHITECTURE.md §127). Absent or
 * null: booked without one. Anything but its three fields is refused, so a
 * request can't choose the payment's status, date, kind, program or school.
 */
export const validateLessonPayment = (req: Request, _res: Response, next: NextFunction) => {
  const payment = req.body?.payment;
  if (payment === null) delete req.body.payment;
  else if (payment !== undefined) {
    const problem = lessonPaymentProblem(payment);
    if (problem) throw new AppError(problem, 400);
    const { amount, paymentMethod, referenceNumber } = payment;
    req.body.payment = { amount, paymentMethod, referenceNumber: referenceNumber?.trim() || null };
  }
  next();
};

const LESSON_TIME_FIELDS = ['date', 'startTime', 'endTime', 'instructorId', 'pickupAddress'];
type LessonTimeFields = { date: string; startTime: string; endTime: string; instructorId: string; pickupAddress?: string | null };

/** What is wrong with a list of lesson times of one student, or null. */
const lessonTimesProblem = (lessons: unknown, least: number): string | null => {
  if (!Array.isArray(lessons)) return 'The lessons must be a list.';
  if (lessons.length < least || lessons.length > MOST_LESSONS_AT_ONCE) return `There can be ${least} to ${MOST_LESSONS_AT_ONCE} lessons.`;
  for (const lesson of lessons) {
    if (typeof lesson !== 'object' || lesson === null || Array.isArray(lesson)) return 'Each lesson must be an object with a date, times and an instructor.';
    const unsupported = Object.keys(lesson).filter((key) => !LESSON_TIME_FIELDS.includes(key));
    if (unsupported.length > 0) return `Unsupported field(s) in a lesson: ${unsupported.join(', ')}`;
    const { date, startTime, endTime, instructorId, pickupAddress } = lesson;
    if (typeof date !== 'string' || !isCalendarDate(date)) return 'The date of each lesson must be a real date (YYYY-MM-DD).';
    if (!isValidTimeOfDay(startTime) || !isValidTimeOfDay(endTime)) return 'Each lesson needs a start and an end time, 24-hour HH:MM.';
    if (timeToMinutes(endTime) <= timeToMinutes(startTime)) return 'A lesson must end after it starts.';
    if (typeof instructorId !== 'string' || !isValidUUID(instructorId)) return 'Each lesson needs an instructor.';
    if (!isOptionalText(pickupAddress)) return 'The pickup address must be text.';
  }
  const inOrder = (lessons as LessonTimeFields[])
    .map(({ date, startTime, endTime }) => ({ date, from: timeToMinutes(startTime), to: timeToMinutes(endTime) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.from - b.from);
  const overlaps = inOrder.some((lesson, i) => i > 0 && inOrder[i - 1].date === lesson.date && lesson.from < inOrder[i - 1].to);
  return overlaps ? 'Two of these lessons are at the same time.' : null;
};

/** Always HH:MM:SS, as they are compared with the times the database prints. */
const withSeconds = (lesson: LessonTimeFields): LessonTimeFields => ({
  ...lesson,
  startTime: `${lesson.startTime}:00`.slice(0, 8),
  endTime: `${lesson.endTime}:00`.slice(0, 8),
});

/**
 * The body of POST /lessons/several (docs/ARCHITECTURE.md §128), but for its
 * payment, which validateLessonPayment checks as for one lesson.
 */
export const validateSeveralLessons = [
  rejectUnknownBodyFields(['studentId', 'duration', 'cost', 'notes', 'lessons', 'payment']),
  (req: Request, _res: Response, next: NextFunction) => {
    const { studentId, duration, cost, notes, lessons } = req.body;
    const problem =
      typeof studentId !== 'string' || !isValidUUID(studentId) ? 'A student is needed.'
      : typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 ? 'The price must be a number, 0 or more.'
      : typeof duration !== 'number' || !Number.isInteger(duration) || duration <= 0 ? 'The length must be a whole number of minutes.'
      : !isOptionalText(notes) ? 'The note must be text.'
      : lessonTimesProblem(lessons, 2);
    if (problem) throw new AppError(problem, 400);
    if (lessons.some((l: LessonTimeFields) => timeToMinutes(l.endTime) - timeToMinutes(l.startTime) !== duration)) {
      throw new AppError('Each lesson must be as long as the length says.', 400);
    }
    req.body.lessons = lessons.map(withSeconds);
    next();
  },
];

/** The optional `picked` of a search: times the same student is about to book. Absent or null: none. */
export const validatePickedTimes = (req: Request, _res: Response, next: NextFunction) => {
  const picked = req.body?.picked;
  if (picked === undefined || picked === null) {
    if (req.body) delete req.body.picked;
    next();
    return;
  }
  const problem = lessonTimesProblem(picked, 0);
  if (problem) throw new AppError(problem, 400);
  req.body.picked = picked.map(withSeconds);
  next();
};

/**
 * The hire date of an instructor, who always has one (`hire_date` is NOT NULL).
 * Emptied while editing: it is asked for. `null` is not given: it stays as it
 * is. A new instructor without one gets today, as before.
 */
export const validateHireDate = (req: Request, _res: Response, next: NextFunction) => {
  const hireDate = req.body?.hireDate;
  if (hireDate === null) delete req.body.hireDate;
  else if (hireDate === '') {
    if (req.method === 'PUT') throw new AppError('Enter a hire date.', 400);
  } else if (hireDate !== undefined && (typeof hireDate !== 'string' || !isCalendarDate(hireDate))) {
    throw new AppError('The hire date must be a real date (YYYY-MM-DD).', 400);
  }
  next();
};
