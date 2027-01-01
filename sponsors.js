// Paid home page sponsors. The "Sponsored" section stays hidden while this list is empty.
// To add one, put its picture in the sponsors/ folder and add a line (only the first 4 show):
// { name: 'Business name', message: 'Up to 20 words.', url: 'https://example.com', image: 'sponsors/example.png' },
window.SPONSORS = [
];

(function () {
  var box = document.getElementById('sponsors');
  var list = window.SPONSORS.filter(function (s) { return s.name && /^https:\/\//.test(s.url); }).slice(0, 4);
  if (!box || !list.length) return;
  var row = box.querySelector('.ads');
  list.forEach(function (s) {
    var a = document.createElement('a');
    a.href = s.url; a.target = '_blank'; a.rel = 'sponsored noopener';
    if (s.image) { var i = document.createElement('img'); i.src = s.image; i.alt = ''; a.appendChild(i); }
    [['b', s.name], ['span', s.message], ['u', 'Visit website']].forEach(function (p) {
      if (!p[1]) return;
      var e = document.createElement(p[0]); e.textContent = p[1]; a.appendChild(e);
    });
    row.appendChild(a);
  });
  box.hidden = false;
})();
