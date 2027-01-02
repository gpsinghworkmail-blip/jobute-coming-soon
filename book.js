(function () {
  'use strict';
  var B = window.Book, el = B.el, add = B.add, money = B.money, main = document.getElementById('book');
  var JOBS = {
    mowing: { name: 'Lawn mowing', sub: 'Front and back lawns mowed and edged', trade: 'Landscaping & turf', sizes: { small: 'Lawn up to 150 m\u00b2. A bit over half a tennis court.', medium: '150 to 400 m\u00b2. Up to one and a half tennis courts.', large: '400 to 700 m\u00b2. Up to two and a half tennis courts.' },
      yes: ['Mowing and edging', 'Paths blown clean', 'Clippings put in your green bin'], no: ['Weeding, hedges and garden beds', 'Taking clippings away', 'Grass over 15 cm high', 'Steep or rocky blocks'],
      ask: [['Is any grass higher than 15 cm?', false], ['Is any part steep or rocky?', false]], photo: 'Show all the lawn to be mowed.' },
    gutters: { name: 'Gutter cleaning', sub: 'Single storey homes only', trade: 'Roofing & gutters', sizes: { small: 'Home with up to 3 bedrooms.', medium: 'Home with 4 bedrooms.', large: 'Home with 5 bedrooms.' },
      yes: ['Leaves and dirt cleared from gutters', 'Downpipes checked for flow', 'Mess bagged and put in your bin'], no: ['Homes with two or more storeys', 'Repairs or new gutters', 'Blocked underground pipes', 'Steep or damaged roofs'],
      ask: [['Is the home single storey all the way around?', true], ['Is the roof steep or damaged?', false], ['Are there power lines touching or very close to the gutters?', false]], photo: 'Show the front of the home and the gutters.' },
    rubbish: { name: 'Rubbish removal', sub: 'No asbestos or chemicals', trade: 'Cleaning & rubbish removal', sizes: { small: 'Up to 1 m\u00b3. About 4 full wheelie bins.', medium: '1 to 3 m\u00b3. About 12 full wheelie bins.', large: '3 to 6 m\u00b3. About 25 full wheelie bins.' },
      yes: ['Loading and taking it away', 'Tip fees', 'A quick sweep after'], no: ['Asbestos, chemicals, paint and gas bottles', 'Soil, bricks and concrete', 'Tyres, mattresses and batteries', 'Anything too heavy for two people'],
      ask: [['Any asbestos, or old fibro or cement sheets that could be?', false], ['Any chemicals, paint, gas bottles or batteries?', false], ['Any soil, bricks, concrete, tyres or mattresses?', false], ['Anything too heavy for two people to carry?', false]], photo: 'Show everything you want taken.' }
  };
  var STEPS = ['Postcode', 'Job', 'Size and photos', 'Date and time', 'Pay'], S = { photos: [], answers: {} }, K, info, hash, turn = 0;
  try { K = sessionStorage.getItem('bookKey') || ''; } catch (e) { K = ''; }
  function call(a, b) { return B.call(a, Object.assign({ k: K }, b)); }
  function show(title, sub, step) {
    turn++;
    main.replaceChildren();
    if (step) { var l = el('ol', null, 'steps'); l.setAttribute('aria-hidden', 'true'); STEPS.forEach(function (x, i) { l.append(el('li', null, i < step ? 'on' : '')); }); add(main, l, el('p', 'Step ' + step + ' of 5: ' + STEPS[step - 1], 'stepname')); }
    var h = el('h1', title); h.tabIndex = -1; h.style.outline = 'none'; add(main, h, sub && el('p', sub, 'sub')); h.focus({ preventScroll: true }); scrollTo(0, 0);
  }
  function go(fn) { history.pushState({ step: fn.name }, '', location.pathname); fn(); }
  function back() { var b = el('button', 'Back', 'back'); b.type = 'button'; b.onclick = function () { history.back(); }; main.append(b); }
  function quoteUrl() { return 'post-job.html#' + new URLSearchParams({ trade: S.service ? JOBS[S.service].trade : '', suburb: S.suburb || '' }); }
  function quote(title, text) { show(title, text); var a = el('a', 'Get free quotes instead', 'btn'); a.href = quoteUrl(); main.append(a); back(); }

  function postcode() {
    show('Book a local job now', 'Lawn mowing, gutter cleaning and rubbish removal around Liverpool NSW. Fixed prices. You see the full price before you pay.', 1);
    var f = el('form', null, 'box'), i = B.field('Your postcode', 'postcode', { inputmode: 'numeric', maxlength: 4, pattern: '[0-9]{4}', required: '', autocomplete: 'postal-code' }), b = B.button('Check my area', check);
    b.btn.type = 'submit'; b.btn.onclick = null; i.input.value = S.postcode || ''; add(f, i, b); main.append(f);
    var busy, msg = b.querySelector('.msg'); async function check() { var r = await call('area', { postcode: i.input.value }); S.postcode = r.postcode; if (!r.suburbs) return go(wait); if (r.suburbs.indexOf(S.suburb) < 0) S.suburb = ''; S.suburbs = r.suburbs; go(job); }
    f.onsubmit = async function (e) { e.preventDefault(); if (busy) return; busy = b.btn.disabled = true; msg.textContent = ''; try { await check(); } catch (x) { msg.textContent = x.message; } busy = b.btn.disabled = false; };
  }
  function soon() {
    show('Book now opens soon', "Fixed-price lawn mowing, gutter cleaning and rubbish removal around Liverpool NSW. You'll see the full price before you pay. Leave your email and we'll tell you when it opens.");
    var f = el('div', null, 'box'), p = B.field('Your postcode', 'postcode', { inputmode: 'numeric', maxlength: 4, autocomplete: 'postal-code' }), i = B.field('Your email', 'email', { type: 'email', autocomplete: 'email' });
    add(f, el('h2', 'Join the waitlist'), p, i, B.button('Tell me when it opens', async function () { var r = await call('area', { postcode: p.input.value }); await call('wait', { postcode: r.postcode, email: i.input.value }); f.replaceChildren(el('h2', "You're on the list"), el('p', r.suburbs ? "We'll email you when Book now opens in " + r.postcode + '.' : "We're starting around Liverpool. We'll email you if Book now opens in " + r.postcode + '.')); })); main.append(f);
    var b = add(el('div', null, 'box'), el('h2', 'Need it done now?'), el('p', 'Post your job free and local tradies will send you quotes, anywhere in Sydney.')), a = el('a', 'Get free quotes', 'btn'), t = el('a', 'Join Book now as a tradie'); a.href = 'post-job.html'; main.append(add(b, a)); t.href = 'book-tradie.html'; main.append(add(el('p', 'Mow lawns, clean gutters or remove rubbish near Liverpool? '), t));
  }
  function wait() {
    show("We're not in " + S.postcode + ' yet', "Leave your email and we'll tell you when Book now opens there. Or post your job and get free quotes from tradies anywhere in Sydney.");
    var f = el('div', null, 'box'), i = B.field('Your email', 'email', { type: 'email', autocomplete: 'email' });
    add(f, i, B.button('Join the waitlist', async function () { await call('wait', { postcode: S.postcode, email: i.input.value }); f.replaceChildren(el('h2', "You're on the list"), el('p', "We'll only email you about Book now opening in " + S.postcode + '.')); })); main.append(f);
    var a = el('a', 'Get free quotes instead'); a.href = quoteUrl(); add(main, add(el('p'), a)); back();
  }
  function job() {
    if (!S.suburbs) return postcode(); show('What do you need done?', null, 2);
    Object.keys(JOBS).forEach(function (k) { var b = el('button', null, 'pick'); b.type = 'button'; add(b, el('b', JOBS[k].name), el('span', JOBS[k].sub)); b.onclick = function () { if (S.service !== k) { S.service = k; S.size = ''; S.answers = {}; } go(size); }; main.append(b); });
    var b = el('button', null, 'pick'); b.type = 'button'; add(b, el('b', 'Something else'), el('span', 'Post it and get free quotes')); b.onclick = function () { location.href = 'post-job.html#' + new URLSearchParams({ suburb: S.suburb || '' }); }; main.append(b); back();
  }
  function price(s) { return info.prices.find(function (p) { return p.service === S.service && p.size === s; }); }
  function priceTag(p) { return p.cents ? money(p.cents) + (p.sample ? ' (pretend)' : '') : 'PRICE TBC'; }
  function size() {
    if (!S.service) return job(); var J = JOBS[S.service]; show(J.name, S.again ? "We've filled in your answers from last time. Check them and pick a new day." : null, 3);
    var inc = el('div', null, 'box'), c = el('div', null, 'cols'); [["What's included", J.yes], ["What's not", J.no]].forEach(function (x) { var d = el('div'), u = el('ul'); x[1].forEach(function (t) { u.append(el('li', t)); }); c.append(add(d, el('h3', x[0]), u)); }); main.append(add(inc, c));
    main.append(el('h2', 'Choose a size')); var picks = [];
    Object.keys(J.sizes).forEach(function (s) { var p = price(s), b = el('button', null, 'pick'); b.type = 'button'; b.setAttribute('aria-pressed', S.size === s); add(b, add(el('b', s[0].toUpperCase() + s.slice(1)), el('span', priceTag(p), p.cents ? '' : 'tbc')), el('span', J.sizes[s])); b.onclick = function () { S.size = s; picks.forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); }; picks.push(b); main.append(b); });
    var big = el('button', null, 'pick'); big.type = 'button'; add(big, el('b', 'Bigger, or not sure'), el('span', 'Get free quotes instead')); big.onclick = function () { go(tooBig); }; main.append(big);
    var q = el('div', null, 'box'); q.append(el('h2', 'Quick check'));
    J.ask.forEach(function (a, n) { var row = el('div', null, 'yn'), d = el('div'); [['Yes', true], ['No', false]].forEach(function (o) { var b = el('button', o[0], 'mini'); b.type = 'button'; b.setAttribute('aria-pressed', S.answers[n] === o[1]); b.setAttribute('aria-label', o[0] + ': ' + a[0]); b.onclick = function () { S.answers[n] = o[1]; d.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); }; d.append(b); }); q.append(add(row, el('p', a[0]), d)); }); main.append(q);
    main.append(photos(J));
    main.append(B.button('Next: date and time', async function () {
      if (!S.size) throw new Error('Choose a size.'); if (J.ask.some(function (a, n) { return S.answers[n] === undefined; })) throw new Error('Answer each Quick check question.');
      if (J.ask.some(function (a, n) { return S.answers[n] !== a[1]; })) return go(unusual);
      if (S.photos.some(function (p) { return !p.id; })) throw new Error('Wait for your photos to finish.'); if (!S.photos.length && !reuse()) throw new Error('Add at least 1 photo.');
      if (!price(S.size).cents) throw new Error("The price for this size isn't set yet, so it can't be booked."); go(time);
    })); back();
  }
  function tooBig() { quote('This one needs a quote', 'Book now covers set sizes only. Post your job free and local tradies will send you a price.'); }
  function unusual() { quote('This one needs a quote', 'From your answers, a tradie should look at this job before giving a price. Post it free and mention anything unusual.' + (S.service === 'rubbish' ? ' Asbestos needs a licensed removalist.' : '')); }
  function photos(J) {
    var w = add(el('div', null, 'box'), el('h2', 'Photos'));
    if (reuse()) add(w, el('p', "We'll use your photos from last time. Add new ones if anything has changed.", 'fine top'), B.pics(S.old.photos, 'Photo from last time'));
    else w.append(el('p', J.photo + ' 1 to 4 photos. Tradies see these before they take your job.', 'fine top'));
    return add(w, B.photos(S.photos, function (d) { return call('photo', { data: d }); }));
  }
  function reuse() { return S.again && S.old.service === S.service && S.old.photos.length; }
  // "Book again" opens the size step with last time's answers, but the safety questions are always asked fresh.
  async function again(t) {
    if (!info) info = await call('start'); if (!info.open) return soon(); var o = await call('again', { b: t }), r = await call('area', { postcode: o.postcode }); S = { photos: [], answers: {}, again: t, old: o, postcode: o.postcode, service: o.service, size: o.size, suburb: o.suburb, suburbs: r.suburbs, d: { address: o.address, notes: o.notes || '', name: o.name, mobile: o.mobile, email: o.email } };
    history.replaceState({ step: r.suburbs ? 'size' : 'wait' }, '', location.pathname); if (r.suburbs) size(); else wait();
  }
  async function time() {
    if (!S.size) return size(); show('When suits you?', 'Your tradie arrives in the time you choose. Bookings start from tomorrow or the day after.', 4); var hold = el('p', 'Loading times...', 'fine'), mine = turn; main.append(hold);
    try { S.days = (await call('days')).days; } catch (e) { if (mine === turn) { hold.textContent = e.message; back(); } return; } if (mine !== turn) return; hold.remove(); // they may have moved on while this loaded
    main.append(picker(S.days, S)); if (S.service === 'mowing') main.append(often()); main.append(B.button('Next: your details', async function () { if (!S.day || !S.slot) throw new Error('Choose a day and an arrival time.'); go(pay); })); back();
  }
  var OFTEN = { '': ['Just once', ''], week: ['Every week', 'every week'], fortnight: ['Every fortnight', 'every fortnight'], month: ['Every month', 'every month'] };
  function often() {
    var w = add(el('div', null, 'box'), el('h2', 'How often?')), all = []; Object.keys(OFTEN).forEach(function (k) { var b = el('button', OFTEN[k][0], 'pick'); b.type = 'button'; b.setAttribute('aria-pressed', (S.every || '') === k); b.onclick = function () { S.every = k; all.forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); }; all.push(b); w.append(b); });
    return add(w, el('p', 'Skip a visit or stop any time. You pay for one visit at a time.', 'fine'));
  }
  // Writes the chosen day and slot onto `P`.
  function picker(days, P) {
    if (!days[P.day]) P.day = P.slot = '';
    var f = el('div', null, 'box'), l = el('label', 'Day'), s = el('select'), slots = el('div'); s.id = 'day'; l.htmlFor = 'day'; s.append(new Option('Choose a day', '')); Object.keys(days).sort().forEach(function (d) { s.append(new Option(B.day(d), d)); });
    function draw() { slots.replaceChildren(); if (!P.day) return; slots.append(el('h3', 'Arrival time')); if (days[P.day].indexOf(P.slot) < 0) P.slot = ''; days[P.day].forEach(function (k) { var b = el('button', { '08': '8am to 11am', 11: '11am to 2pm', 14: '2pm to 5pm' }[k], 'pick'); b.type = 'button'; b.setAttribute('aria-pressed', P.slot === k); b.onclick = function () { P.slot = k; draw(); slots.querySelector('[aria-pressed=true]').focus(); }; slots.append(b); }); }
    s.value = P.day || ''; s.onchange = function () { P.day = s.value; draw(); }; draw(); return add(f, l, s, slots);
  }
  function whenText() { return B.day(S.day) + ', ' + info.slots[S.slot]; }
  function pay() {
    if (!S.slot) return time(); var every = S.service === 'mowing' && S.every ? S.every : '', p = price(S.size), D = S.d || (S.d = {}); show('Check and pay', null, 5);
    var sum = add(el('div', null, 'box'), el('h2', JOBS[S.service].name), B.facts({ Size: S.size[0].toUpperCase() + S.size.slice(1), When: whenText(), Repeats: every && OFTEN[every][0], Where: S.postcode })), t = el('div', null, 'total'); add(t, el('span', every ? 'Full price, this visit' : 'Full price'), el('span', priceTag(p))); add(sum, t, el('p', every ? 'You pay for this visit now. Each later visit is paid on its own.' : 'Nothing more to pay for what is included.', 'fine')); main.append(sum);
    var f = el('div', null, 'box'), sl = el('label', 'Suburb'), sb = el('select'), sw = el('div', null, 'field'); sb.id = 'suburb'; sl.htmlFor = 'suburb'; sb.append(new Option('Choose your suburb', '')); S.suburbs.forEach(function (x) { sb.append(new Option(x, x)); }); sb.value = S.suburb || ''; sb.onchange = function () { S.suburb = sb.value; };
    var F = [['Street address', 'address', { maxlength: 120, autocomplete: 'street-address' }, 'We only pass this on to the tradie who takes your job.'], ['Anything they should know? (optional)', 'notes', { rows: 3, maxlength: 500, placeholder: 'e.g. side gate is unlocked, dog in yard' }, 'Only the tradie who takes your job sees this.'], ['Your name', 'name', { maxlength: 80, autocomplete: 'name' }], ['Mobile', 'mobile', { type: 'tel', autocomplete: 'tel', placeholder: '0400 000 000' }], ['Email', 'email', { type: 'email', autocomplete: 'email' }]].map(function (x) { var w = B.field.apply(null, x); w.input.value = D[x[1]] || ''; w.input.oninput = function () { D[x[1]] = w.input.value; }; return w; });
    add(f, el('h2', 'Your details'), F[0], add(sw, sl, sb), F[1], F[2], F[3], F[4]); main.append(f);
    if (every) { var rb = add(el('div', null, 'box win'), el('h2', 'How repeat mowing works')), ru = el('ul'); ['We mow ' + OFTEN[every][1] + ', in the same arrival time.', 'We email you 5 days before each visit with the day and price.', 'We charge your saved card 3 days before. ' + priceTag(p) + ' at today\'s price. If the price changes, that email tells you first.', 'Skip a visit or stop for good from your link. There\'s no fee.', 'Your usual tradie gets asked first.'].forEach(function (x) { ru.append(el('li', x)); }); main.append(add(rb, ru)); }
    var c = el('label', null, 'check'), ci = el('input'), cs = el('span'), a = el('a', 'terms'); ci.type = 'checkbox'; a.href = 'terms.html'; a.target = '_blank'; a.rel = 'noopener'; add(cs, 'What I booked matches my photos, ' + (every ? 'JobUte can save my card and charge it before each visit until I stop, ' : '') + 'and I agree to the ', a); main.append(add(c, ci, cs));
    main.append(el('p', 'You pay now. If nobody can take your job, you choose a new time or get a full refund. Free to cancel until 24 hours before. Your tradie is paid 48 hours after the job is done, so you have time to tell us about a problem.', 'fine'));
    main.append(B.button('Pay ' + priceTag(p), async function () {
      if (!S.suburb) throw new Error('Choose your suburb.'); if (!ci.checked) throw new Error('Tick the box to agree.');
      var r = await call('book', Object.assign({ service: S.service, size: S.size, postcode: S.postcode, suburb: S.suburb, day: S.day, slot: S.slot, price: p.cents, safe: true, terms: true, every: every, again: S.again, photos: S.photos.map(function (x) { return x.id; }) }, D)); next(r);
    })); back();
  }
  function next(r) { if (r.url) location.href = r.url; else if (r.practice) { history.replaceState(null, '', '#p=' + r.b); practice(r); } else location.hash = 'b=' + r.b; }
  function practice(r) {
    show('Practice payment', "This stands in for the card page while we test. There's no card and no money."); main.append(add(el('div', null, 'box'), el('div', money(r.price), 'price'), B.button('Pretend to pay', async function () { await call('practice', { b: r.b }); location.hash = 'b=' + r.b; }), B.button('Pretend the card is declined', async function () { await call('practice', { b: r.b, declined: true }); }, 'btn ghost')));
  }
  async function resume(t) { show('Finish paying', 'Your booking is saved but not paid yet.'); main.append(B.button('Pay now', async function () { next(await call('pay', { b: t })); })); var a = el('a', 'Start a new booking'); a.href = 'book.html'; add(main, add(el('p'), a)); }
  async function booking(t, d) {
    var mine = location.hash; d = d || await call('booking', { b: t }); if (mine !== location.hash) return; var T = {
      booked: ["You're booked in", 'Booking ' + d.ref + ". We're finding your tradie. You'll hear from us by " + d.answerBy + '.'], unfilled: ["We couldn't find a tradie yet", 'Nobody could take your job at that time. Sorry about that. Pick a new time, or get all your money back.'],
      taken: ['Your tradie is set', 'Booking ' + d.ref + '. ' + (d.tradie && d.tradie.business) + ' is doing your job.'], done: ['Job done', "If anything's wrong, tell us by " + d.reportBy + ". Your tradie isn't paid until then."], complete: ['All finished', 'Booking ' + d.ref + '. Your tradie has been paid.'],
      cancelled: ['Booking cancelled', "We've refunded the full " + money(d.price) + '.'], refunded: ['Booking refunded', "We've refunded the full " + money(d.price) + '.'], refunding: ['Refund on its way', "We're sending back the full " + money(d.price) + '.'] }[d.status]; if (!T) return resume(t);
    if (d.status === 'done' && d.problem && !d.problemFixed) T[1] = "We're holding your tradie's payment while we sort this out."; show(T[0], T[1]);
    if (d.status === 'unfilled') {
      var P = {}, m = el('div', null, 'box'); main.append(m, add(el('div', null, 'gap'), B.sure('Get a full refund', 'Cancel this booking and get ' + money(d.price) + ' back?', 'Yes, refund me', async function () { booking(t, await call('cancel', { b: t })); }))); m.append(el('h2', 'Pick a new time'), B.button('Show times', async function () { var days = (await call('days')).days; m.replaceWith(picker(days, P), B.button('Book this time', async function () { if (!P.day || !P.slot) throw new Error('Choose a day and an arrival time.'); booking(t, await call('newtime', { b: t, day: P.day, slot: P.slot })); })); }), el('p', "If we don't hear from you in 48 hours, we'll refund you in full.", 'fine'));
    }
    if (d.tradie) main.append(add(el('div', null, 'box win'), el('h2', d.tradie.business), B.facts({ Name: d.tradie.name, Mobile: d.tradie.mobile }), B.rating(d.tradie.stars), B.badges(d.tradie.badges)));
    if (d.after.length) main.append(add(el('div', null, 'box'), el('h2', 'Photos of the finished job'), B.pics(d.after, 'Finished job')));
    if (d.canRate) main.append(rate(t, d)); if (d.review) main.append(add(el('div', null, 'box'), el('h2', 'Your rating'), B.stars(d.review.stars), d.review.words && el('p', d.review.words, 'pre')));
    if (d.tradie && d.tradie.says.length && d.status === 'taken') { var sy = add(el('div', null, 'box'), el('h2', 'What customers said')); d.tradie.says.forEach(function (x) { add(sy, add(el('p', null, 'say'), B.stars(x.stars), ' ' + x.words, el('small', x.name + ', ' + x.suburb + ', ' + B.date(x.on)))); }); main.append(sy); }
    main.append(add(el('div', null, 'box' + (d.status === 'booked' ? ' win' : '')), el('h2', d.serviceName + ', ' + d.size), B.facts({ When: d.when, Where: d.address + ', ' + d.suburb + ' ' + d.postcode, Notes: d.notes, Paid: money(d.price) + (d.practice ? ' (practice, no real money)' : '') })));
    if (d.status === 'booked') main.append(add(el('div', null, 'box'), el('h2', 'What happens next'), el('p', "A tradie near you takes the job and we'll email you their name. If nobody can take it, you choose a new time or get a full refund."), el('p', "Keep this page's link. You can use it to see or cancel your booking.", 'fine')));
    if (d.status === 'taken') main.append(add(el('div', null, 'box'), el('h2', 'What happens next'), el('p', "Your tradie comes at the time you chose. When they mark the job done, you have 48 hours to tell us if anything's wrong. Then they get paid.")));
    if (d.plan) { var pl = el('a', d.plan.active ? 'Skip, stop or see visits' : 'See your visits', 'btn ghost'); pl.href = '#r=' + d.plan.r; main.append(add(el('div', null, 'box'), el('h2', d.plan.active ? 'Repeats ' + d.plan.every : 'Repeat mowing stopped'), d.plan.active && el('p', 'Next visit: ' + d.plan.next + '.'), pl)); }
    if (d.problem) main.append(add(el('div', null, 'box warn'), el('h2', d.problemFixed ? 'Problem sorted' : "We've got your message"), el('p', d.problem, 'pre')));
    if (d.canCancel && d.status !== 'unfilled') main.append(B.sure('Cancel booking', 'Cancel this booking and get ' + money(d.price) + ' back?', 'Yes, cancel it', async function () { booking(t, await call('cancel', { b: t })); }));
    if (d.canAgain && ['done', 'complete', 'cancelled', 'refunded'].indexOf(d.status) >= 0) main.append(B.button('Book again', function () { return again(t); }, 'btn'));
    if (d.canReport) { var w = el('div'), o = B.button('Report a problem', async function () { var i = B.field('What went wrong?', 'text', { rows: 4, maxlength: 1000 }); w.replaceChildren(add(el('div', null, 'box'), i, B.button('Send', async function () { booking(t, await call('problem', { b: t, text: i.input.value })); }))); i.input.focus(); }, 'btn ghost'); main.append(add(w, o)); }
  }
  function rate(t, d) {
    var n = 0, w = add(el('div', null, 'box'), el('h2', 'How did ' + d.tradie.business + ' go?')), r = el('div', null, 'rate'), all = [], f = B.field('Anything to add? (optional)', 'words', { rows: 3, maxlength: 600 }); r.setAttribute('role', 'group'); r.setAttribute('aria-label', 'Stars');
    [1, 2, 3, 4, 5].forEach(function (x) { var b = el('button', '\u2606'); b.type = 'button'; b.setAttribute('aria-label', x + (x > 1 ? ' stars' : ' star')); b.setAttribute('aria-pressed', 'false'); b.onclick = function () { n = x; w.querySelector('.msg').textContent = ''; all.forEach(function (y, i) { y.textContent = i < x ? '\u2605' : '\u2606'; y.setAttribute('aria-pressed', i === x - 1); }); }; all.push(b); r.append(b); });
    return add(w, r, f, B.button('Send rating', async function () { if (!n) throw new Error('Choose 1 to 5 stars.'); booking(t, await call('rate', { b: t, stars: n, words: f.input.value })); }), el('p', 'Other customers see your stars, comment, first name and suburb. You can\'t change it later.', 'fine'));
  }
  async function repeat(t, d) {
    d = d || await call('repeat', { r: t }); show(d.active ? 'Your repeat mowing' : 'Your repeat mowing has stopped', d.active ? 'Mowing ' + d.every + '.' : "We won't charge your card for any more visits.");
    if (d.active) {
      main.append(add(el('div', null, 'box win'), el('h2', 'Next visit'), B.facts({ When: d.next + ', ' + d.slot, Where: d.address, Size: d.size[0].toUpperCase() + d.size.slice(1), Price: money(d.price) + ' at today\'s price' }), el('p', "We'll charge your card on " + d.payDay + '. Skip before then and you pay nothing.'),
        B.sure('Skip this visit', 'Skip ' + d.next + '? Your next visit would be ' + d.after + '.', 'Yes, skip it', async function () { repeat(t, await call('skip1', { r: t, day: d.day })); })));
      main.append(add(el('div', null, 'gap'), B.sure('Stop repeat mowing', 'Stop all future visits? You can book again any time.', 'Yes, stop it', async function () { repeat(t, await call('stop', { r: t })); })));
    } else if (d.why !== 'Stopped by the customer' && d.why) main.append(add(el('div', null, 'box warn'), el('p', d.why + '.')));
    if (d.visits.length) { var w = add(el('div', null, 'box'), el('h2', 'Your visits')), T = { unpaid: 'Not paid yet', booked: 'Paid, finding a tradie', unfilled: 'Needs a new time', taken: 'Tradie booked', done: 'Done', complete: 'Done', refunding: 'Refund on its way', cancelled: 'Cancelled, refunded', refunded: 'Refunded' }; d.visits.forEach(function (v) { var a = el('a', v.when); a.href = '#' + (v.status === 'unpaid' ? 'p=' : 'b=') + v.b; add(w, add(el('div', null, 'visit'), a, el('span', T[v.status] + ', ' + money(v.price)))); }); main.append(w); }
    if (!d.active) { var last = d.visits.find(function (v) { return v.status !== 'unpaid'; }); if (last) main.append(B.button('Book again', function () { return again(last.b); })); }
  }
  async function route() {
    hash = new URLSearchParams(location.hash.slice(1)); var v;
    if ((v = hash.get('k'))) { K = v; try { sessionStorage.setItem('bookKey', v); } catch (e) {} history.replaceState(null, '', location.pathname); }
    try {
      if ((v = hash.get('b'))) return await booking(v); if ((v = hash.get('r'))) return await repeat(v); if ((v = hash.get('a'))) return await again(v); if ((v = hash.get('p'))) { var r = await call('pay', { b: v }); return r.done ? location.hash = 'b=' + r.b : r.practice ? practice(r) : resume(v); }
      if (!info) { info = await call('start'); } if (!info.open) return soon(); postcode();
    } catch (e) { show(e.status === 403 ? 'Coming soon' : "We couldn't open this", e.message); if (e.status === 403) { var a = el('a', 'Post a job free', 'btn'); a.href = 'post-job.html'; main.append(a); } }
  }
  var steps = { job: job, size: size, time: time, pay: pay, wait: wait, tooBig: tooBig, unusual: unusual, postcode: postcode };
  addEventListener('popstate', function (e) { if (location.hash) return; if (!info) return route(); (steps[e.state && e.state.step] || postcode)(); });
  addEventListener('hashchange', function () { if (location.hash) route(); });
  route();
})();
