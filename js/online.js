// Online play: a room code, or a quick match, joins two browsers directly (WebRTC through the free PeerJS broker).
// The broker only introduces the two players; everything in a race goes straight between them.
// Only the lobby uses the internet: the game itself never needs a server of ours.

const PEER_SRC = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'finalmile-';
const LOBBY = PREFIX + 'lobby';
// No 0/O, 1/I/L: a code read out loud or typed from a screenshot must not be ambiguous.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const HEARTBEAT = 1000;
const SILENCE = 6000;
const CONNECT_TIMEOUT = 12000;

export const cleanCode = text => [...String(text).toUpperCase()].filter(c => ALPHABET.includes(c)).join('').slice(0, CODE_LENGTH);
const newCode = () => Array.from({ length: CODE_LENGTH }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

let loading = null;
function loadPeer() {
  if (window.Peer) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEER_SRC;
    script.onload = resolve;
    script.onerror = () => { loading = null; script.remove(); reject(new Error('The connection service could not be reached. Check your internet and try again.')); };
    document.head.append(script);
  });
  return loading;
}

// events: status(text, extra), connected(role), message(object), closed(reason)
export function createOnline(events) {
  let peer = null, conn = null, role = null, code = null;
  let lastHeard = 0, beat = 0, attempt = 0, oneWay = 0.05, samples = [];

  function reset() {
    attempt += 1;
    clearInterval(beat);
    beat = 0;
    try { conn?.close(); } catch { /* already gone */ }
    try { peer?.destroy(); } catch { /* already gone */ }
    peer = conn = role = code = null;
    samples = [];
    oneWay = 0.05;
  }

  function make(id) {
    return new Promise((resolve, reject) => {
      const p = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 });
      p.on('open', () => resolve(p));
      p.on('error', e => { try { p.destroy(); } catch { /* already gone */ } reject(e); });
    });
  }

  function wire(c, as, mine) {
    if (mine !== attempt) { c.close(); return; }
    conn = c;
    role = as;
    const opened = () => {
      lastHeard = performance.now();
      clearInterval(beat);
      // A few quick pings first, so the one-way delay is known before the race starts.
      for (const ms of [0, 150, 300, 450]) setTimeout(() => { if (mine === attempt && conn?.open) conn.send({ t: 'ping', ts: performance.now() }); }, ms);
      beat = setInterval(() => {
        if (conn?.open) conn.send({ t: 'ping', ts: performance.now() });
        if (performance.now() - lastHeard > SILENCE) {
          const why = 'silent';
          reset();
          events.closed(why);
        }
      }, HEARTBEAT);
      events.connected(as);
    };
    if (c.open) opened();
    else c.on('open', opened);
    c.on('data', data => {
      lastHeard = performance.now();
      if (!data || typeof data !== 'object') return;
      if (data.t === 'ping') {
        if (Number.isFinite(data.ts)) c.send({ t: 'pong', ts: data.ts });
      } else if (data.t === 'pong') {
        // Half the round trip, using the best of the last few so one slow packet does not skew it.
        const rtt = performance.now() - data.ts;
        if (Number.isFinite(rtt) && rtt >= 0 && rtt < 5000) {
          samples = [...samples.slice(-5), rtt];
          oneWay = Math.min(...samples) / 2000;
        }
      } else events.message(data);
    });
    c.on('close', () => {
      if (conn !== c) return;
      reset();
      events.closed('left');
    });
    c.on('error', () => {
      if (conn !== c) return;
      reset();
      events.closed('error');
    });
  }

  // Waits on a peer id for exactly one player; later callers are told the room is full.
  function listen(p, mine, onPaired) {
    p.on('connection', c => {
      if (conn || mine !== attempt) {
        c.on('open', () => { c.send({ t: 'busy' }); setTimeout(() => c.close(), 300); });
        return;
      }
      wire(c, 'host', mine);
      // Hand the name back only once the link is up: the broker is still needed while the two sides negotiate.
      if (onPaired) c.on('open', onPaired);
    });
  }

  function reach(id, mine, onFail) {
    make(null).then(p => {
      if (mine !== attempt) { p.destroy(); return; }
      peer = p;
      const c = p.connect(id, { reliable: true });
      const giveUp = setTimeout(() => { if (!c.open && mine === attempt) onFail('timeout'); }, CONNECT_TIMEOUT);
      c.on('open', () => clearTimeout(giveUp));
      p.on('error', e => { clearTimeout(giveUp); if (mine === attempt) onFail(e.type); });
      wire(c, 'guest', mine);
    }).catch(() => { if (mine === attempt) onFail('network'); });
  }

  const failure = type => (type === 'peer-unavailable' ? 'No room with that code. Check it and try again.'
    : type === 'timeout' ? 'Could not connect. A strict network or firewall may be blocking direct connections.'
      : 'Could not reach the connection service. Check your internet and try again.');

  return {
    get code() { return code; },
    get connected() { return !!conn?.open; },
    get role() { return role; },
    // Seconds a message takes to cross, one way.
    get latency() { return oneWay; },

    // Opens a room and gives out its code.
    async host() {
      reset();
      const mine = attempt;
      try {
        events.status('Connecting…', { searching: true });
        await loadPeer();
        for (let tries = 0; tries < 6; tries++) {
          const wanted = newCode();
          try {
            const p = await make(PREFIX + wanted);
            if (mine !== attempt) { p.destroy(); return; }
            peer = p;
            code = wanted;
            listen(p, mine);
            events.status('Room open. Share the code and wait for your friend.', { code, waiting: true });
            return;
          } catch (e) {
            if (e.type !== 'unavailable-id') throw e;
          }
        }
        throw new Error('no free code');
      } catch (e) {
        if (mine === attempt) events.status(e.message?.startsWith('The connection') ? e.message : failure('network'), { failed: true });
      }
    },

    // Joins a friend's room by its code.
    async join(text) {
      reset();
      const mine = attempt;
      const want = cleanCode(text);
      if (want.length < CODE_LENGTH) { events.status('Type the 5-letter code first.', { failed: true }); return; }
      try {
        events.status('Connecting…', { searching: true });
        await loadPeer();
      } catch (e) {
        events.status(e.message, { failed: true });
        return;
      }
      if (mine !== attempt) return;
      reach(PREFIX + want, mine, type => {
        if (mine !== attempt) return;
        reset();
        events.status(failure(type), { failed: true });
      });
    },

    // Whoever searches first waits in the lobby; the next one to search is sent to them.
    async quick() {
      reset();
      const mine = attempt;
      try {
        events.status('Looking for a player…', { searching: true });
        await loadPeer();
      } catch (e) {
        events.status(e.message, { failed: true });
        return;
      }
      for (let tries = 0; tries < 3 && mine === attempt; tries++) {
        try {
          const p = await make(LOBBY);
          if (mine !== attempt) { p.destroy(); return; }
          peer = p;
          // Once someone arrives the lobby name is handed back at once, for the next pair.
          listen(p, mine, () => { try { p.disconnect(); } catch { /* fine */ } });
          events.status('Waiting for another player to search…', { searching: true });
          return;
        } catch (e) {
          if (e.type !== 'unavailable-id') { events.status(failure('network'), { failed: true }); return; }
        }
        // Someone is already waiting: go and join them.
        const result = await new Promise(resolve => {
          reach(LOBBY, mine, type => resolve(type));
          const check = setInterval(() => { if (conn?.open || mine !== attempt) { clearInterval(check); resolve('ok'); } }, 200);
        });
        if (result === 'ok' || mine !== attempt) return;
        if (result !== 'peer-unavailable') { reset(); events.status(failure(result), { failed: true }); return; }
        // They left just as we looked: try again, perhaps becoming the one who waits.
        reset();
        return this.quick();
      }
    },

    send(message) {
      if (conn?.open) conn.send(message);
    },

    leave() {
      reset();
    },
  };
}
