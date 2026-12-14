// JS hover menu: listens only to mouseenter / mouseleave (no bubbling events).
document.addEventListener('DOMContentLoaded', function () {
  var m = document.getElementById('js-menu'), s = document.getElementById('js-sub'), log = document.getElementById('log');
  m.addEventListener('mouseenter', function () { s.className = ''; log.textContent = 'mouseenter'; });
  m.addEventListener('mouseleave', function () { s.className = 'hidden'; log.textContent = 'mouseleave'; });
  m.addEventListener('pointerenter', function () { log.textContent += ' + pointerenter'; });
});
