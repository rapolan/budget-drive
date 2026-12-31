import { digits } from './people';

/**
 * Opens the device's own Messages app with a text ready in it. "?&body=" is what
 * both understand: an iPhone looks for "&body=", Android for "?…body=". An
 * apostrophe is the one sign in a name that encodeURIComponent leaves as it is.
 */
export const smsLink = (phone: string, text: string): string => `sms:${digits(phone)}?&body=${encodeURIComponent(text).replace(/'/g, '%27')}`;
