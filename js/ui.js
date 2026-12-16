// HUD and menu screens.
import * as R from './rules.js';

const $ = id => document.getElementById(id);
const SCREENS = ['title', 'pause', 'summary', 'garage', 'missions', 'versus', 'vsresult', 'savedata', 'settings'];
// Upgrades whose levels read better in words than in numbers.
const WORDS = {
  lights: ['headlights only', 'roof light bar', 'long-range spots'],
  seal: ['a wave is fatal', 'lose 75% hull', 'lose 45% hull'],
  turret: ['not fitted', 'fitted'],
};

const BAR_NAMES = { hull: 'Armor', ram: 'Bull bar', tyres: 'Handling', jumps: 'Jump', ammo: 'Ammo', lights: 'Lights', seal: 'Cab seal', turret: 'Turret' };
const CARD_NAMES = { hull: 'Armor', ram: 'Bull bar', tyres: 'Tyres', jumps: 'Jump jets', ammo: 'Shells', lights: 'Light bar', seal: 'Sealed cab', turret: 'Turret' };
// Simple line icons, drawn in the card's own colour.
const ICONS = {
  hull: '<path d="M16 3 L27 7 V15 C27 22 22 27 16 29 C10 27 5 22 5 15 V7 Z"/><path d="M16 8 V24"/>',
  ram: '<path d="M3 12 H29"/><path d="M3 12 V20 M29 12 V20 M11 12 V22 M21 12 V22"/><path d="M3 20 H29"/>',
  tyres: '<circle cx="16" cy="16" r="12"/><circle cx="16" cy="16" r="4"/><path d="M16 4 V12 M16 20 V28 M4 16 H12 M20 16 H28"/>',
  jumps: '<path d="M7 15 L16 6 L25 15"/><path d="M7 24 L16 15 L25 24"/>',
  ammo: '<circle cx="16" cy="16" r="9"/><circle cx="16" cy="16" r="2"/><path d="M16 3 V9 M16 23 V29 M3 16 H9 M23 16 H29"/>',
  lights: '<circle cx="16" cy="17" r="6"/><path d="M16 3 V7 M5 7 L8 10 M27 7 L24 10 M3 17 H7 M25 17 H29"/>',
  seal: '<path d="M5 25 V17 C5 10 10 6 16 6 C22 6 27 10 27 17 V25 Z"/><path d="M5 25 H27 M16 6 V25"/>',
  turret: '<rect x="6" y="19" width="20" height="8" rx="1"/><path d="M12 19 V13 H20 V19 M20 15 H29"/>',
};

const TIP_DEFAULT = 'Hover an upgrade to see what it does. Click to buy it.';

