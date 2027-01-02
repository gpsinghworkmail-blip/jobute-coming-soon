// Shared by the booking page and the admin page.
window.Book = (function () {
  'use strict';
  var API = window.BOOK_API || 'https://gbvsqjgubukhaunpwxyf.supabase.co/functions/v1/book-test'; // test copy only
  var B = {};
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
  return B;
})();
