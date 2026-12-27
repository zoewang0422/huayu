// 投影片播放器。換頁：← →、空白鍵、手指左右滑；全螢幕時點一下也會到下一張。
(() => {
  'use strict';
  const deck = document.getElementById('deck');
  const slides = [...deck.children];
  const [ctl, part, count, prev, next, full] = ['ctl', 'part', 'count', 'prev', 'next', 'full'].map(id => document.getElementById(id));
  const fromHash = () => Math.max(0, slides.findIndex(s => '#' + s.id === location.hash));
  let at = 0;

  slides.forEach((s, i) => { if (s.dataset.part) part.add(new Option(s.dataset.part, i)); });
  ctl.classList.toggle('single', slides.length === 1);
  full.hidden = !document.fullscreenEnabled;

  function show(n) {
    at = Math.min(slides.length - 1, Math.max(0, n));
    slides.forEach((s, i) => s.classList.toggle('on', i === at));
    count.textContent = `${at + 1}／${slides.length}`;
    prev.disabled = at === 0;
    next.disabled = at === slides.length - 1;
    part.selectedIndex = [...part.options].filter(o => +o.value <= at).length - 1;
    history.replaceState(null, '', '#' + slides[at].id);
  }
  const fit = () => deck.style.setProperty('--fit', Math.min(deck.clientWidth / 1920, deck.clientHeight / 1080));
  const toggleFull = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();

  prev.onclick = () => show(at - 1);
  next.onclick = () => show(at + 1);
  full.onclick = toggleFull;
  part.onchange = () => { show(+part.value); part.blur(); };
  deck.onclick = () => { if (document.fullscreenElement) show(at + 1); };

  const keys = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 };
  addEventListener('keydown', e => {
    if (e.target === part || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === ' ' && e.target.closest('button,a')) return;
    if (e.key in keys) show(at + keys[e.key]);
    else if (e.key === 'Home') show(0);
    else if (e.key === 'End') show(slides.length - 1);
    else if (e.key === 'f' && document.fullscreenEnabled) toggleFull();
    else return;
    e.preventDefault();
  });

  let x0 = null;
  deck.addEventListener('touchstart', e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  deck.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1));
  });

  addEventListener('resize', fit);
  addEventListener('hashchange', () => show(fromHash()));
  fit();
  show(fromHash());
})();
