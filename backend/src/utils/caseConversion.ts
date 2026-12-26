/**
 * Utility functions for converting between snake_case and camelCase
 */

/**
 * Converts a snake_case string to camelCase. A number between two words is a
 * word too: emergency_contact_2_phone -> emergencyContact2Phone (§113).
 */
export function snakeToCamel(str: string): string {
  return str.replace(/_([a-z0-9])/g, (_, first) => first.toUpperCase());
}

/**
 * Converts a camelCase string to snake_case, as the columns are named: a
 * number followed by another word stands alone (emergency_contact_2_phone), a
 * number at the end belongs to its word (address_line1).
 */
export function camelToSnake(str: string): string {
  return str.replace(/[0-9]+(?=[A-Z])|[A-Z]/g, (part) => `_${part.toLowerCase()}`);
}

/**
 * Converts all keys in an object from snake_case to camelCase
 */
export function keysToCamel(obj: any): any {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(keysToCamel);
  }

  if (typeof obj === 'object' && obj.constructor === Object) {
    const converted: any = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        converted[snakeToCamel(key)] = keysToCamel(obj[key]);
      }
    }
    return converted;
  }

  return obj;
}

/**
 * Converts all keys in an object from camelCase to snake_case
 */
export function keysToSnake(obj: any): any {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(keysToSnake);
  }

  if (typeof obj === 'object' && obj.constructor === Object) {
    const converted: any = {};
    for (const key in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        converted[camelToSnake(key)] = keysToSnake(obj[key]);
      }
    }
    return converted;
  }

  return obj;
}
