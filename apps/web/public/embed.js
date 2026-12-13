/*!
 * Kumpas booking widget (ADR-0006).
 *
 * Paste once on your site:
 *   <script src="https://<kumpas>/embed.js" async></script>
 * and mark each Book link:
 *   <a href="https://<kumpas>/b/<business>/services/<trip>" data-kumpas-book>Book now</a>
 *
 * A click opens the booking over your page. If this script does not load, the link still opens
 * the trip's booking page. The window's top bar names the business. When a booking is made, the link fires a `kumpas:booked` event whose
 * `detail.status` is the booking's status (PENDING, CONFIRMED, ...).
 */
(function () {
  'use strict';
  if (window.KumpasEmbed) return;
  var script = document.currentScript;
  if (!script || !script.src) return;
  var ORIGIN = new URL(script.src).origin;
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

  /** The widget's address for a Book link, or null for a link it does not handle. */
  function widgetUrl(href) {
    var url;
    try {
      url = new URL(href, document.baseURI);
    } catch {
      return null;
    }
    if (url.origin !== ORIGIN || !TRIP.test(url.pathname)) return null;
    // Only the trip page's own choices (a date, the first date card) go through.
    var query = new URLSearchParams();
    ['date', 'from'].forEach(function (key) {
      var value = url.searchParams.get(key);
      if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) query.set(key, value);
    });
    var search = query.toString();
    return ORIGIN + '/embed' + url.pathname.replace(/\/$/, '') + (search ? '?' + search : '');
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

  function open(src, trigger) {
    close();
    var label = ((trigger && trigger.textContent) || '').replace(/\s+/g, ' ').trim();
    var host = document.createElement('div');
    host.setAttribute('data-kumpas-widget', '');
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
    frame.src = src;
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
    var link = target && target.closest ? target.closest('a[data-kumpas-book]') : null;
    if (!link) return;
    var src = widgetUrl(link.href);
    if (!src) return;
    event.preventDefault();
    open(src, link);
  });

  // Only the widget's own frame is heard, and only its three messages.
  window.addEventListener('message', function (event) {
    if (!current || event.origin !== ORIGIN || event.source !== current.frame.contentWindow) {
      return;
    }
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
      var src = widgetUrl(href);
      if (src) open(src, document.activeElement);
      return src !== null;
    },
    close: close,
  };
})();
