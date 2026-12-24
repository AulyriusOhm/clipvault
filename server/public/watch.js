(() => {
  const layout = document.querySelector('.watch-layout');
  const tablist = layout.querySelector('[role=tablist]');
  const tabs = Array.from(tablist.querySelectorAll('[role=tab]'));
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));

  function select(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }

  tabs.forEach((tab, i) => {
    panels[i].setAttribute('role', 'tabpanel');
    panels[i].setAttribute('aria-labelledby', tab.id);
    panels[i].tabIndex = 0;
    tab.addEventListener('click', () => select(i));
    tab.addEventListener('keydown', (event) => {
      const next = {
        ArrowLeft: (i + tabs.length - 1) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(next);
      tabs[next].focus();
    });
  });
  select(Math.max(0, panels.findIndex((panel) => '#' + panel.id === location.hash)));
  tablist.hidden = false;

  const player = layout.querySelector('.player');
  const video = player.querySelector('video');
  const theater = player.querySelector('[data-theater]');
  if (theater) {
    theater.hidden = false;
    theater.addEventListener('click', () => {
      const wide = layout.classList.toggle('is-theater');
      theater.setAttribute('aria-pressed', String(wide));
      player.scrollIntoView({ block: 'nearest' });
    });
  }

  let timer;
  function showControls() {
    clearTimeout(timer);
    player.classList.remove('is-idle');
    if (!video.paused) timer = setTimeout(() => player.classList.add('is-idle'), 2800);
  }
  video.addEventListener('play', showControls);
  video.addEventListener('pause', showControls);
  player.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse') showControls();
  });
  player.addEventListener('click', (event) => {
    if (event.target === video && player.classList.contains('is-idle')) event.stopPropagation();
    showControls();
  }, true);
  player.addEventListener('focusin', showControls);
})();
