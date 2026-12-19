const filters = document.getElementById('search');
document.querySelectorAll('.tools > .picker select').forEach((select) => {
  select.addEventListener('change', () => filters.requestSubmit());
});

const views = document.querySelector('.views');
const clips = document.querySelector('.grid-clips');

function setLayout(layout) {
  clips.classList.toggle('is-list', layout === 'list');
  views.querySelectorAll('button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.layout === layout));
  });
}

if (clips) {
  views.hidden = false;
  try {
    if (localStorage.getItem('clipvault:layout') === 'list') setLayout('list');
  } catch {}
  views.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    setLayout(button.dataset.layout);
    try {
      localStorage.setItem('clipvault:layout', button.dataset.layout);
    } catch {}
  });
}
