// Apply theme immediately to prevent flash — runs synchronously in <head>
(function () {
    var t = localStorage.getItem('qr_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', t);
})();

function toggleTheme() {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('qr_theme', next);
    _syncBtns();
}

function _syncBtns() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.querySelectorAll('.theme-toggle').forEach(function (b) {
        b.textContent = dark ? '☀️' : '🌙';
        b.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    });
}

document.addEventListener('DOMContentLoaded', _syncBtns);
