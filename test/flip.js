// Flips only when the device says it has a mouse (as many sites do).
document.addEventListener('DOMContentLoaded', function () {
  var hasMouse = window.matchMedia('(hover: hover)').matches;
  document.getElementById('mode').textContent = 'matchMedia(hover: hover): ' + hasMouse;
  if (!hasMouse) return;
  var c = document.getElementById('js-card');
  c.addEventListener('mouseenter', function () { c.classList.add('js-flipped'); });
  c.addEventListener('mouseleave', function () { c.classList.remove('js-flipped'); });
});
