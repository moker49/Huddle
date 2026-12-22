import { app, button, dismissOnBackdrop, el, header, input, tool } from './ui.js';

export async function openEmojiPicker(onSelect, signal) {
  const module = await import('@emoji-mart/data');
  if (signal.aborted) return;
  const data = module.default;
  const dialog = el('dialog', 'bottom-sheet emoji-picker');
  dialog.setAttribute('aria-label', 'Choose a reaction');
  const search = input('Search emoji', '', 'search');
  const scroll = el('div', 'emoji-scroll');
  const canvas = el('div', 'emoji-canvas');
  const error = el('p', 'danger');
  error.setAttribute('role', 'alert');
  scroll.append(canvas);
  dialog.append(el('div', 'sheet-handle'), header('Choose a reaction', null, tool('Close', 'close', () => dialog.close())), search, error, scroll);
  let rows = [];
  const aliasesById = {};
  for (const [alias, id] of Object.entries(data.aliases)) (aliasesById[id] ||= []).push(alias);
  const labels = { people: 'Smileys & people', nature: 'Animals & nature', foods: 'Food & drink', activity: 'Activities', places: 'Travel & places', objects: 'Objects', symbols: 'Symbols', flags: 'Flags' };
  function rebuild() {
    const query = search.value.trim().toLocaleLowerCase();
    const columns = Math.max(1, Math.floor(scroll.clientWidth / 48));
    rows = [];
    let top = 0;
    for (const category of data.categories) {
      const entries = category.emojis.flatMap((id) => {
        const entry = data.emojis[id];
        if (!entry) return [];
        const aliases = aliasesById[id] || [];
        const haystack = [entry.id, entry.name, ...(entry.keywords || []), ...aliases].join(' ').toLocaleLowerCase().replaceAll('_', ' ');
        if (query && !haystack.includes(query.replaceAll('_', ' '))) return [];
        return entry.skins.filter((skin) => skin.native).map((skin) => ({ emoji: skin.native, name: entry.name }));
      });
      if (!entries.length) continue;
      rows.push({ top, height: 36, title: labels[category.id] || category.id }); top += 36;
      for (let i = 0; i < entries.length; i += columns) {
        rows.push({ top, height: 48, entries: entries.slice(i, i + columns), columns }); top += 48;
      }
    }
    canvas.style.height = `${top}px`;
    draw();
  }
  function draw() {
    const focusedEmoji = dialog.contains(document.activeElement) ? document.activeElement.dataset?.emoji : undefined;
    canvas.replaceChildren();
    const start = scroll.scrollTop - 96, end = scroll.scrollTop + scroll.clientHeight + 96;
    for (const row of rows) {
      if (row.top + row.height < start || row.top > end) continue;
      const node = el('div', row.title ? 'emoji-category' : 'emoji-row');
      node.style.top = `${row.top}px`;
      node.style.height = `${row.height}px`;
      if (row.title) node.textContent = row.title;
      else {
        node.style.gridTemplateColumns = `repeat(${row.columns}, minmax(0, 1fr))`;
        for (const entry of row.entries) {
          const option = button(entry.emoji, async () => {
            error.textContent = '';
            try { await onSelect(entry.emoji); if (!signal.aborted) dialog.close(); }
            catch (err) { error.textContent = err.message || 'Could not add reaction.'; }
          }, null, 'emoji-option');
          option.setAttribute('aria-label', entry.name);
          option.dataset.emoji = entry.emoji;
          node.append(option);
        }
      }
      canvas.append(node);
    }
    if (focusedEmoji) {
      const option = [...canvas.querySelectorAll('button')].find((item) => item.dataset.emoji === focusedEmoji);
      option?.focus({ preventScroll: true });
    }
  }
  search.oninput = () => { scroll.scrollTop = 0; rebuild(); };
  scroll.onscroll = draw;
  const observer = new ResizeObserver(rebuild);
  dialog.onclose = () => { observer.disconnect(); dialog.remove(); };
  signal.addEventListener('abort', () => { if (dialog.open) dialog.close(); }, { once: true });
  dismissOnBackdrop(dialog);
  app.append(dialog);
  dialog.showModal();
  observer.observe(scroll);
  rebuild();
}
