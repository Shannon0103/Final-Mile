// HUD and menu screens.
import * as R from './rules.js';

const $ = id => document.getElementById(id);
const SCREENS = ['title', 'pause', 'summary', 'garage', 'missions', 'versus', 'vsresult'];
// Upgrades whose levels read better in words than in numbers.
const WORDS = {
  lights: ['headlights only', 'roof light bar', 'long-range spots'],
  seal: ['a wave is fatal', 'lose 75% hull', 'lose 45% hull'],
  turret: ['not fitted', 'fitted'],
};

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

  function show(name) {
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
    versusMode(on) {
      document.body.classList.toggle('versus', on);
      $('vs-hud').hidden = !on;
      if (!on) $('vs-count').textContent = '';
    },
    versusMenu(level) {
      for (const b of $('vs-levels').children) b.classList.toggle('primary', b.dataset.arg === level);
      show('versus');
    },
    versusHud(players, dist, place) {
      set('vs-dist', Math.floor(dist).toString().padStart(5, '0'));
      set('vs-place', place);
      players.forEach((p, i) => {
        const share = Math.max(0, p.run.hp / p.run.maxHp);
        set('vs-hp-' + i, `width:${Math.round(share * 100)}%`, 'style');
        set('vs-info-' + i, p.run.over ? `WRECKED · ${Math.floor(p.run.dist)} m` : `Jumps ${p.run.jumps} · Shells ${p.run.ammo}`);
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
      set('mute-button', save.muted ? 'Sound: off (M)' : 'Sound: on (M)');
      set('quality-button', save.lowGraphics ? 'Graphics: low' : 'Graphics: high');
      show('title');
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
      $('garage-coins').textContent = save.coins;
      $('garage-items').innerHTML = Object.entries(R.UPGRADES).map(([id, up]) => {
        const level = save.levels[id];
        const cost = R.upgradeCost(save, id);
        const pips = up.costs.map((_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('');
        const words = WORDS[id];
        const value = i => (words ? words[i] : `${up.values[i]}${up.unit.startsWith('%') ? '' : ' '}${up.unit}`);
        const now = value(level);
        const next = cost === null ? '' : ` → ${value(level + 1)}`;
        const label = cost === null ? 'Max' : `${cost} coins`;
        const disabled = cost === null || save.coins < cost ? 'disabled' : '';
        return `<div class="item">
          <div><h3>${up.name}</h3><p>${up.blurb}: ${now}${next}</p><div class="pips">${pips}</div></div>
          <button data-action="buy" data-arg="${id}" ${disabled}>${label}</button>
        </div>`;
      }).join('');
      show('garage');
    },
  };
}
