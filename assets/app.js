(function () {
  // Mobile nav toggle
  var btn = document.querySelector('.navtoggle');
  if (btn) {
    btn.addEventListener('click', function () {
      document.body.classList.toggle('mobile-open');
    });
  }
  // Close mobile nav on link click
  document.querySelectorAll('.sidebar a').forEach(function (a) {
    a.addEventListener('click', function () {
      document.body.classList.remove('mobile-open');
    });
  });
  // Scrollspy for sidebar sub-links (only on pages with subnav)
  var subLinks = Array.prototype.slice.call(document.querySelectorAll('.sidebar a.sub-link'));
  if (subLinks.length) {
    var map = {};
    subLinks.forEach(function (a) {
      var id = a.getAttribute('href').split('#')[1];
      if (id) map[id] = a;
    });
    var headings = Array.prototype.slice.call(document.querySelectorAll('main [id]')).filter(function (el) {
      return map[el.id];
    });
    function update() {
      var y = window.scrollY + 120;
      var current = null;
      headings.forEach(function (h) {
        if (h.offsetTop <= y) current = h.id;
      });
      subLinks.forEach(function (a) {
        a.classList.remove('active');
      });
      if (current) map[current].classList.add('active');
    }
    window.addEventListener('scroll', update, { passive: true });
    update();
  }
  // Print buttons
  document.querySelectorAll('.print-btn').forEach(function (b) {
    b.addEventListener('click', function () { window.print(); });
  });
  // Simple table row filter for inputs with data-filter-table
  document.querySelectorAll('input[data-filter-table]').forEach(function (input) {
    var sel = input.getAttribute('data-filter-table');
    var table = document.querySelector(sel);
    if (!table) return;
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      table.querySelectorAll('tbody tr').forEach(function (tr) {
        tr.style.display = (!q || tr.textContent.toLowerCase().indexOf(q) !== -1) ? '' : 'none';
      });
    });
  });
})();
