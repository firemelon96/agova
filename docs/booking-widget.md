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
<a href="https://<kumpas-address>/b/<your-page>/services/<trip>" target="_blank" data-kumpas-book>Book now</a>
```

- The first line loads the booking window. A page needs it once, even with several buttons.
- The second line is the button. Change its words, and style it as you like; keep the
  `data-kumpas-book` mark and the address.
- With the first line on a page, every link on it to one of your trips opens the booking window,
  including buttons made with your website builder.
- If the first line cannot load, the button still works: it opens the trip's booking page in a
  new tab.

## Website builders

There are three ways to add booking. The first works on every builder that has a button.

1. **Your builder's own button.** Add a button as you usually do and set its link to the address
   from **Copy link**. Guests book on the trip's booking page. No code, and no paid plan needed for
   code. To open the booking over your page instead, also add the first line of the code to your
   whole site, where the builder has a setting for site-wide code (often called custom code or code
   injection).
2. **The code.** Paste it in the builder's code block. The booking opens over your page where the
   builder allows it, and in a new tab where it does not.
3. **The booking page inside your page.** Some builders can show another page by its address. Take
   the address from **Copy link** and add `/embed` before `/b/`:
   `https://<kumpas-address>/embed/b/<your-page>/services/<trip>`. Make the box at least 700 pixels
   high.

| Builder       | Best way                                 | What to know                                                                                                                                                                                                                        |
| ------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WordPress     | The code, in a **Custom HTML** block     | Opens over your page. WordPress removes the first line for users not allowed to add scripts, and WordPress.com on plans without plugins: the button then opens a new tab.                                                            |
| Squarespace   | The code, in a **Code** block            | Opens over your page on the Core, Plus and Advanced plans. On Basic, use Squarespace's own button.                                                                                                                                  |
| Wix           | Wix's own button with the link           | Wix shows pasted code in a small frame, so the code opens a new tab. To keep guests on your page, add the first line under **Custom Code** in Wix's settings (it may need a paid plan and your own domain), or use **Embed a Site** with the `/embed` address.                                                                                    |
| Google Sites  | Its own button with the link             | We expect pasted code to be framed as on Wix, so it opens a new tab. To keep guests on your page, use **Embed**, **By URL**, with the `/embed` address.                                                                               |
| Anything else | The code if it takes code, else a button | After pasting, publish the page and try the button on the live site. A preview inside the builder often opens a new tab even where the live site does not.                                                                           |

After adding a button, always open your published site and press it once.

## Payment

PayMongo, your payment provider, opens its secure page in a new tab. Your guest pays there, then
returns to your site; the booking window updates by itself once PayMongo confirms the payment.

## Social media and messages

Under **Book button and link**, **Copy link** gives the trip's booking page. Share it in posts,
Messenger or WhatsApp; it shows the trip's name and your business.

## For developers

When a booking is made in the window over your page, the button fires a `kumpas:booked` event. Its `detail.status` is the
booking's status: `PENDING` while a deposit or your answer is awaited, `CONFIRMED` once
confirmed.

```js
document.addEventListener('kumpas:booked', (event) => {
  console.log('Booking', event.detail.status);
});
```

`window.KumpasEmbed.open(tripAddress)` opens the booking window from your own code (a new tab when
your page is itself inside a frame), and
`window.KumpasEmbed.close()` closes it.
