const search = document.querySelector('#search input');
const file = document.querySelector('.drop input');
if (file) {
  const label = document.querySelector('.drop .section-title');
  const prompt = label.textContent;
  file.addEventListener('change', () => {
    label.textContent = file.files[0]?.name || prompt;
  });
}

document.querySelector('[data-delete]')?.addEventListener('submit', (event) => {
  if (!confirm('Permanently delete this clip and its thumbnail?')) event.preventDefault();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    document.querySelectorAll('details[open]').forEach((menu) => {
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  }
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey ||
      event.target.matches('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  search.select();
});

document.addEventListener('click', (event) => {
  document.querySelectorAll('details[open]:has(.menu)').forEach((menu) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});
