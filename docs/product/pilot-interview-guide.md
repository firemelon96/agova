# Pilot interview guide: Palawan tour and activity operators

For: the Kumpas product owner, interviewing pilot candidates (PD-001).
Goal: learn how operators take and manage bookings today, so the booking schema (ADR-0004) and
PD-003 to PD-005 are based on real work, not guesses.

## Who and how

- **Who:** 5–8 small and mid-sized operators. Aim for a mix: at least 3 island-hopping or tour
  operators, 1–2 dive shops, 1–2 scheduled van transfers. Talk to the person who takes the
  bookings, plus the owner if that is someone else.
- **Length:** 40–45 minutes, in person if possible. Avoid departure and return times; it is peak
  season.
- **Language:** whichever the operator is most comfortable in. Translate the questions freely;
  keep their meaning.
- **Rules for the interviewer:**
  - Ask about what happened, not what they would do: "Tell me about the last booking you took"
    beats "Would you use online booking?"
  - Do not pitch Kumpas or show screens until the last section. Selling first changes the answers.
  - Ask to see the real thing: the Messenger thread, the notebook, the spreadsheet, the board.
  - Write down numbers and exact words where you can.
- **Privacy:** ask before taking notes or photos. Do not photograph or copy guests' names, phone
  numbers or chats; describe them instead ("a Messenger thread with a deposit screenshot").

## Opening (2 minutes)

"I'm building a booking tool for tour and activity businesses in Palawan. I'm not selling
anything today. I want to understand how you handle bookings now, including what works well.
There are no wrong answers."

## 1. The business (5 minutes)

1. What tours or activities do you run? Which ones bring in the most money?
2. How many boats, vans or guides do you have? How many staff handle bookings?
3. How many guests do you take on a normal peak-season day? On a slow day?
4. Which months are busy, and which are slow?

## 2. How bookings arrive (8 minutes)

5. Walk me through the last booking you took, from first message to the day of the trip.
6. Where do bookings come from? Roughly what share for each: walk-ins, Messenger or Facebook,
   WhatsApp or phone, hotels and resorts, agents or kiosks, online travel sites, your website.
7. For bookings from hotels or agents: who talks to the guest, who collects payment, and how do
   you pay or receive commission?
8. How far ahead do people book? How many book the same day or the day before?

## 3. Departures and seats (8 minutes) — ADR-0004 open questions 1 and 2

9. Do your trips leave at fixed times with a set number of seats? What decides that number: the
   boat, the guide, a permit, or something else?
10. Do you sell private trips (the whole boat or van for one group)? How often, compared with
    shared seats? How are they priced?
11. Does one boat or van serve more than one tour? If a boat breaks down or the weather turns,
    what happens to the bookings?
12. Do you ever combine guests with another operator to fill a boat? How does that work?
13. Has a trip ever been overbooked? What happened, and how did you find out?

## 4. Prices, payment and confirmation (8 minutes) — ADR-0004 question 3, PD-003, PD-004

14. How do you price a trip? Adult and child rates, groups, seasons?
15. What fees are added (environmental, permit, terminal, lunch)? Who collects them and when?
16. Do you take a deposit or full payment before the trip? How do guests pay: cash, GCash, Maya,
    bank transfer, card?
17. How do you confirm a booking? When do you consider it "final"? Do you ever say no to a
    booking request, and why?
18. What happens when a guest cancels or does not show up? Do you refund? How?

## 5. Tools and pain (5 minutes) — ADR-0004 question 4, product brief

19. Where do you keep the list of bookings for tomorrow? Can I see it?
20. Who on your team enters or changes bookings? How do they know what others did?
21. What takes the most time each day in handling bookings?
22. What went wrong last month because of how bookings are handled?
23. Have you tried any booking software or online travel sites? What did you like or stop using,
    and why?

## 6. Closing (8 minutes) — PD-008, PD-011

Now you may describe Kumpas in two or three sentences. Ask the price questions in this order, and
don't mention a price of your own before question 30: the first number said changes the answers.

24. What did missed, double or no-show bookings cost you last month, roughly?
25. If something fixed the problem you mentioned in question 21, what would that be worth to you
    each month?
26. At what price a month would this be too expensive, so you would not consider it?
27. At what price a month would it be so cheap that you would doubt it is any good?
28. What would it need to do on day one for you to try it with real guests?
29. Would you try it during the pilot? Who else should I talk to?
30. After the free pilot, would you pay ₱999 a month for a booking page and widget, or ₱1,999 with a
    website made for you? Which one, and what would stop you?

The prices in question 30 are proposals to test, not an offer
([OPEN_DECISIONS.md](../architecture/OPEN_DECISIONS.md), PD-008). Say so if they ask. A "yes" is
polite; whether they really pay later tells you more.

Thank them, and ask whether you may follow up with a question or two.

## Notes sheet (one per interview)

| Item | Answer |
|---|---|
| Business, place, type (tour / dive / transfer) | |
| Size: boats or vans, booking staff, guests per peak day | |
| Booking sources with rough shares | |
| Fixed departures? What limits seats? | |
| Private trips: share of bookings, pricing | |
| Shared boat or van across tours? | |
| Prices: adult/child, fees on top | |
| Deposit or full payment; payment methods | |
| How a booking is confirmed | |
| Cancellation and no-show handling | |
| Current tools | |
| Biggest pain, in their words | |
| Cost of missed, double or no-show bookings last month | |
| Value per month they mentioned | |
| Too expensive at; doubtfully cheap at | |
| ₱999 or ₱1,999 after the pilot: which, and what would stop them | |
| Willing to pilot? Referrals | |

## After the interviews

Write a short summary in this folder that answers, with the count of operators behind each
answer:

1. Private charters: in the first release or not? (ADR-0004 question 1)
2. Capacity on the departure only, or on a shared boat or van? (question 2)
3. Price structure and fees. (question 3)
4. Share of bookings entered by staff compared with guests booking themselves. (question 4)
5. Recommended confirmation policy (PD-003) and payment policy (PD-004).
6. Operators willing to pilot.
7. Pricing (PD-008): the range of "too expensive" and "too cheap" answers, how many would pay ₱999 or
   ₱1,999, and what stopped the others.

Then the booking schema can be planned.
