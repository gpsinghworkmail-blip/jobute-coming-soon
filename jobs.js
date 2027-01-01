(function () {
  'use strict';
  var API = 'https://gbvsqjgubukhaunpwxyf.supabase.co/functions/v1/jobs';
  var hash = new URLSearchParams(location.hash.slice(1)), $ = function (s) { return document.querySelector(s); }, main = $('main');
  function el(tag, text, cls) { var e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
  function add(p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.append(arguments[i]); return p; }
  function money(n) { return '$' + Number(n).toLocaleString('en-AU', { maximumFractionDigits: 2 }); }
  async function call(action, body) {
    if (!API) throw new Error("JobUte isn't open yet.");
    var r; try { r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action }, body)) }); } catch (e) { throw new Error("Couldn't connect. Check your internet and try again."); }
    var d = await r.json().catch(function () { return {}; }); if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.'); return d;
  }
  function done(title, text, link) { main.replaceChildren(el('h1', title), el('p', text, 'sub')); if (link) { var a = el('a', 'Test link: open the email step'); a.href = link; main.append(a); } main.tabIndex = -1; main.focus(); scrollTo(0, 0); }
  function button(text, fn, ghost) {
    var w = el('div'), b = el('button', text, 'btn' + (ghost ? ' ghost' : '')), m = el('p', '', 'msg'); m.setAttribute('role', 'alert'); b.type = 'button';
    b.onclick = async function () { b.disabled = true; m.textContent = ''; try { await fn(); } catch (e) { m.textContent = e.message; } b.disabled = false; }; return add(w, b, m);
  }
  function form(f, fn) { f.addEventListener('submit', async function (ev) { ev.preventDefault(); var b = f.querySelector('[type=submit]'), m = f.querySelector('.msg'); b.disabled = true; m.textContent = ''; try { await fn(new FormData(f)); } catch (e) { m.textContent = e.message; } b.disabled = false; }); }
  var P = hash.get('p') || undefined, NONE = "Your job is posted, but we don't have a matching tradie in your area yet. We're signing up more.";

  if ($('#post')) form($('#post'), async function (d) { var b = Object.fromEntries(d); b.terms = d.has('terms'); b.preview = P; var r = await call('post', b); done('Check your email', 'We sent a link to ' + b.email + '. Open it to send your job to local tradies. Check your junk folder if it takes a few minutes.', r.link); });
  if ($('#join')) form($('#join'), async function (d) { var b = Object.fromEntries(d); b.trades = d.getAll('trades'); b.regions = d.getAll('regions'); b.agree = d.has('agree'); b.terms = d.has('terms'); b.sms = d.has('sms'); b.preview = P; var r = await call('join', b); done('Check your email', 'We sent a link to ' + b.email + '. Open it to start getting jobs.', r.link); });

  function facts(o) { var l = el('dl', null, 'facts'); Object.keys(o).forEach(function (k) { if (o[k]) add(l, el('dt', k), el('dd', o[k])); }); return l; }
  function contact(c) { var p = el('p'), t = el('a', c.mobile), m = el('a', c.email); t.href = 'tel:' + c.mobile; m.href = 'mailto:' + c.email; p.append(c.name + ': ', t, ', ', m); return p; }
  function tradie(d, t, j) {
    var J = d.job, box = add(el('div', null, 'box'), el('p', J.details, 'pre'), facts({ Suburb: J.suburb, Budget: J.budget, When: J.timing }));
    main.replaceChildren(el('h1', J.trade + ' job in ' + J.suburb), box);
    if (d.won) main.append(add(el('div', null, 'box win'), el('h2', 'You won this job'), contact(d.contact), el('p', 'Call soon to lock in a time.')));
    else if (J.status !== 'open') main.append(add(el('div', null, 'box'), el('h2', 'This job is no longer taking quotes')));
    if (J.status === 'open') {
      var f = el('form', null, 'box'), q = d.quote || {};
      f.innerHTML = '<h2></h2><div class="row"><div class="field"><label for="price">Your price including GST</label><input id="price" name="price" type="number" min="1" step="0.01" inputmode="decimal" required></div><div class="field"><label for="start">When can you start?</label><input id="start" name="start" required maxlength="60" placeholder="e.g. Monday week"></div></div><div class="field"><label for="message">What is included? <small>(optional)</small></label><textarea id="message" name="message" rows="4" maxlength="1000"></textarea></div><button class="btn" type="submit"></button><p class="msg" role="alert"></p><p class="fine">The homeowner sees your business name and quote. You get their number if they pick you.</p>';
      f.querySelector('h2').textContent = d.quote ? 'Your quote is sent' : 'Send your quote'; f.querySelector('.btn').textContent = d.quote ? 'Update quote' : 'Send quote';
      f.price.value = q.price || ''; f.start.value = q.start_text || ''; f.message.value = q.message || '';
      form(f, async function (x) { await call('quote', Object.assign(Object.fromEntries(x), { t: t, j: j })); tradie(await call('view', { t: t, j: j }), t, j); $('form h2').scrollIntoView({ block: 'center' }); }); main.append(f);
    }
    var s = el('a', 'Stop job alerts'); s.href = 'job.html#s=' + t; main.append(add(el('p', null, 'fine'), s));
  }
  function owner(d, h) {
    var J = d.job, n = d.quotes.length; main.replaceChildren(el('h1', 'Your ' + J.trade.toLowerCase() + ' job'), el('p', J.suburb + '. ' + (J.status === 'closed' ? 'This job is closed.' : J.status === 'accepted' ? "You've picked a tradie." : n ? n + (n > 1 ? ' quotes' : ' quote') + ' so far.' : "No quotes yet. We'll email you when one comes in."), 'sub'));
    d.quotes.forEach(function (q) {
      var b = add(el('div', null, 'box' + (q.contact ? ' win' : '')), el('h2', q.business), el('div', money(q.price) + ' incl. GST', 'price'), facts({ 'Can start': q.start_text }), q.message && el('p', q.message, 'pre'), el('p', q.licence_checked ? 'Licence checked by JobUte.' : 'JobUte has not checked this licence. Check it with NSW Fair Trading before you start.', 'fine'));
      if (q.contact) add(b, contact(q.contact));
      if (J.status === 'open') { var w = el('div'), first = button('Pick this tradie', async function () { w.replaceChildren(el('p', 'Pick ' + q.business + '? We\'ll share your name, mobile and email with them and stop other quotes.'), button('Yes, pick them', async function () { owner(await call('accept', { h: h, q: q.id }), h); scrollTo(0, 0); })); }); w.append(first); b.append(w); }
      main.append(b);
    });
    main.append(add(el('div', null, 'box'), el('h2', 'What you asked for'), el('p', J.details, 'pre'), J.status === 'open' && button('Close this job', async function () { owner(await call('close', { h: h }), h); }, true)));
  }
  async function route() {
    var h = new URLSearchParams(location.hash.slice(1)), v;
    try {
      if ((v = h.get('c'))) main.replaceChildren(el('h1', 'Send your job to tradies?'), el('p', "We'll send it to tradies who match your job and area.", 'sub'), button('Yes, send it', async function () { var r = await call('confirm', { c: v }); history.replaceState(null, '', '#h=' + r.owner); owner(await call('owner', { h: r.owner }), r.owner); if (r.tradies === 0) $('.sub').textContent = NONE; }));
      else if ((v = h.get('a'))) main.replaceChildren(el('h1', 'Start job alerts?'), el('p', "We'll send jobs that match your trade and areas.", 'sub'), button('Yes, start', async function () { var r = await call('activate', { t: v }); done("You're in, " + r.name, "We'll send you a link when a matching job is posted."); }));
      else if ((v = h.get('s'))) main.replaceChildren(el('h1', 'Stop job alerts?'), el('p', "You won't get any more job emails.", 'sub'), button('Stop alerts', async function () { await call('stop', { t: v }); done('Job alerts stopped', 'Changed your mind? Use the link in your first JobUte email to start them again.'); }));
      else if ((v = h.get('h'))) owner(await call('owner', { h: v }), v);
      else if (h.get('t') && h.get('j')) tradie(await call('view', { t: h.get('t'), j: h.get('j') }), h.get('t'), h.get('j'));
      else done('Nothing to see here', 'Open the link from your JobUte email.');
    } catch (e) { done("We couldn't open this", e.message); }
  }
  if ($('#job')) { route(); addEventListener('hashchange', route); }
})();
