// Tradies join Book now here, then use the same page (by their private link) to take jobs, mark them done and get paid.
(function () {
  'use strict';
  var B = window.Book, el = B.el, add = B.add, money = B.money, main = document.getElementById('tradie'), K, T, D;
  var JOBS = { mowing: 'Lawn mowing', gutters: 'Gutter cleaning (single storey)', rubbish: 'Rubbish removal' };
  try { K = sessionStorage.getItem('bookKey') || ''; } catch (e) { K = ''; }
  function call(a, b) { return B.call(a, Object.assign({ k: K, t: T }, b)); }
  async function run(a, b) { D = await call(a, b); draw(); }
  function box(title, cls) { return add(el('div', null, 'box' + (cls ? ' ' + cls : '')), title && el('h2', title)); }
  function ticks(title, list) { var f = el('fieldset'), all = []; f.append(el('legend', title)); list.forEach(function (x) { var l = el('label', null, 'check'), i = el('input'), s = el('span', x[1]); i.type = 'checkbox'; i.value = x[0]; if (x[2]) add(s, el('br'), el('small', x[2])); f.append(add(l, i, s)); all.push(i); }); f.picked = function () { return all.filter(function (i) { return i.checked; }).map(function (i) { return i.value; }); }; return f; }

  // Insurance details and certificate, for joining and for renewing.
  function insurance() {
    var w = el('div'), a = B.field('Insurer', 'insurer', { maxlength: 80 }), c = B.field('Public liability cover ($)', 'cover', { inputmode: 'numeric', placeholder: '5,000,000' }, 'At least $5 million.'), d = B.field('Insurance ends on', 'expires', { type: 'date' });
    var l = el('label', null, 'file'), i = el('input'), m = el('p', '', 'msg'), ok = el('p', '', 'fine'), id = ''; i.type = 'file'; i.accept = 'image/*,application/pdf'; m.setAttribute('role', 'alert'); ok.setAttribute('role', 'status');
    i.onchange = async function () {
      var f = i.files[0]; i.value = ''; if (!f) return; m.textContent = ''; id = ''; ok.textContent = 'Sending...';
      try { var data = f.type === 'application/pdf' ? await read(f) : await B.shrink(f); if (data.length > 4100000) throw new Error('That file is too big. Keep it under 3 MB, or take a photo of it.'); id = (await call('paper', { data: data.split(',')[1] })).id; ok.textContent = 'Added: ' + f.name; } catch (e) { ok.textContent = ''; m.textContent = e.message; }
    };
    w.values = function () { if (!id) throw new Error('Add your insurance certificate.'); return { insurer: a.input.value, cover: c.input.value, expires: d.input.value, paper: id }; };
    return add(w, a, c, d, el('p', 'Insurance certificate. A photo or PDF. Only JobUte sees it.', 'fine'), add(l, i, el('span', 'Add certificate')), ok, m);
  }
  function read(f) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { no(new Error("That file didn't work. Try another.")); }; r.readAsDataURL(f); }); }

  async function join() {
    var areas = (await call('tstart')).areas; main.replaceChildren(el('h1', 'Get fixed-price jobs near Liverpool'), el('p', 'We email you a job with the price and what you earn. First to accept gets it. No quoting.', 'sub'));
    var how = box('How it works'), u = el('ol'); ["You see the job, photos, price and what you earn before you accept.", 'The customer has already paid.', "Mark it done and add photos of the finished job. We pay you 48 hours later, as long as the customer hasn't reported a problem.", "Our fee is 10% plus GST (11% in total), never more than $715 a job. It comes out of the job's price. You don't add a card."].forEach(function (x) { u.append(el('li', x)); }); main.append(add(how, u));
    var f = box('Your details'), F = [['Your name', 'name', { maxlength: 80, autocomplete: 'name' }], ['Business name', 'business', { maxlength: 120, autocomplete: 'organization' }], ['Mobile', 'mobile', { type: 'tel', autocomplete: 'tel', placeholder: '0400 000 000' }], ['Email', 'email', { type: 'email', autocomplete: 'email' }], ['ABN', 'abn', { inputmode: 'numeric', maxlength: 14 }], ['Licence number (optional)', 'licence', { maxlength: 60 }, 'Only if you have one that covers this work.']].map(function (x) { var w = B.field.apply(null, x); f.append(w); return [x[1], w.input]; });
    var jobs = ticks('Jobs you want', Object.keys(JOBS).map(function (k) { return [k, JOBS[k]]; })), where = ticks('Areas you cover', areas.map(function (a) { return [a.postcode, a.postcode, a.suburbs.join(', ')]; })), ins = insurance(), c = el('label', null, 'check'), ci = el('input'), cs = el('span'), a = el('a', 'terms'); ci.type = 'checkbox'; a.href = 'terms.html'; a.target = '_blank'; a.rel = 'noopener'; add(cs, 'My details are true, I agree to the ', a, ', and you can email me jobs'); add(c, ci, cs);
    main.append(f, add(box('Your work'), jobs, where), add(box('Your insurance'), ins), c, B.button('Join Book now', async function () {
      if (!ci.checked) throw new Error('Tick the box to agree.'); var b = Object.assign({ services: jobs.picked(), areas: where.picked(), terms: true }, ins.values()); F.forEach(function (x) { b[x[0]] = x[1].value; }); await call('tjoin', b);
      main.replaceChildren(el('h1', 'Check your email'), el('p', 'We sent you a link. Use it to confirm your email. Then we check your ABN and insurance.', 'sub')); scrollTo(0, 0);
    }), el('p', "We don't ask for photo ID here. Stripe, our payment company, checks that when you set up getting paid.", 'fine'));
  }

  function facts(j) { return B.facts({ When: j.when, Where: (j.address ? j.address + ', ' : '') + j.suburb + ' ' + j.postcode, Customer: j.customer && j.customer + ', ' + j.mobile, Notes: j.notes, Price: money(j.price), 'JobUte fee': money(j.fee) + ' (10% plus GST)' }); }
  function earn(j) { return add(el('div', null, 'total'), el('span', 'You earn'), el('span', money(j.earns))); }
  function finish(j) {
    var w = el('div'), first = B.button('Mark as done', async function () { var list = [], ph = B.photos(list, function (d) { return call('photo', { data: d }); }); w.replaceChildren(add(el('div', null, 'checking'), el('h3', 'Show the finished job'), el('p', 'Add 1 to 4 photos. The customer sees them.'), ph, B.button("It's all done", async function () { var ids = ph.ids(); if (!ids.length) throw new Error('Add at least 1 photo.'); await run('done', { id: j.id, photos: ids }); }), B.button('Not yet, go back', async function () { w.replaceChildren(first); }, 'back'))); }); return add(w, first);
  }
  async function payouts() {
    var r = await call('payouts'); if (r.url) { location.href = r.url; return; }
    main.replaceChildren(el('h1', 'Practice set-up'), el('p', "This stands in for Stripe's page while we test. There, a tradie proves who they are and adds their bank account.", 'sub'), add(box(), B.button('Pretend Stripe checked me', function () { return run('payouts', { practice: true }); })));
  }
  function draw() {
    var y = scrollY, good = function (k) { return D.checks.some(function (c) { return c.kind === k && c.current; }); }; main.replaceChildren(el('h1', 'Hi ' + D.name), el('p', D.business + '. Keep this page\'s link private. It\'s your sign-in.', 'sub'));
    if (!D.approved || !D.payoutsReady) {
      var s = box('Get ready for jobs', 'warn'), l = el('ul', null, 'todo'); [['Email confirmed', true], ['How you get paid is set up', D.payoutsReady], ['ABN checked by JobUte', good('abn')], ['ID checked', good('id')], ['Insurance checked by JobUte', good('insurance')], ['Approved', D.approved]].forEach(function (x) { l.append(el('li', (x[1] ? '\u2713 ' : '\u25cb ') + x[0])); }); s.append(l);
      if (!D.payoutsReady && !D.payoutsOpen) s.append(el('p', "Your email is confirmed. Book now opens soon, and we'll email you when it's time to set up how you get paid. Nothing to do until then.")); else if (!D.payoutsReady) s.append(el('p', "Stripe, our payment company, checks your ID and takes your bank details. JobUte doesn't see them."), B.button(D.payouts ? 'Finish setting up with Stripe' : 'Set up getting paid', payouts)); else s.append(el('p', "Nothing more for you to do. We'll email you when you're approved.")); main.append(s);
    }
    if (D.approved && D.payoutsReady) {
      main.append(el('h2', 'Jobs you can take')); if (!D.open.length) main.append(add(box(), el('p', "None right now. We'll email you when one comes up.")));
      D.open.forEach(function (j) { main.append(add(box(j.serviceName + ', ' + j.size), facts(j), earn(j), B.pics(j.photos), j.first ? el('p', "You've worked for this customer before, so you get first go until " + j.first + '.') : el('p', 'Open until ' + j.until + '. First to accept gets it.', 'fine'), B.sure('Accept this job', 'Take this job for ' + j.when + '? The customer will be told you are coming.', 'Yes, I\'ll do it', function () { return run('accept', { id: j.id }); }, 'btn'))); });
    }
    if (D.mine.length) main.append(el('h2', 'Your jobs'));
    D.mine.forEach(function (j) {
      var S = { taken: ['Booked', ''], done: [j.held ? 'On hold' : 'Done, waiting', j.held ? ' bad' : ''], paying: ['Payment being sent', ''], complete: ['Paid', ''] }[j.status] || ['Cancelled', ' off'], x = add(box(j.serviceName + ', ' + j.size), el('span', S[0], 'badge' + S[1]), facts(j), S[1] !== ' off' && earn(j), B.pics(j.photos), j.after.length && el('h3', 'Your finished photos'), B.pics(j.after, 'Finished job'), j.review && add(el('p', null, 'say'), B.stars(j.review.stars), ' ' + (j.review.words || '')));
      if (j.status === 'done') x.append(el('p', j.held ? "The customer reported a problem. We'll be in touch. Your payment is on hold until it's sorted." : 'We pay you after ' + j.payAfter + ", unless the customer reports a problem."));
      if (j.status === 'taken') x.append(j.started ? finish(j) : el('p', 'You can mark it done here once the job time starts.', 'fine'), B.sure("I can't make it", 'Give this job back? We\'ll offer it to other tradies and it won\'t come back to you.', 'Yes, give it back', function () { return run('drop', { id: j.id }); })); main.append(x);
    });
    if (D.stars.n) main.append(add(box('Your rating'), B.rating(D.stars)));
    var me = add(box('Your badges'), el('p', 'Customers see only what JobUte has checked and is still current.'), B.badges(D.checks.filter(function (c) { return c.current; }))); if (!D.checks.some(function (c) { return c.current; })) me.append(el('p', 'None yet.', 'fine'));
    var w = el('div'); w.append(B.button('Send new insurance papers', async function () { var i = insurance(); w.replaceChildren(i, B.button('Send', async function () { await run('insure', i.values()); alertDone('Thanks. We\'ll check it and update your badge.'); })); }, 'back')); main.append(add(me, w));
    main.append(add(box('Job emails'), el('p', D.emails ? 'On. We email you when a job matches your work and area.' : 'Off. You can still see jobs on this page.'), B.button(D.emails ? 'Stop job emails' : 'Turn job emails on', function () { return run('emails', { on: !D.emails }); }, 'btn ghost'))); scrollTo(0, y);
  }
  function alertDone(t) { var p = el('p', t, 'box win'); p.setAttribute('role', 'status'); main.prepend(p); scrollTo(0, 0); }
  async function route() {
    var h = new URLSearchParams(location.hash.slice(1)), v; if ((v = h.get('k'))) { K = v; try { sessionStorage.setItem('bookKey', v); } catch (e) {} history.replaceState(null, '', location.pathname); } T = h.get('t') || '';
    try { if (!T) return await join(); D = await call('me'); if (h.get('stop')) D = await call('emails', { on: false }); draw(); if (h.get('stop')) { history.replaceState(null, '', '#t=' + T); alertDone('Job emails are off.'); } }
    catch (e) { main.replaceChildren(el('h1', e.status === 403 ? 'Coming soon' : "We couldn't open this"), el('p', e.message)); if (e.status === 403) { var a = el('a', 'Get quote jobs now', 'btn'); a.href = 'tradie-join.html'; main.append(a); } }
  }
  addEventListener('hashchange', function () { if (location.hash) route(); }); route();
})();
