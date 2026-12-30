// Booking domain rules shared by the API and the web app (ADR-0004). The API's result always
// counts; clients use these to show the same numbers before saving.
export * from './deposit';
export * from './payments';
export * from './price';
export * from './rental';
export * from './seats';
export * from './stay';
