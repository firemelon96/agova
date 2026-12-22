import { describe, expect, it } from 'vitest';
import { looksLikeLink } from '../../src/bookings/emails';

// Booker-written text hidden when it reads like a web address (security reviews; known web
// endings only, owner decision 2026-12-22).
describe('looksLikeLink', () => {
  it.each([
    'https://evil.example.test',
    'see www.example',
    'Pay the balance at evil.com',
    'EVIL.COM',
    'pay at evil．com',
    'pay at evil。ph',
    'café.com',
    'go to 1.2.3.4',
    'evil.example/login',
    'Refund at evil.example',
    'site.unknownending/pay',
  ])('takes %j for a link', (value) => {
    expect(looksLikeLink(value)).toBe(true);
  });

  it.each([
    'St.Monica',
    'Brgy.San Jose, Puerto Princesa',
    'Hotel Covelandia, Rizal Ave.',
    'Ma. Teresa Santos',
    'J. P. Rizal',
    'Brgy.Concepcion',
    'Sta.Tomas',
    'Corong-Corong',
    'Room 2.15, Lio Beach',
  ])('shows %j as written', (value) => {
    expect(looksLikeLink(value)).toBe(false);
  });
});