export function createUI(actions) {
  let toastTimer = 0;
  let focusTimer = 0;
  let stageTimer = 0;
  const cache = {};
  const SEGMENTS = 20;
  $('hp-bar').innerHTML = '<i></i>'.repeat(SEGMENTS);
  const segments = [...$('hp-bar').children];

  // Only touch the DOM when a value changes.
  function set(id, value, prop = 'textContent') {
    const key = id + prop;
    if (cache[key] === value) return;
    cache[key] = value;
    $(id)[prop] = value;
  }

  document.addEventListener('click', e => {
    const button = e.target.closest('button[data-action]');
    if (!button || button.disabled) return;
    actions[button.dataset.action]?.(button.dataset.arg);
    // A button left focused would answer the next Space press as well as the jump itself.
    button.blur();
  });

  function missionList(save, run) {
    return save.missions.map(m => {
      const done = m.done ? ' class="done"' : '';
      const progress = m.done ? 'Done' : run ? `${R.missionProgress(m, run)}/${m.target}` : '';
      return `<li${done}><span>${R.missionText(m)}</span><b>${progress}</b></li>`;
    }).join('');
  }

  // The line above the upgrade cards describes whichever one is pointed at (or focused with the keyboard).
  let tipFor = null;
  const aim = e => {
    const card = e.target.closest?.('.g-card');
    if (!card) return;
    tipFor = card.dataset.arg;
    $('garage-tip').textContent = card.dataset.tip;
  };
  $('screen-garage').addEventListener('mouseover', aim);
  $('screen-garage').addEventListener('focusin', aim);

  function show(name) {
    if (name !== 'garage') tipFor = null;
    if (name) $('stage-card').classList.remove('show');
    for (const s of SCREENS) $('screen-' + s).hidden = s !== name;
    $('hud').hidden = !(name === null || name === 'pause');
    document.activeElement?.blur();
    clearTimeout(focusTimer);
    const primary = name && $('screen-' + name).querySelector('button.primary');
    // Wait on the summary, so a Space press meant as a jump does not restart at once.
    if (primary) focusTimer = setTimeout(() => primary.focus({ preventScroll: true }), name === 'summary' || name === 'vsresult' ? 900 : 0);
  }

  return {
    show,
    hud(run, save, biomeName) {
      set('hud-dist', Math.floor(run.dist).toString().padStart(5, '0'));
      set('hud-coins', String(run.coins));
      const share = run.hp / run.maxHp;
      const lit = run.hp <= 0 ? 0 : Math.max(1, Math.ceil(share * SEGMENTS));
      if (cache.lit !== lit) {
        cache.lit = lit;
        segments.forEach((s, i) => s.classList.toggle('on', i < lit));
      }
      set('hp-bar', share <= 0.3 ? 'segs low' : 'segs', 'className');
      set('hp-bar', `Hull ${Math.ceil(run.hp)} of ${run.maxHp}`, 'title');
      set('hud-rank', `RANK ${save.rank + 1} DIRECTIVES`);
      set('hud-jumps', String(run.jumps));
      set('hud-ammo', String(run.ammo));
      set('hud-biome', biomeName);
      set('hud-missions', missionList(save, run), 'innerHTML');
    },
    // A word that bursts out on the road and drifts up, for kills and big moments.
    pop(text, x, y, cls = '') {
      const box = $('pops');
      if (box.childElementCount > 7) return;
      const el = document.createElement('span');
      el.className = `pop ${cls}`;
      el.textContent = text;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.setProperty('--rot', `${Math.random() * 16 - 8}deg`);
      box.appendChild(el);
      el.addEventListener('animationend', () => el.remove());
      setTimeout(() => el.remove(), 1600);
    },
    // How close the driver is to throwing the zombie on the roof off, or null when none is there.
    latch(progress) {
      const on = progress !== null;
      if (cache.latchOn !== on) {
        cache.latchOn = on;
        $('latch-hud').hidden = !on;
      }
      if (on) set('latch-fill', `width:${Math.round(progress * 100)}%`, 'style');
    },
    // Versus mode: two hull bars and a shared odometer in place of the usual panel.
    // solo: one person at the keyboard (online or against the computer), who gets the usual jump and fire buttons.
    versusMode(on, solo = false) {
      document.body.classList.toggle('versus', on);
      document.body.classList.toggle('versus-solo', on && solo);
      $('vs-hud').hidden = !on;
      if (!on) $('vs-count').textContent = '';
    },
    // The online part of the Versus screen: a code to share, or a search in progress, shown in place of the menu.
    onlineView({ status = '', code = null, waiting = false, searching = false } = {}) {
      const busy = waiting || searching;
      $('vs-main').hidden = busy;
      $('vs-back').hidden = busy;
      $('ol-wait').hidden = !busy;
      $('ol-copy').hidden = !code;
      $('ol-big').hidden = !code;
      $('ol-big').textContent = code ?? '';
      $('ol-status').textContent = status;
      show('versus');
    },
    onlineCode() {
      return $('ol-code').value;
    },
    versusNote(text) {
      const el = $('vs-note');
      el.hidden = !text;
      if (text && el.textContent !== text) el.textContent = text;
    },
    versusMenu(level) {
      for (const b of $('vs-levels').children) b.classList.toggle('primary', b.dataset.arg === level);
      this.onlineView({});
    },
    versusHud(players, dist, place) {
      set('vs-dist', Math.floor(dist).toString().padStart(5, '0'));
      set('vs-place', place);
      players.forEach((p, i) => {
        const share = Math.max(0, p.run.hp / p.run.maxHp);
        set('vs-hp-' + i, `width:${Math.round(share * 100)}%`, 'style');
        const mine = i === 0 && document.body.classList.contains('versus-solo');
        // Your own jumps and shells sit on the round buttons; the text line only says when you are wrecked.
        set('vs-info-' + i, p.run.over ? `WRECKED · ${Math.floor(p.run.dist)} m` : mine ? '' : `Jumps ${p.run.jumps} · Shells ${p.run.ammo}`);
        if (mine) {
          set('hud-jumps', String(p.run.jumps));
          set('hud-ammo', String(p.run.ammo));
        }
        if (p.latch !== undefined) {
          const on = p.latch !== null;
          if (cache['vsl' + i] !== on) {
            cache['vsl' + i] = on;
            $('vs-latch-' + i).hidden = !on;
          }
        }
      });
    },
    versusNames(a, b) {
      $('vs-name-1').textContent = b;
      $('vs-hp-1').parentElement.classList.add('p2');
      $('vs-hud').querySelector('.vs-p1 .vs-name').textContent = a;
    },
    versusCount(text) {
      const el = $('vs-count');
      if (el.textContent === text) return;
      el.textContent = text;
      el.classList.remove('beat');
      void el.offsetWidth;
      if (text) el.classList.add('beat');
    },
    versusResult({ title, line, names, dists }) {
      $('vsr-title').textContent = title;
      $('vsr-line').textContent = line;
      $('vsr-n0').textContent = names[0];
      $('vsr-n1').textContent = names[1];
      $('vsr-d0').textContent = `${Math.floor(dists[0])} m`;
      $('vsr-d1').textContent = `${Math.floor(dists[1])} m`;
      show('vsresult');
    },
    toast(text) {
      const el = $('toast');
      el.textContent = text;
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
    },
    stage(s) {
      const el = $('stage-card');
      $('stage-name').textContent = s.name;
      $('stage-line').textContent = s.line;
      el.classList.remove('show');
      void el.offsetWidth; // restart the animation
      el.classList.add('show');
      clearTimeout(stageTimer);
      stageTimer = setTimeout(() => el.classList.remove('show'), 2800);
    },
    title(save) {
      set('title-best', String(save.best));
      set('title-coins', String(save.coins));
      set('title-rank', String(save.rank + 1));
      show('title');
    },
    settings(save) {
      set('mute-button', save.muted ? 'Sound: off (M)' : 'Sound: on (M)');
      set('quality-button', save.lowGraphics ? 'Graphics: low' : 'Graphics: high');
      show('settings');
    },
    saveData({ text, info, status = '' }) {
      if (text !== undefined) $('save-text').value = text;
      $('save-info').textContent = info ?? '';
      $('save-status').textContent = status;
      show('savedata');
    },
    saveText() {
      return $('save-text').value;
    },
    missions(save) {
      $('missions-list').innerHTML = missionList(save, null);
      set('missions-rank', String(save.rank + 1));
      show('missions');
    },
    summary(save, run, result) {
      $('sum-score').textContent = result.score;
      $('sum-best').textContent = result.best;
      $('sum-dist').textContent = `${Math.floor(run.dist)} m`;
      $('sum-husks').textContent = run.kills;
      $('sum-coins').textContent = run.coins;
      $('sum-bank').textContent = save.coins;
      $('sum-cause').hidden = !run.cause;
      $('sum-cause').textContent = run.cause ?? '';
      $('sum-new').hidden = !result.newBest;
      $('sum-rank').hidden = !result.rankReward;
      $('sum-rank').textContent = `Rank ${result.rank + 1} reached!  +${result.rankReward} coins`;
      $('sum-missions').innerHTML = missionList(save, null);
      show('summary');
    },
    garage(save) {
      set('garage-coins', String(save.coins));
      const ids = Object.keys(R.UPGRADES);
      // Car info: green is what the truck has now, the red track behind it is the most it could have.
      $('garage-bars').innerHTML = ids.map(id => {
        const up = R.UPGRADES[id];
        const share = Math.round(((save.levels[id] + 1) / (up.costs.length + 1)) * 100);
        return `<div class="g-bar"><span>${BAR_NAMES[id]}</span><div class="track"><i style="width:${share}%"></i></div></div>`;
      }).join('');
      $('garage-items').innerHTML = ids.map(id => {
        const up = R.UPGRADES[id];
        const level = save.levels[id];
        const cost = R.upgradeCost(save, id);
        const words = WORDS[id];
        const value = i => (words ? words[i] : `${up.values[i]}${up.unit.startsWith('%') ? '' : ' '}${up.unit}`);
        const tip = `${up.name}. ${up.blurb}: ${value(level)}${cost === null ? ' (fully upgraded)' : ` → ${value(level + 1)}`}`;
        const state = cost === null ? 'maxed' : save.coins < cost ? 'poor' : 'ready';
        return `<button class="g-card ${state}" data-action="buy" data-arg="${id}" data-tip="${tip}" ${state === 'ready' ? '' : 'aria-disabled="true"'}>
          <span class="g-lvl lcd">${level}/${up.costs.length}</span>
          <svg viewBox="0 0 32 32" class="g-icon" aria-hidden="true">${ICONS[id]}</svg>
          <span class="g-name">${CARD_NAMES[id]}</span>
          <span class="g-cost lcd">${cost === null ? 'MAX' : `${cost}<i class="coin"></i>`}</span>
        </button>`;
      }).join('');
      const again = tipFor && $('garage-items').querySelector(`[data-arg="${tipFor}"]`);
      $('garage-tip').textContent = again ? again.dataset.tip : TIP_DEFAULT;
      show('garage');
    },
  };
}
