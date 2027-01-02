(function () {
  'use strict';
  var B = window.Book, el = B.el, add = B.add, money = B.money, main = document.getElementById('admin'), D, tab = 'Bookings', S;
  var JOBS = { mowing: 'Lawn mowing', gutters: 'Gutter cleaning', rubbish: 'Rubbish removal' }, KINDS = { abn: 'ABN', id: 'ID', insurance: 'Insurance', licence: 'Licence' };
  try { S = localStorage.getItem('bookAdmin') || ''; } catch (e) { S = ''; }
  function keep(v) { S = v; try { v ? localStorage.setItem('bookAdmin', v) : localStorage.removeItem('bookAdmin'); } catch (e) {} }
  async function call(a, b) { try { return await B.call(a, Object.assign({ s: S }, b)); } catch (e) { if (e.status === 401) { keep(''); signin('Please sign in again.'); } throw e; } }
  async function run(a, b) { D = await call(a, b); draw(); }
  function date(v) { return v ? new Date(v.length === 10 ? v + 'T00:00:00' : v).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: v.length === 10 ? undefined : 'Australia/Sydney' }) : ''; }
  function note(t) { return el('p', t, 'fine'); }
  function later(t) { return add(el('div', null, 'box warn'), el('p', 'Not ready yet: ' + t)); }

  function signin(msg) { main.replaceChildren(el('h1', 'JobUte admin'), el('p', msg || "We'll email a sign-in link to JobUte's own address. Only that inbox can get in.", 'sub'), B.button('Email me a sign-in link', async function () { var r = await B.call('login'); main.replaceChildren(el('h1', 'Check your email'), el('p', 'We sent a link to ' + r.to + '. It works once, for 15 minutes.', 'sub')); })); }
  var TABS = {
    Bookings: function (p) {
      var list = D.bookings.filter(function (b) { return b.status !== 'unpaid'; }), un = D.bookings.length - list.length; if (!list.length) p.append(el('p', 'No paid bookings yet.'));
      list.forEach(function (b) {
        var x = el('div', null, 'box'), off = b.status !== 'booked'; add(x, el('h2', b.serviceName + ', ' + b.size), el('span', { booked: 'Booked', refunding: 'Refund not finished', cancelled: 'Cancelled by customer', refunded: 'Refunded' }[b.status], 'badge' + (off ? ' off' : '')), b.pay_kind === 'practice' && el('span', 'Practice payment', 'badge off'), b.problem && !b.problem_fixed_at && el('span', 'Problem', 'badge bad'),
          B.facts({ Booking: b.ref, When: b.when, Where: b.address + ', ' + b.suburb + ' ' + b.postcode, Customer: b.name + ', ' + b.mobile + ', ' + b.email, Notes: b.notes, 'Customer paid': money(b.price), 'JobUte fee': money(b.fee), 'Tradie earns': money(b.price - b.fee), Refunded: b.refunded_at && date(b.refunded_at) + '. ' + b.refund_reason }));
        if (b.photos.length) { var w = el('div'); w.append(B.button('See photos (' + b.photos.length + ')', async function () { var r = await call('photos', { id: b.id }), t = el('div', null, 'thumbs'); r.urls.filter(Boolean).forEach(function (u) { var a = el('a'), i = el('img'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; i.src = u; i.alt = 'Job photo'; t.append(add(a, i)); }); w.replaceChildren(t); }, 'back')); x.append(w); }
        if (b.status === 'booked' || b.status === 'refunding') x.append(B.sure('Refund', 'Refund the full ' + money(b.price) + ' to ' + b.name + "? This can't be undone.", 'Yes, refund ' + money(b.price), function () { return run('refund', { id: b.id }); })); p.append(x);
      });
      if (un) p.append(note(un + (un > 1 ? ' people' : ' person') + ' started a booking but didn\'t pay.')); p.append(later('sending bookings to tradies comes in Stage 2.'));
    },
    Problems: function (p) {
      var list = D.bookings.filter(function (b) { return b.problem; }); if (!list.length) p.append(el('p', 'No problems reported.'));
      list.sort(function (a, b) { return !!a.problem_fixed_at - !!b.problem_fixed_at; }).forEach(function (b) { var x = add(el('div', null, 'box' + (b.problem_fixed_at ? '' : ' warn')), el('h2', b.ref + ': ' + b.serviceName), el('p', b.problem, 'pre'), note(b.name + ', ' + b.mobile + '. Reported ' + date(b.problem_at) + '.')); if (b.problem_fixed_at) x.append(note('Sorted ' + date(b.problem_fixed_at) + '. ' + b.problem_note)); else { var f = B.field('What did you do about it?', 'n' + b.ref, { maxlength: 500 }); add(x, f, B.button('Mark as sorted', function () { return run('fixed', { id: b.id, note: f.input.value }); })); } p.append(x); });
      p.append(note('To give the money back, use Refund on the Bookings tab.'));
    },
    Prices: function (p) {
      var any = D.prices.some(function (x) { return x.sample; }), none = D.prices.some(function (x) { return !x.cents; }); p.append(el('p', 'An empty price shows as PRICE TBC and that size can\'t be booked.'));
      Object.keys(JOBS).forEach(function (s) { var x = add(el('div', null, 'box'), el('h2', JOBS[s])); ['small', 'medium', 'large'].forEach(function (z) { var r = D.prices.find(function (q) { return q.service === s && q.size === z; }), l = el('label', z[0].toUpperCase() + z.slice(1)), i = el('input'), m = el('p', '', 'msg'), b = el('button', 'Save', 'mini'), row = el('div', null, 'priceline'); i.id = s + z; l.htmlFor = i.id; i.type = 'number'; i.min = 10; i.max = 5000; i.step = '0.01'; i.inputMode = 'decimal'; i.placeholder = 'PRICE TBC'; i.value = r.cents ? r.cents / 100 : ''; b.type = 'button'; b.setAttribute('aria-label', 'Save ' + JOBS[s] + ' ' + z); b.onclick = async function () { b.disabled = true; m.textContent = ''; try { D = await call('price', { service: s, size: z, dollars: i.value }); b.textContent = 'Saved'; if (any) draw(); setTimeout(function () { b.textContent = 'Save'; }, 1500); } catch (e) { m.textContent = e.message; } b.disabled = false; }; add(x, add(row, l, i, b), r.sample && note('Pretend price'), m); }); p.append(x); });
      var t = add(el('div', null, 'box'), el('h2', 'For testing'), el('p', 'Fill the empty boxes with pretend prices so you can try a booking. They are made up, not suggestions.')); if (none) t.append(B.button('Use pretend prices', function () { return run('samples', { on: true }); }, 'btn ghost')); if (any) t.append(B.button('Clear pretend prices', function () { return run('samples', {}); }, 'btn ghost')); if (none || any) p.append(t);
    },
    Tradies: function (p) {
      p.append(el('p', 'A badge shows only for what you\'ve checked here, with the date. It goes when it expires.')); if (!D.tradies.length) p.append(el('p', 'No tradies added yet.'));
      D.tradies.forEach(function (t) {
        var x = add(el('div', null, 'box'), el('h2', t.business), el('span', t.approved ? 'Approved' : 'Not approved', 'badge' + (t.approved ? '' : ' off')), B.facts({ Name: t.name, Contact: t.mobile + ', ' + t.email, Jobs: t.services.map(function (s) { return JOBS[s]; }).join(', ') }), el('h3', 'Checks'));
        Object.keys(KINDS).forEach(function (k) {
          var c = t.checks.find(function (y) { return y.kind === k; }), w = el('div', null, 'yn'), b = el('button', c ? 'Change' : 'Add', 'mini'), d = el('p'); add(d, el('span', c ? (c.current ? KINDS[k] + ' checked' : KINDS[k] + ' expired') : KINDS[k] + ' not checked', 'badge' + (c ? (c.current ? '' : ' bad') : ' off')), c && el('span', ' ' + date(c.checked_on) + (c.expires_on ? ', expires ' + date(c.expires_on) : '') + (c.ref ? ', ' + c.ref : ''), 'fine')); b.type = 'button'; b.setAttribute('aria-label', (c ? 'Change ' : 'Add ') + KINDS[k] + ' check');
          b.onclick = function () { var r = B.field({ abn: 'ABN (11 digits)', id: 'What you saw (no ID numbers)', insurance: 'Insurer and cover', licence: 'Licence number' }[k], 'r' + t.id + k, { maxlength: 60 }), e = k === 'abn' ? null : B.field('Expiry date' + (k === 'id' ? ' (optional)' : ''), 'e' + t.id + k, { type: 'date' }); r.input.value = c && c.ref || ''; if (e) e.input.value = c && c.expires_on || ''; w.replaceWith(add(el('div'), r, e, B.button('I\'ve checked this today', function () { return run('check', { id: t.id, kind: k, ref: r.input.value, expires: e && e.input.value }); }), c && B.button('Remove this check', function () { return run('check', { id: t.id, kind: k, off: true }); }, 'back'))); }; x.append(add(w, d, b));
        });
        x.append(B.button(t.approved ? 'Stop approving' : 'Approve for Book now', function () { return run('approve', { id: t.id, on: !t.approved }); }, 'btn' + (t.approved ? ' ghost' : ''))); p.append(x);
      });
      var f = add(el('div', null, 'box'), el('h2', 'Add a tradie')), F = [['Business name', 'business'], ['Contact name', 'name'], ['Mobile', 'mobile', { type: 'tel' }], ['Email', 'email', { type: 'email' }]].map(function (a) { var w = B.field(a[0], 't_' + a[1], a[2] || {}); f.append(w); return [a[1], w.input]; }), cs = Object.keys(JOBS).map(function (k) { var l = el('label', null, 'check'), i = el('input'); i.type = 'checkbox'; i.value = k; f.append(add(l, i, JOBS[k])); return i; });
      f.append(B.button('Add tradie', function () { var b = { services: cs.filter(function (i) { return i.checked; }).map(function (i) { return i.value; }) }; F.forEach(function (x) { b[x[0]] = x[1].value; }); return run('tradie', b); })); add(p, f, later('tradies signing themselves up and uploading papers comes in Stage 2. Use made-up details for now.'));
    },
    Fees: function (p) {
      var s = el('div', null, 'stats'); [['Fees earned', money(0)], ['Fees on booked jobs', money(D.fees.booked)], ['Refunded to customers', money(D.fees.refunded)]].forEach(function (x) { s.append(add(el('div', null, 'box'), el('b', x[1]), el('span', x[0]))); });
      add(p, s, el('p', 'The fee is 10% of the price, never more than $650 a job. It counts as earned once the job is done and the tradie is paid.'), later('jobs can\'t be finished until Stage 2, so fees earned stays at $0.'), note(D.stripe ? 'Stripe test mode is connected.' : 'Stripe isn\'t connected yet, so payments are practice ones.'));
    },
    Waitlist: function (p) { if (!D.waitlist.length) p.append(el('p', 'Nobody on the waitlist yet.')); D.waitlist.forEach(function (w) { p.append(add(el('div', null, 'box'), el('b', w.postcode), ' ' + w.email + ', ' + date(w.created_at))); }); },
    Emails: function (p) { p.append(el('p', 'While we test, emails are kept here and never sent.')); D.outbox.forEach(function (m) { p.append(add(el('div', null, 'box'), el('h2', m.subject), note('To ' + m.to_email), el('p', m.body, 'pre'))); }); }
  };
  function draw() {
    var y = scrollY, n = el('nav', null, 'tabs'), p = el('div'), open = D.bookings.filter(function (b) { return b.problem && !b.problem_fixed_at; }).length; n.setAttribute('aria-label', 'Admin pages');
    Object.keys(TABS).forEach(function (t) { var b = el('button', t + (t === 'Problems' && open ? ' (' + open + ')' : ''), 'mini'); b.type = 'button'; b.setAttribute('aria-pressed', t === tab); b.onclick = function () { tab = t; draw(); scrollTo(0, 0); }; n.append(b); });
    main.replaceChildren(el('h1', 'Admin'), n, p); TABS[tab](p); main.append(B.button('Sign out', async function () { await call('leave'); keep(''); signin(); }, 'back')); var on = n.querySelector('[aria-pressed=true]'); n.scrollLeft = on.offsetLeft - n.offsetLeft - 20; scrollTo(0, y);
  }
  (async function () {
    var l = new URLSearchParams(location.hash.slice(1)).get('l'); history.replaceState(null, '', location.pathname);
    if (l) return main.replaceChildren(el('h1', 'JobUte admin'), B.button('Sign in', async function () { keep((await B.call('enter', { l: l })).s); await run('all'); }));
    if (!S) return signin(); try { await run('all'); } catch (e) { if (S) main.replaceChildren(el('h1', "We couldn't open this"), el('p', e.message)); }
  })();
})();
