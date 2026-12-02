const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(__dirname + '/../mirrorflap.html', 'utf8');
const engine = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(code => code.includes('function spawnPipe'));

function controller(storedBest = '4', storageBlocked = false) {
  const nodes = new Map(), events = {};
  let stored = storedBest;
  let modal = false;
  function element() {
    const classes = new Set();
    const listeners = {};
    return {
      textContent: '',
      classList: {add(c) {classes.add(c);}, remove(c) {classes.delete(c);}, contains(c) {return classes.has(c);}},
      addEventListener(k, f) {(listeners[k] ??= []).push(f);},
      emit(k, e = {}) {for (const f of listeners[k] || []) f(e);},
      getBoundingClientRect: () => ({width: 390, height: 520}),
      getContext: () => ({setTransform() {}})
    };
  }
  const document = {
    hidden: false,
    getElementById(id) {if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id);},
    querySelector() {return modal ? {} : null;},
    addEventListener(k, f) {(events[k] ??= []).push(f);}
  };
  const c = {document, window: {devicePixelRatio: 1, addEventListener() {}},
    localStorage: {
      getItem() {if (storageBlocked) throw new Error('Storage blocked'); return stored;},
      setItem(key, value) {if (storageBlocked) throw new Error('Storage blocked'); stored = value;}
    }, requestAnimationFrame() {},
    getComputedStyle: () => ({getPropertyValue: () => '#123456'})};
  const instrumented = engine.replace(/requestAnimationFrame\(frame\);\s*\}\)\(\);\s*$/,
    'requestAnimationFrame(frame); globalThis.api={flap,update,newGame,passedPipe:()=>pipes.push({x:-1,gapAy:0,gapBy:0,passed:false}),snapshot:()=>({started,over,score,best,elapsed,spawnTimer,ballA:{...ballA},ballB:{...ballB},pipes:pipes.map(p=>({...p}))})};})();');
  assert.notEqual(instrumented, engine);
  vm.runInNewContext(instrumented, c);
  return {api: c.api, document, nodes, saved: () => stored, modal(v) {modal = v;},
    emit(k, e) {for (const f of events[k] || []) f(e);}};
}

for (const value of [null, '', 'NaN', 'broken', '-4', '2.5', '12oops', 'Infinity', '9007199254740992']) {
  const damaged = controller(value);
  assert.equal(damaged.api.snapshot().best, 0, `invalid stored score ${value} must reset safely`);
  damaged.api.flap();
  damaged.api.passedPipe();
  damaged.api.update(0);
  assert.equal(damaged.api.snapshot().score, 1);
  assert.equal(damaged.saved(), '1', 'a real passed pipe must repair storage with the earned best');
  damaged.api.newGame();
  assert.equal(damaged.api.snapshot().best, 1, 'earned best must survive a new game');
}
const valid = controller('42');
assert.equal(valid.api.snapshot().best, 42);
valid.api.flap();
valid.api.passedPipe();
valid.api.update(0);
assert.equal(valid.saved(), '42', 'a lower score must preserve the existing best');
const blocked = controller(null, true);
blocked.api.flap();
blocked.api.passedPipe();
blocked.api.update(0);
assert.equal(blocked.api.snapshot().best, 1, 'blocked storage must not stop scoring');

const game = controller();
game.document.hidden = true;
game.emit('visibilitychange');
assert.equal(game.nodes.get('overlayBtn').textContent, 'Start', 'ready game must remain ready');
game.document.hidden = false;
game.api.flap();
game.api.update(0.05);
game.document.hidden = true;
game.emit('visibilitychange');
assert.equal(game.nodes.get('overlayText').textContent, 'Paused', 'switching tabs must pause a live run');
const frozen = JSON.stringify(game.api.snapshot());
game.api.update(5);
game.api.flap();
assert.equal(JSON.stringify(game.api.snapshot()), frozen, 'hidden play must not move either orb, timers, score or pipes');
game.document.hidden = false;
game.emit('visibilitychange');
game.api.update(5);
assert.equal(JSON.stringify(game.api.snapshot()), frozen, 'returning must wait for explicit resume');
assert.equal(game.nodes.get('overlayBtn').textContent, 'Resume');
game.nodes.get('overlayBtn').emit('click', {stopPropagation() {}});
assert.equal(game.api.snapshot().ballA.vy, -290);
assert.equal(game.api.snapshot().ballB.vy, 290);
assert.equal(game.nodes.get('overlay').classList.contains('show'), false);
game.api.update(0.02);
assert.notEqual(JSON.stringify(game.api.snapshot()), frozen, 'resumed run must advance');

game.modal(true);
game.emit('click', {target: {closest: () => ({})}});
assert.equal(game.nodes.get('overlayText').textContent, 'Paused', 'privacy choices must pause play');
const privacyFrozen = JSON.stringify(game.api.snapshot());
game.api.update(5);
game.api.flap();
assert.equal(JSON.stringify(game.api.snapshot()), privacyFrozen);
game.modal(false);
game.api.update(5);
assert.equal(JSON.stringify(game.api.snapshot()), privacyFrozen, 'closing privacy must not auto-resume');
game.api.flap();
game.api.update(0.02);
assert.notEqual(JSON.stringify(game.api.snapshot()), privacyFrozen);

game.api.update(10); // A real boundary collision still ends an active run.
assert.equal(game.api.snapshot().over, true);
game.document.hidden = true;
game.emit('visibilitychange');
assert.equal(game.nodes.get('overlayText').textContent, 'Both Down!', 'finished run must not become resumable');
game.api.newGame();
assert.equal(game.nodes.get('overlayBtn').textContent, 'Start');
assert.equal(game.api.snapshot().score, 0);
console.log('PASS: Mirror Flap repairs invalid best scores, preserves valid scores and blocked-storage play; pauses both orbs/timers on hidden tab or privacy, waits for explicit resume, preserves collision/restart behavior.');
