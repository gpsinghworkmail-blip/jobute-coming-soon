// Shared by the booking page and the admin page.
window.Book = (function () {
  'use strict';
  var B = { TEST: !/^(www\.)?jobute\.com\.au$/.test(location.hostname) }; // anywhere but the real address is the test copy, with its own data
  if (window.BOOK_LIVE) B.TEST = false;
  var API = window.BOOK_API || 'https://gbvsqjgubukhaunpwxyf.supabase.co/functions/v1/' + (B.TEST ? 'book-test' : 'book'), bar = document.getElementById('testbar'); if (bar) bar.hidden = !B.TEST;
  B.el = function (tag, text, cls) { var e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  B.add = function (p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.append(arguments[i]); return p; };
  B.money = function (c) { return '$' + (c / 100).toLocaleString('en-AU', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
  B.call = async function (action, body) {
    var r; try { r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action }, body)) }); } catch (e) { throw new Error("Couldn't connect. Check your internet and try again."); }
    var d = await r.json().catch(function () { return {}; }); if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Please try again.'), { status: r.status }); return d;
  };
  B.button = function (text, fn, cls) {
    var w = B.el('div'), b = B.el('button', text, cls || 'btn'), m = B.el('p', '', 'msg'); m.setAttribute('role', 'alert'); b.type = 'button';
    b.onclick = async function () { if (b.disabled) return; b.disabled = true; m.textContent = ''; try { await fn(); } catch (e) { m.textContent = e.message; } b.disabled = false; };
    w.btn = b; return B.add(w, b, m);
  };
  // Ask once more before anything that can't be taken back.
  B.sure = function (text, question, yes, fn, cls) { var w = B.el('div'), first = B.button(text, async function () { w.replaceChildren(B.el('p', question), B.button(yes, fn, 'btn red'), B.button('No, go back', async function () { w.replaceChildren(first); }, 'back')); }, cls || 'btn ghost'); return B.add(w, first); };
  B.field = function (label, name, attrs, hint) { var w = B.el('div', null, 'field'), l = B.el('label', label), i = B.el(attrs && attrs.rows ? 'textarea' : 'input'); i.id = i.name = name; l.htmlFor = name; Object.keys(attrs || {}).forEach(function (k) { i.setAttribute(k, attrs[k]); }); w.input = i; return B.add(w, l, i, hint && B.el('p', hint, 'fine')); };
  B.facts = function (o) { var l = B.el('dl', null, 'facts'); Object.keys(o).forEach(function (k) { if (o[k]) B.add(l, B.el('dt', k), B.el('dd', o[k])); }); return l; };
  // Redrawing the photo makes it small and removes the location saved inside it.
  B.shrink = function (file) { return new Promise(function (ok, no) { var g = new Image(), u = URL.createObjectURL(file); g.onload = function () { var s = Math.min(1, 1400 / Math.max(g.width, g.height)), c = B.el('canvas'); c.width = Math.round(g.width * s); c.height = Math.round(g.height * s); c.getContext('2d').drawImage(g, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', .72)); }; g.onerror = function () { no(new Error("That photo didn't work. Try another.")); }; g.src = u; }); };
  B.date = function (v) { return new Date(v + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
  B.KINDS = { abn: 'ABN', id: 'ID', insurance: 'Insurance', licence: 'Licence' };
  // Only ever built from checks that are current today.
  B.badges = function (list) { var w = B.el('p', null, 'badges'); list.forEach(function (c) { w.append(B.el('span', B.KINDS[c.kind] + ' checked ' + B.date(c.on), 'badge')); }); return w; };
  B.day = function (d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); };
  // Ratings come only from customers with a finished, paid job.
  B.stars = function (n) { var s = B.el('span', '\u2605\u2605\u2605\u2605\u2605'.slice(0, n) + '\u2606\u2606\u2606\u2606\u2606'.slice(0, 5 - n), 'stars'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', n + ' out of 5 stars'); return s; };
  B.rating = function (r) { return r && r.n ? B.add(B.el('p', null, 'rating'), B.stars(Math.round(r.avg)), ' ' + r.avg + ' out of 5, from ' + r.n + (r.n > 1 ? ' finished jobs' : ' finished job')) : B.el('p', 'No ratings yet', 'fine'); };
  B.pics = function (list, alt) { if (!list || !list.length) return null; var t = B.el('div', null, 'thumbs'); list.filter(Boolean).forEach(function (u) { var a = B.el('a'), i = B.el('img'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; i.src = u; i.alt = alt || 'Job photo'; t.append(B.add(a, i)); }); return t; };
  // Add 1 to 4 photos. `list` holds {src, id}; `send` gives back {id}.
  B.photos = function (list, send) {
    var w = B.el('div'), t = B.el('div', null, 'thumbs'), m = B.el('p', '', 'msg'), l = B.el('label', null, 'file'), i = B.el('input'); i.type = 'file'; i.accept = 'image/*'; i.multiple = true; m.setAttribute('role', 'alert');
    function gone(p) { var n = list.indexOf(p); if (n >= 0) list.splice(n, 1); }
    function draw() { t.replaceChildren(); list.forEach(function (p) { var f = B.el('figure'), g = B.el('img'), x = B.el('button', '\u00d7'); g.src = p.src; g.alt = p.id ? 'Your photo' : 'Sending photo'; g.style.opacity = p.id ? 1 : .4; x.type = 'button'; x.setAttribute('aria-label', 'Remove photo'); x.onclick = function () { gone(p); draw(); }; t.append(B.add(f, g, x)); }); l.hidden = list.length >= 4; }
    i.onchange = async function () {
      document.querySelectorAll('main .msg').forEach(function (x) { x.textContent = ''; }); var files = [].slice.call(i.files, 0, 4 - list.length); i.value = '';
      await Promise.all(files.map(async function (file) { var p; try { p = { src: await B.shrink(file) }; list.push(p); draw(); p.id = (await send(p.src.split(',')[1])).id; } catch (e) { gone(p); m.textContent = e.message; } draw(); }));
    };
    w.ids = function () { if (list.some(function (p) { return !p.id; })) throw new Error('Wait for your photos to finish.'); return list.map(function (p) { return p.id; }); };
    draw(); return B.add(w, t, B.add(l, i, B.el('span', 'Add photos')), m);
  };
  return B;
})();
