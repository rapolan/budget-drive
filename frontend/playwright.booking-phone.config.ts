import base from './playwright.booking-payment.config';

// Standalone config for booking-phone.spec.ts, as booking-payment's.
export default { ...base, testMatch: /booking-phone\.spec\.ts/ };
