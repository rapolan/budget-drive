import base from './playwright.booking-payment.config';

// Standalone config for booking-several.spec.ts, as booking-payment's.
export default { ...base, testMatch: /booking-several\.spec\.ts/ };
