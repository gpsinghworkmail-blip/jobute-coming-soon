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

  // Book now sends bigger or unusual jobs here with the job type and suburb filled in.
  if ($('#post')) ['trade', 'suburb'].forEach(function (k) { if (hash.get(k)) $('#' + k).value = hash.get(k); });
  if ($('#post')) form($('#post'), async function (d) { var b = Object.fromEntries(d); b.terms = d.has('terms'); b.preview = P; var r = await call('post', b); done('Check your email', 'We sent a link to ' + b.email + '. Open it to send your job to local tradies. Check your junk folder if it takes a few minutes.', r.link); });
  if ($('#join')) form($('#join'), async function (d) { var b = Object.fromEntries(d); b.trades = d.getAll('trades'); b.regions = d.getAll('regions'); b.agree = d.has('agree'); b.terms = d.has('terms'); b.sms = d.has('sms'); b.preview = P; var r = await call('join', b); done('Check your email', 'We sent a link to ' + b.email + '. Open it to start getting jobs.', r.link); });

  function facts(o) { var l = el('dl', null, 'facts'); Object.keys(o).forEach(function (k) { if (o[k]) add(l, el('dt', k), el('dd', o[k])); }); return l; }
  function contact(c) { var p = el('p'), t = el('a', c.mobile), m = el('a', c.email); t.href = 'tel:' + c.mobile; m.href = 'mailto:' + c.email; p.append(c.name + ': ', t, ', ', m); return p; }
  function tradie(d, t, j) {
    var J = d.job, box = add(el('div', null, 'box'), el('p', J.details, 'pre'), facts({ Suburb: J.suburb, Budget: J.budget, When: J.timing }));
    main.replaceChildren(el('h1', J.trade + ' job in ' + J.suburb), box);
    if (d.won && d.contact) main.append(add(el('div', null, 'box win'), el('h2', 'You won this job'), contact(d.contact), el('p', 'Call soon to lock in a time.')));
    else if (d.won) main.append(unpaid(d, t, j));
    else if (J.status !== 'open') main.append(add(el('div', null, 'box'), el('h2', 'This job is no longer taking quotes')));
    if (d.won && d.fee && d.contact) main.append(paid(d, t, j));
    if (J.status === 'open' && d.card && !d.card.label) main.append(saveCard(t, j));
    else if (J.status === 'open') {
      var f = el('form', null, 'box'), q = d.quote || {};
      f.innerHTML = '<h2></h2><div class="row"><div class="field"><label for="price">Your price including GST</label><input id="price" name="price" type="number" min="1" step="0.01" inputmode="decimal" required></div><div class="field"><label for="start">When can you start?</label><input id="start" name="start" required maxlength="60" placeholder="e.g. Monday week"></div></div><div class="field"><label for="message">What is included? <small>(optional)</small></label><textarea id="message" name="message" rows="4" maxlength="1000"></textarea></div><button class="btn" type="submit"></button><p class="msg" role="alert"></p><p class="fine">The homeowner sees your business name and quote. You get their number if they pick you.</p>';
      f.querySelector('h2').textContent = d.quote ? 'Your quote is sent' : 'Send your quote'; f.querySelector('.btn').textContent = d.quote ? 'Update quote' : 'Send quote';
      f.price.value = q.price || ''; f.start.value = q.start_text || ''; f.message.value = q.message || '';
      if (d.card) {
        var total = function (n) { var c = Math.min(Math.round(n * 10), 65000); return (c + Math.round(c / 10)) / 100; }, fee = el('p', '', 'fine'), change = button('Change card', async function () { f.replaceWith(saveCard(t, j)); }, true), say = function () { var n = Number(f.price.value); fee.textContent = (n > 0 ? 'If you win, JobUte charges ' + money(total(n)) + ' including GST to your ' : 'If you win, JobUte charges 10% of your price plus GST, never more than $715, to your ') + d.card.label + '. You pay nothing if you don\'t win.'; };
        f.price.addEventListener('input', say); say(); f.querySelector('.btn').before(fee); f.append(change);
      }
      form(f, async function (x) { await call('quote', Object.assign(Object.fromEntries(x), { t: t, j: j })); tradie(await call('view', { t: t, j: j }), t, j); $('form h2').scrollIntoView({ block: 'center' }); }); main.append(f);
    }
    var s = el('a', 'Stop job alerts'); s.href = 'job.html#s=' + t; main.append(add(el('p', null, 'fine'), s));
  }
  function go(r, t, j) { if (r.url) { location.href = r.url; return new Promise(function () {}); } return call('view', { t: t, j: j }).then(function (d) { tradie(d, t, j); }); }
  function saveCard(t, j) {
    var f = el('form', null, 'box');
    f.innerHTML = '<h2>Add a card to send a quote</h2><p>Joining and quoting are free. You only pay when a homeowner picks you: 10% of your quote plus GST, never more than $715 including GST.</p><label class="check"><input type="checkbox" name="agree" required> <span>JobUte can save my card and charge it this fee each time a homeowner picks my quote. I accept the <a href="terms.html" target="_blank" rel="noopener">terms</a>.</span></label><button class="btn" type="submit">Add my card</button><p class="msg" role="alert"></p><p class="fine">You\'ll enter your card on Stripe\'s secure page. JobUte never sees the full number. Nothing is charged today.</p>';
    form(f, async function (x) { await go(await call('card', { t: t, j: j, agree: x.has('agree') }), t, j); }); return f;
  }
  function unpaid(d, t, j) {
    var b = add(el('div', null, 'box win'), el('h2', 'The homeowner picked you'));
    if (d.fee.status === 'pending') return add(b, el('p', "Your card payment is still going through. You'll see the homeowner's details here as soon as it's done."), button('Check again', function () { return go({}, t, j); }, true));
    return add(b, el('p', "We couldn't charge JobUte's " + money(d.fee.amount) + " fee to your card. Pay now and you'll get the homeowner's name, mobile and email straight away. They can pick another tradie until it's paid."), button('Pay ' + money(d.fee.amount), async function () { await go(await call('pay', { t: t, j: j }), t, j); }));
  }
  function paid(d, t, j) {
    var b = add(el('div', null, 'box'), el('h2', 'JobUte fee')), a = money(d.fee.amount);
    if (d.fee.status === 'refunded') return add(b, el('p', 'We refunded your ' + a + ' fee. It usually takes 5 to 10 business days to reach your card.'));
    if (d.fee.status === 'refund_asked') return add(b, el('p', "You've asked for your " + a + " fee back. We'll check and email you."));
    var w = el('div'), first = button("The job didn't go ahead", async function () {
      var f = el('form'); f.innerHTML = '<div class="field"><label for="reason">What happened?</label><textarea id="reason" name="reason" rows="3" maxlength="500" required></textarea><p class="fine">We\'ll let the homeowner know you said this job isn\'t going ahead.</p></div><button class="btn" type="submit">Ask for my fee back</button><p class="msg" role="alert"></p>';
      form(f, async function (x) { await call('fell', { t: t, j: j, reason: x.get('reason') }); await go({}, t, j); }); w.replaceChildren(f); f.reason.focus();
    }, true); w.append(first); return add(b, el('p', 'You paid ' + a + '.'), w);
  }
  function refund(d, v) {
    var b = add(el('div', null, 'box'), facts({ Tradie: d.business, Job: d.trade + ' in ' + d.suburb, Quote: money(d.price), Reason: d.reason, Homeowner: d.owner + ', ' + d.owner_mobile }));
    main.replaceChildren(el('h1', d.status === 'refunded' ? money(d.amount) + ' refunded' : d.status === 'refund_asked' ? 'Refund ' + money(d.amount) + '?' : 'Fee kept'), el('p', (d.test ? 'This is a test. No real money moves. ' : '') + (d.status === 'refunded' ? "The money is going back to the tradie's card." : d.status === 'refund_asked' ? "The tradie says this job isn't going ahead." : 'The tradie has been told.'), 'sub'), b);
    if (d.status === 'refund_asked') add(b, button('Refund ' + money(d.amount), async function () { refund(await call('refund', { r: v }), v); }), button('Keep the fee', async function () { refund(await call('keep', { r: v }), v); }, true));
  }
  function owner(d, h) {
    var J = d.job, n = d.quotes.length; main.replaceChildren(el('h1', 'Your ' + J.trade.toLowerCase() + ' job'), el('p', J.suburb + '. ' + (J.status === 'closed' ? 'This job is closed.' : d.waiting ? "We're waiting for your tradie to confirm." : J.status === 'accepted' ? "You've picked a tradie." : n ? n + (n > 1 ? ' quotes' : ' quote') + ' so far.' : "No quotes yet. We'll email you when one comes in."), 'sub'));
    d.quotes.forEach(function (q) {
      var b = add(el('div', null, 'box' + (q.contact ? ' win' : '')), el('h2', q.business), el('div', money(q.price) + ' incl. GST', 'price'), facts({ 'Can start': q.start_text }), q.message && el('p', q.message, 'pre'), el('p', q.licence_checked ? 'Licence checked by JobUte.' : 'JobUte has not checked this licence. Check it with NSW Fair Trading before you start.', 'fine'));
      if (q.contact) add(b, contact(q.contact));
      if (d.waiting && J.accepted_quote === q.id) { b.classList.add('win'); add(b, el('p', "You picked " + q.business + ". They need to finish one step with JobUte before we swap your contact details. We've emailed them, and we'll email you when it's done."), button('Pick someone else', async function () { owner(await call('repick', { h: h }), h); scrollTo(0, 0); }, true)); }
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
      else if ((v = h.get('r'))) refund(await call('refund_view', { r: v }), v);
      else if ((v = h.get('h'))) owner(await call('owner', { h: v }), v);
      else if (h.get('t') && h.get('j')) tradie(await call('view', { t: h.get('t'), j: h.get('j') }), h.get('t'), h.get('j'));
      else done('Nothing to see here', 'Open the link from your JobUte email.');
    } catch (e) { done("We couldn't open this", e.message); }
  }
  if ($('#job')) { route(); addEventListener('hashchange', route); addEventListener('pageshow', function (e) { if (e.persisted) route(); }); }
})();
