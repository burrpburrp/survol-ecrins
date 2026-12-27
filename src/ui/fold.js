// Cadres réductibles : le bouton ▴ replie le cadre, ▾ le rouvre. L'état est gardé d'une visite à l'autre.
const ARROW = { open: '▴', folded: '▾' };

export function makeFoldable(box, { key, name }, storage = globalThis.localStorage) {
  const button = box.querySelector('.fold');
  const read = () => { try { return storage?.getItem(key) === '1'; } catch { return false; } };
  const set = (folded) => {
    box.classList.toggle('folded', folded);
    button.setAttribute('aria-expanded', String(!folded));
    button.textContent = folded ? ARROW.folded : ARROW.open;
    button.title = folded ? 'Agrandir' : 'Réduire';
    button.setAttribute('aria-label', `${folded ? 'Agrandir' : 'Réduire'} ${name}`);
    try { storage?.setItem(key, folded ? '1' : '0'); } catch { /* navigation privée : tant pis */ }
  };
  set(read());
  button.addEventListener('click', () => {
    set(!box.classList.contains('folded'));
    button.blur(); // la barre d'espace reste à la pause
  });
  return { isFolded: () => box.classList.contains('folded'), set };
}
