import base from './playwright.booking-payment.config';

// Standalone config for only-a-person.spec.ts, as booking-payment's.
export default { ...base, testMatch: /only-a-person\.spec\.ts/ };
