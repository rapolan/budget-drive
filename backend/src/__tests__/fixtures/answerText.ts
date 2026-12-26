const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * An answer as text, to search it for a word that must not be there. Random
 * ids and timestamps are left out: "827eb875-fee3-..." is no fee, and ".150Z"
 * no amount. Only a value that is an id or an instant from its first letter to
 * its last goes; its field name stays, and so does everything else.
 */
export const answerText = (body: unknown): string =>
  JSON.stringify(body, (_key, value) => (typeof value === 'string' && (UUID.test(value) || INSTANT.test(value)) ? '' : value));
