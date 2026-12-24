# Booking button for your website

Guests can book a trip from your own website without leaving it. You paste a short piece of code
where your Book button goes. Clicking the button opens the booking over your page: dates, start
times, guest details and, for trips with a deposit, payment.

## Get the code

1. In Kumpas, open **Services** and choose a published trip or rental.
2. Under **Book button and link**, select **Copy code**.
3. Paste it into your website where the button should be.

The code looks like this:

```html
<script src="https://<kumpas-address>/embed.js" async></script>
<a href="https://<kumpas-address>/b/<your-page>/services/<trip>" data-kumpas-book>Book now</a>
```

- The first line loads the booking window. A page needs it once, even with several buttons.
- The second line is the button. Change its words, and style it as you like; keep the
  `data-kumpas-book` mark and the address.
- If the first line cannot load, the button still works: it opens the trip's booking page.

Website builders such as WordPress, Wix and Squarespace take this in an "HTML" or "Embed code"
block.

## Payment

PayMongo, your payment provider, opens its secure page in a new tab. Your guest pays there, then
returns to your site; the booking window updates by itself once PayMongo confirms the payment.

## Social media and messages

Under **Book button and link**, **Copy link** gives the trip's booking page. Share it in posts,
Messenger or WhatsApp; it shows the trip's name and your business.

## For developers

When a booking is made, the button fires a `kumpas:booked` event. Its `detail.status` is the
booking's status: `PENDING` while a deposit or your answer is awaited, `CONFIRMED` once
confirmed.

```js
document.addEventListener('kumpas:booked', (event) => {
  console.log('Booking', event.detail.status);
});
```

`window.KumpasEmbed.open(tripAddress)` opens the booking window from your own code, and
`window.KumpasEmbed.close()` closes it.
