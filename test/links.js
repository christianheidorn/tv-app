// 150 more links, to test the long list.
var p = document.getElementById('many');
for (var i = 1; i <= 150; i++) {
  var a = document.createElement('a');
  a.href = 'index.html?n=' + i;
  a.textContent = 'Generated link ' + i + ' ';
  p.appendChild(a);
}
