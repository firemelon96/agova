/*!
 * Kumpas booking widget (ADR-0006).
 *
 * Load it once on your site, from https://<kumpas>/embed.js. Every link to a trip's booking page
 * then opens the widget, a website builder's own buttons too:
 *   <a href="https://<kumpas>/b/<business>/services/<trip>" target="_blank" data-kumpas-book>
 * The `data-kumpas-book` mark is needed only where a speed tool merges this script into another.
 * (Never write a closing script tag in this file, even here: speed tools paste it into pages.)
 *
 * A click opens the booking over your page. If this script does not load, the link still opens
 * the trip's booking page. The window's top bar names the business. When a booking is made, the
 * link fires a `kumpas:booked` event whose `detail.status` is the booking's status (PENDING,
 * CONFIRMED, ...).
 *
 * Website builders such as Wix run pasted code in a small frame of its own, which a window can't
 * leave: there, a click opens the trip's booking page in a new tab instead.
 */
(function () {
  'use strict';
  if (window.KumpasEmbed) return;
  // Kumpas's address, from this script's own. Null when the site's speed tools merged this script
  // into another file or into the page: then it is the address each marked Book link goes to,
  // and links without the mark are left alone: they could be any site's.
  var script = document.currentScript;
  var source = script && script.src ? new URL(script.src) : null;
  var ORIGIN = source && source.pathname === '/embed.js' ? source.origin : null;
  // Reading `self` and `top` is allowed across sites; only their contents are not.
  var FRAMED = window.self !== window.top;
  // A business's trip page, the only page the widget opens.
  var TRIP = /^\/b\/[a-z0-9-]{3,40}\/services\/[0-9a-f-]{36}\/?$/;

  var STYLE =
    ':host{all:initial}' +
    '.backdrop{position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.55);' +
    'display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}' +
    '.dialog{position:relative;width:100%;max-width:560px;height:calc(100vh - 32px);' +
    'height:min(780px,calc(100dvh - 32px));background:#fff;border-radius:12px;overflow:hidden;' +
    'box-shadow:0 16px 40px rgba(15,23,42,.24);display:flex;flex-direction:column}' +
    '.bar{flex:none;display:flex;justify-content:space-between;align-items:center;gap:8px;' +
    'height:48px;padding:0 4px 0 16px;border-bottom:1px solid #e2e8f0}' +
    '.title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
    'font:600 15px/20px system-ui,sans-serif;color:#0f172a}' +
    '.close{flex:none;width:44px;height:44px;border:0;border-radius:8px;background:transparent;' +
    'color:#0f172a;cursor:pointer;display:grid;place-items:center;padding:0}' +
    '.close:hover{background:#f1f5f9}' +
    '.close:focus-visible{outline:2px solid #2563eb;outline-offset:-2px}' +
    '.body{position:relative;flex:1;min-height:0}' +
    '.loading{position:absolute;inset:0;display:grid;place-items:center;' +
    'font:14px/20px system-ui,sans-serif;color:#475569}' +
    'iframe{position:relative;width:100%;height:100%;border:0;display:block;background:transparent}' +
    '@media (max-width:640px){.backdrop{padding:0}' +
    '.dialog{max-width:none;height:100%;border-radius:0}}';

  /** A Book link's trip page and widget addresses, or null for a link it does not handle. */
  function tripOf(href) {
    var url;
    try {
      url = new URL(href, document.baseURI);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(url.protocol) || !TRIP.test(url.pathname)) return null;
    if (ORIGIN && url.origin !== ORIGIN) return null;
    // Only the trip page's own choices (a date, the first date card) go through.
    var query = new URLSearchParams();
    ['date', 'from'].forEach(function (key) {
      var value = url.searchParams.get(key);
      if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) query.set(key, value);
    });
    var search = query.toString();
    var path = url.pathname.replace(/\/$/, '') + (search ? '?' + search : '');
    return { origin: url.origin, page: url.origin + path, widget: url.origin + '/embed' + path };
  }

  var current = null;

  function close() {
    if (!current) return;
    var state = current;
    current = null;
    document.removeEventListener('keydown', onKey, true);
    state.inerted.forEach(function (el) {
      el.inert = false;
    });
    document.documentElement.style.overflow = state.overflow;
    state.host.remove();
    if (state.trigger && document.contains(state.trigger)) state.trigger.focus();
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  function open(trip, trigger) {
    close();
    var label = ((trigger && trigger.textContent) || '').replace(/\s+/g, ' ').trim();
    var host = document.createElement('div');
    host.setAttribute('data-kumpas-widget', '');
    // Some themes hide every empty `div`, which this one looks like to their styles.
    host.style.setProperty('display', 'block', 'important');
    var root = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = STYLE;
    var backdrop = document.createElement('div');
    backdrop.className = 'backdrop';
    var dialog = document.createElement('div');
    dialog.className = 'dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', label ? label : 'Book online');
    var bar = document.createElement('div');
    bar.className = 'bar';
    // Who the guest books with, as the widget's page tells it (set as text, never as markup).
    var title = document.createElement('p');
    title.className = 'title';
    title.style.margin = '0';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'close';
    button.setAttribute('aria-label', 'Close booking');
    button.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    button.addEventListener('click', close);
    var body = document.createElement('div');
    body.className = 'body';
    var loading = document.createElement('div');
    loading.className = 'loading';
    loading.textContent = 'Loading…';
    var frame = document.createElement('iframe');
    frame.title = label ? label : 'Book online';
    frame.src = trip.widget;
    frame.addEventListener('load', function () {
      loading.remove();
    });
    bar.appendChild(title);
    bar.appendChild(button);
    body.appendChild(loading);
    body.appendChild(frame);
    dialog.appendChild(bar);
    dialog.appendChild(body);
    backdrop.appendChild(dialog);
    // A click on the backdrop, outside the dialog, closes it.
    backdrop.addEventListener('click', function (event) {
      if (event.target === backdrop) close();
    });
    root.appendChild(style);
    root.appendChild(backdrop);

    // The page behind stays still and out of reach (keyboard and screen readers) while open.
    var inerted = [];
    Array.prototype.forEach.call(document.body.children, function (el) {
      if (!el.inert) {
        el.inert = true;
        inerted.push(el);
      }
    });
    current = {
      host: host,
      frame: frame,
      origin: trip.origin,
      title: title,
      trigger: trigger,
      inerted: inerted,
      overflow: document.documentElement.style.overflow,
    };
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(host);
    document.addEventListener('keydown', onKey, true);
    frame.focus();
  }

  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    // A new tab or window, as the guest asked: leave it to the browser.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var target = event.target;
    var link =
      target && target.closest ? target.closest(ORIGIN ? 'a[href]' : 'a[data-kumpas-book]') : null;
    if (!link) return;
    var trip = tripOf(link.href);
    if (!trip) return;
    if (FRAMED) {
      // The browser follows the link itself, so no pop-up blocker stops it.
      link.target = '_blank';
      link.relList.add('noopener');
      return;
    }
    event.preventDefault();
    open(trip, link);
  });

  // Only the widget's own frame is heard, and only its three messages.
  window.addEventListener('message', function (event) {
    if (!current || event.origin !== current.origin) return;
    if (event.source !== current.frame.contentWindow) return;
    var data = event.data;
    if (!data || data.source !== 'kumpas') return;
    if (data.type === 'close') {
      close();
    } else if (data.type === 'title' && typeof data.title === 'string') {
      current.title.textContent = data.title.replace(/\s+/g, ' ').trim().slice(0, 120);
    } else if (data.type === 'booked' && typeof data.status === 'string' && current.trigger) {
      current.trigger.dispatchEvent(
        new CustomEvent('kumpas:booked', { bubbles: true, detail: { status: data.status } }),
      );
    }
  });

  window.KumpasEmbed = {
    /** Opens the widget for a trip page's address, as a click on its Book link would. */
    open: function (href) {
      var trip = tripOf(href);
      if (trip && FRAMED) window.open(trip.page, '_blank', 'noopener');
      else if (trip) open(trip, document.activeElement);
      return trip !== null;
    },
    close: close,
  };
})();
