'use strict';

const $ = id => document.getElementById(id);
const audio = $('audio');

const store = {
  get(k, f) {
    try { return JSON.parse(localStorage.getItem('mr-' + k)) ?? f; }
    catch { return f; }
  },
  set(k, v) {
    try { localStorage.setItem('mr-' + k, JSON.stringify(v)); }
    catch {}
  }
};

const PALETTE = [
  ['#1d4ed8', '#172554'],
  ['#0f766e', '#134e4a'],
  ['#b45309', '#451a03'],
  ['#7e22ce', '#3b0764'],
  ['#be123c', '#4c0519'],
  ['#15803d', '#052e16'],
  ['#0369a1', '#0c4a6e'],
  ['#a16207', '#422006'],
  ['#4338ca', '#1e1b4b'],
  ['#c2410c', '#431407']
];

const ICON_PLAY = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

const resolved = new Map();
const brokenLogos = new Set();
let metaCache = store.get('meta-v1', { ts: 0, items: {} });

let stations = [];
let current = null;
let filter = 'all';
let view = 'home';
let limit = 30;
let favorites = new Set(store.get('favorites', []));
let wanted = false;
let phase = 'idle';
let generation = 0;
let retry = 0;
let retryTimer;
let loadTimer;
let sleepTimer;
let sleepUntil = 0;
let sleepTick;
let installPrompt;
let playerOpen = false;
let homeHeroVisible = true;

const labels = {
  idle: '',
  loading: 'Conectando…',
  playing: 'En vivo',
  paused: '',
  error: 'Señal no disponible',
  offline: 'Sin conexión'
};

const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function safeURL(v) {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password &&
      !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname)
      ? u.href : '';
  } catch {
    return '';
  }
}

function compatible(url) {
  return !/\.m3u8(?:\?|$)/i.test(url) || !!audio.canPlayType('application/vnd.apple.mpegurl');
}

function colorsFor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function logoFor(s) {
  const url = metaCache.items?.[s.id]?.favicon || s.logo || '';
  return url && safeURL(url) && !brokenLogos.has(url) ? url : '';
}

function tagsFor(s) {
  const band = s.freq.includes('AM') && s.freq.includes('FM')
    ? 'AM / FM'
    : s.freq.includes('AM') ? 'AM' : 'FM';
  const extra = (metaCache.items?.[s.id]?.tags || []).slice(0, 2);
  return [band, 'Jujuy', ...extra];
}

function buildArt(s, large) {
  const frag = document.createDocumentFragment();
  const [c1, c2] = colorsFor(s.id);
  const fallback = document.createElement('div');
  fallback.className = 'tile-fallback';
  fallback.style.setProperty('--c1', c1);
  fallback.style.setProperty('--c2', c2);

  const mark = document.createElement('span');
  mark.className = 'tile-mark';
  mark.textContent = s.mark || s.name.slice(0, 4).toUpperCase();

  const band = document.createElement('span');
  band.className = 'tile-band';
  band.textContent = s.freq;

  fallback.append(mark, band);
  frag.append(fallback);

  const url = logoFor(s);
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.loading = large ? 'eager' : 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (img.naturalWidth > 0) {
        img.classList.add('loaded');
        fallback.remove();
      } else {
        img.remove();
      }
    };
    img.onerror = () => {
      brokenLogos.add(url);
      img.remove();
    };
    frag.append(img);
  }
  return frag;
}

function syncMiniPlayer() {
  $('miniPlayer').hidden = !wanted || playerOpen || !current || (view === 'home' && homeHeroVisible);
}

function openPlayer(fromPop) {
  if (!current) return;
  playerOpen = true;
  $('nowPlaying').hidden = false;
  document.body.style.overflow = 'hidden';
  if (!fromPop && !history.state?.player) {
    history.pushState({ view, filter, player: true }, '');
  }
  syncMiniPlayer();
  updateNowPlaying();
}

function closePlayer(fromPop) {
  if (!playerOpen) return;
  playerOpen = false;
  $('nowPlaying').hidden = true;
  document.body.style.overflow = '';
  syncMiniPlayer();
}

function visible() {
  if (view === 'home') {
    const ids = [
      ...favorites,
      'lw8', 'nacional', 'tropico', 'quiaca', 'radio2', 'unju', 'onda'
    ];
    const picked = [...new Set(ids)]
      .map(id => stations.find(s => s.id === id))
      .filter(s => s && s.id !== current?.id);
    for (const s of stations) {
      if (picked.length >= 6) break;
      if (s.id !== current?.id && !picked.includes(s)) picked.push(s);
    }
    return picked.slice(0, 6);
  }
  const q = norm($('search').value);
  const city = $('city').value;
  return stations.filter(s =>
    (filter === 'all' || (filter === 'fav' ? favorites.has(s.id) : s.freq.includes(filter))) &&
    (!city || s.city === city) &&
    norm(`${s.name} ${s.city} ${s.freq}`).includes(q)
  );
}

function go(next, fromPop) {
  const prevView = view;
  closePlayer(true);
  view = next === 'home' ? 'home' : 'catalog';
  filter = next === 'home' ? 'all' : next;
  limit = 30;
  homeHeroVisible = view === 'home';
  $('homeHero').hidden = view !== 'home';
  $('list').classList.toggle('home-grid', view === 'home');
  $('browse').hidden = view !== 'home';
  $('count').hidden = view === 'home';
  $('sectionHeading').textContent = view === 'home' ? 'Otras radios' : filter === 'fav' ? 'Favoritas' : 'Radios de Jujuy';
  $('search').value = '';
  $('city').value = '';
  for (const b of $('filters').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
  }
  for (const b of document.querySelectorAll('.bottom-nav button')) {
    const target = view === 'home' ? 'home' : filter === 'fav' ? 'fav' : 'all';
    if (b.dataset.go === target) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (!fromPop) {
    const nextState = { view, filter, player: false };
    if (prevView === 'home' && view === 'catalog') history.pushState(nextState, '');
    else history.replaceState(nextState, '');
  }
  render();
  syncMiniPlayer();
  window.scrollTo(0, 0);
}

function toggleFav(s) {
  if (!s) return;
  if (favorites.has(s.id)) favorites.delete(s.id);
  else favorites.add(s.id);
  store.set('favorites', [...favorites]);
  updateFavButtons();
  render();
}

function updateFavButtons() {
  if (!current) return;
  const saved = favorites.has(current.id);
  $('heroFav').setAttribute('aria-pressed', String(saved));
  $('heroFav').setAttribute('aria-label', saved ? 'Quitar de favoritas' : 'Agregar a favoritas');
  $('homeFav').textContent = saved ? '♥ Guardada' : '♡ Guardar';
  $('homeFav').setAttribute('aria-pressed', String(saved));
  $('homeFav').setAttribute('aria-label', saved ? 'Quitar de favoritas' : 'Agregar a favoritas');
  $('miniFav').textContent = saved ? '♥' : '♡';
  $('miniFav').setAttribute('aria-pressed', String(saved));
  $('miniFav').setAttribute('aria-label', saved ? 'Quitar de favoritas' : 'Agregar a favoritas');
}

function updateHomeHero() {
  if (!current) return;
  $('homeArt').replaceChildren(buildArt(current, false));
  $('homeName').textContent = current.name;
  $('homeMeta').textContent = `${current.freq} · ${current.city}`;
  $('homeStatus').textContent = labels[phase].toUpperCase();
  $('homeStatus').hidden = !labels[phase];
  $('homeHero').classList.toggle('playing', phase === 'playing');
  $('homePlay').textContent = wanted ? (phase === 'loading' ? '■ Cancelar' : '⏸ Detener radio') : '▶ Escuchar radio';
  $('homePlay').disabled = !current;
}

function updateNowPlaying() {
  if (!current) return;
  $('npArtwork').replaceChildren(buildArt(current, true));
  $('currentName').textContent = current.name;
  $('currentMeta').textContent = `${current.city} · ${current.freq}`;
  $('npTags').replaceChildren();
  for (const t of tagsFor(current)) {
    const span = document.createElement('span');
    span.className = 'np-tag';
    span.textContent = t;
    $('npTags').append(span);
  }
  $('openYtRadio').href = 'https://www.youtube.com/results?search_query=' +
    encodeURIComponent(`${current.name} ${current.city} en vivo`);
  updateFavButtons();
}

function render() {
  const rows = visible();
  $('catalogControls').hidden = view === 'home' || filter === 'fav';
  $('emptyBrowse').hidden = !(view !== 'home' && filter === 'fav' && !favorites.size);
  $('count').textContent = `${rows.length}`;
  $('empty').hidden = !!rows.length;
  $('empty').textContent = filter === 'fav' && !favorites.size
    ? 'Todavía no guardaste favoritas. Tocá el corazón en una radio para verla acá.'
    : 'No encontramos radios con esa búsqueda.';
  $('more').hidden = view === 'home' || rows.length <= limit;

  const list = $('list');
  list.replaceChildren();

  for (const s of rows.slice(0, limit)) {
    const isCurrent = s.id === current?.id;
    const isPlaying = isCurrent && wanted;

    const btn = document.createElement('button');
    btn.className = 'tile' + (isCurrent ? ' active' : '');
    btn.setAttribute('aria-label', `${s.name}, ${s.city}`);
    btn.onclick = () => {
      if (isCurrent && wanted) {
        openPlayer();
      } else {
        select(s);
        openPlayer();
      }
    };

    const art = document.createElement('div');
    art.className = 'tile-art';
    art.append(buildArt(s, false));

    if (isPlaying) {
      const badge = document.createElement('span');
      badge.className = 'tile-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = phase === 'loading' ? '…' : '⏸';
      art.append(badge);
    }

    if (favorites.has(s.id)) {
      const dot = document.createElement('span');
      dot.className = 'tile-fav-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.textContent = '♥';
      art.append(dot);
    }

    const name = document.createElement('span');
    name.className = 'tile-name';
    name.textContent = s.name;

    const city = document.createElement('span');
    city.className = 'tile-city';
    city.textContent = s.city;

    btn.append(art, name, city);
    list.append(btn);
  }
}

function update(next) {
  phase = next;
  $('nowPlaying').classList.toggle('playing', next === 'playing');
  $('status').textContent = labels[next].toUpperCase();
  $('status').hidden = !labels[next];

  $('heroPlay').innerHTML = wanted ? ICON_PAUSE : ICON_PLAY;
  $('heroPlay').setAttribute('aria-label', wanted ? 'Detener radio' : 'Escuchar radio');
  $('heroPlay').disabled = !current;

  $('miniPlay').textContent = wanted ? '⏸' : '▶';
  $('miniPlay').setAttribute('aria-label', wanted ? 'Detener radio' : 'Escuchar radio');
  $('miniPlay').disabled = !current;

  const helpText = ({
    error: 'Probá otra radio o volvé a intentar.',
    offline: 'Revisá el Wi-Fi o los datos del celular.'
  })[next] || '';
  $('playerHelp').textContent = helpText;
  $('playerHelp').hidden = !helpText;

  if (current) {
    $('miniName').textContent = current.name;
    $('miniStatus').textContent = (labels[next] ? labels[next] + ' · ' : '') + current.city;
    $('miniLogo').replaceChildren(buildArt(current, false));
    updateHomeHero();
    updateNowPlaying();
  }

  syncMiniPlayer();
  render();

  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = next === 'playing' ? 'playing' : wanted ? 'none' : 'paused';
  }
}

function clearTimers() {
  clearTimeout(retryTimer);
  clearTimeout(loadTimer);
}

function stop() {
  wanted = false;
  generation++;
  clearTimers();
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  update('paused');
}

function select(s) {
  stop();
  current = s;
  store.set('last', s.id);
  retry = 0;
  wanted = true;
  const token = ++generation;
  update('loading');
  start(token);
}

async function resolve(s) {
  if (resolved.has(s.id)) return resolved.get(s.id);
  if (safeURL(s.url) && compatible(s.url)) return safeURL(s.url);
  for (const host of ['https://de1.api.radio-browser.info', 'https://nl1.api.radio-browser.info']) {
    try {
      const c = new AbortController();
      const timeout = setTimeout(() => c.abort(), 6500);
      let list;
      try {
        const r = await fetch(host + '/json/stations/search?' + new URLSearchParams({
          countrycode: 'AR', name: s.query, state: 'Jujuy', hidebroken: 'true', limit: '50'
        }), { signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (!r.ok) continue;
        list = await r.json();
      } finally {
        clearTimeout(timeout);
      }
      if (!Array.isArray(list)) continue;
      const q = norm(s.query), city = norm(s.city);
      const hits = list.filter(x =>
        x.countrycode === 'AR' &&
        norm(x.state).includes('jujuy') &&
        norm(x.name).includes(q) &&
        safeURL(x.url_resolved || x.url) &&
        compatible(x.url_resolved || x.url) &&
        (norm(x.name).includes(city) ||
          (/\d/.test(s.freq) && norm(x.name).includes(s.freq.match(/\d+(?:\.\d+)?/)[0])) ||
          (!['radio m', 'radio municipal', 'radio jujuy', 'radio vida', 'radio ciudad', 'radio america', 'radio maria', 'bbn radio', 'ego fm', 'fm estacion', 'radio disco jujuy'].includes(q) &&
            stations.filter(y => norm(y.query) === q).length === 1 &&
            (norm(x.name) === q || q.length >= 9)))
      );
      hits.sort((a, b) => Number(b.lastcheckok) - Number(a.lastcheckok));
      if (hits.length) {
        const url = safeURL(hits[0].url_resolved || hits[0].url);
        resolved.set(s.id, url);
        if (hits[0].favicon && safeURL(hits[0].favicon)) {
          metaCache.items[s.id] = {
            favicon: safeURL(hits[0].favicon),
            tags: String(hits[0].tags || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 3)
          };
          store.set('meta-v1', metaCache);
        }
        return url;
      }
    } catch {}
  }
  return '';
}

async function enrichLogos() {
  if (!navigator.onLine) return;
  if (Date.now() - (metaCache.ts || 0) < 24 * 60 * 60 * 1000 && Object.keys(metaCache.items || {}).length > 5) return;
  for (const host of ['https://de1.api.radio-browser.info', 'https://nl1.api.radio-browser.info']) {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 7000);
      let list;
      try {
        const r = await fetch(host + '/json/stations/search?countrycode=AR&state=Jujuy&hidebroken=true&limit=300', {
          signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
        });
        if (!r.ok) continue;
        list = await r.json();
      } finally {
        clearTimeout(t);
      }
      if (!Array.isArray(list)) continue;
      const items = { ...(metaCache.items || {}) };
      for (const s of stations) {
        const q = norm(s.query);
        const city = norm(s.city);
        const num = s.freq.match(/\d+(?:\.\d+)?/)?.[0];
        const hit = list.find(x =>
          x.favicon && safeURL(x.favicon) &&
          norm(x.name).includes(q) &&
          (norm(x.name).includes(city) || (num && norm(x.name).includes(num)))
        ) || list.find(x => x.favicon && safeURL(x.favicon) && norm(x.name) === q);
        if (hit) {
          items[s.id] = {
            favicon: safeURL(hit.favicon),
            tags: String(hit.tags || '').split(',').map(v => v.trim()).filter(Boolean).slice(0, 3)
          };
        }
      }
      metaCache = { ts: Date.now(), items };
      store.set('meta-v1', metaCache);
      render();
      updateHomeHero();
      if (playerOpen) updateNowPlaying();
      return;
    } catch {}
  }
}

async function start(token) {
  if (!wanted || token !== generation) return;
  if (!navigator.onLine) { update('offline'); return; }
  let url = resolved.get(current.id) || (safeURL(current.url) && compatible(current.url) ? safeURL(current.url) : '');
  if (!url) url = await resolve(current);
  if (token !== generation || !wanted) return;
  if (!url) { wanted = false; update('error'); return; }
  audio.src = url;
  loadTimer = setTimeout(() => fail(token), 18000);
  try {
    await audio.play();
    if (token !== generation || !wanted) return;
    clearTimeout(loadTimer);
    update('playing');
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.name,
        artist: `${current.freq} · ${current.city}`,
        artwork: [{ src: logoFor(current) || new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }]
      });
    }
  } catch (e) {
    if (token !== generation || !wanted) return;
    if (e.name === 'NotAllowedError') { stop(); update('idle'); }
    else fail(token);
  }
}

function fail(token) {
  if (!wanted || token !== generation) return;
  clearTimers();
  generation++;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (!navigator.onLine) { update('offline'); return; }
  if (retry++ < 2) {
    update('loading');
    const t = generation;
    retryTimer = setTimeout(() => start(t), 3000 * retry);
  } else {
    wanted = false;
    update('error');
  }
}

function toggle() {
  if (!current) return;
  wanted ? stop() : select(current);
}

function skip(d) {
  if (!stations.length) return;
  const arr = visible().length ? visible() : stations;
  const i = arr.findIndex(s => s.id === current?.id);
  select(arr[(i + d + arr.length) % arr.length]);
}

function setSleepTimer(min) {
  clearTimeout(sleepTimer);
  clearInterval(sleepTick);
  sleepUntil = 0;
  if (!min) {
    $('timerBadge').hidden = true;
    $('npTimer').setAttribute('aria-pressed', 'false');
    return;
  }
  sleepUntil = Date.now() + min * 60000;
  $('npTimer').setAttribute('aria-pressed', 'true');
  const tick = () => {
    const left = Math.max(0, Math.ceil((sleepUntil - Date.now()) / 60000));
    $('timerBadge').textContent = left ? `Se apaga en ${left} min` : '';
    $('timerBadge').hidden = !left;
  };
  tick();
  sleepTick = setInterval(tick, 15000);
  sleepTimer = setTimeout(() => {
    stop();
    setSleepTimer(0);
  }, min * 60000);
}

/* Audio & network events */
audio.addEventListener('playing', () => { if (wanted) { clearTimeout(loadTimer); retry = 0; update('playing'); } });
audio.addEventListener('error', () => { if (audio.getAttribute('src')) fail(generation); });
audio.addEventListener('ended', () => fail(generation));
audio.addEventListener('waiting', () => {
  if (wanted && phase === 'playing') {
    update('loading');
    clearTimeout(loadTimer);
    const t = generation;
    loadTimer = setTimeout(() => fail(t), 20000);
  }
});
window.addEventListener('offline', () => {
  if (wanted) {
    clearTimers(); generation++;
    audio.pause(); audio.removeAttribute('src'); audio.load();
    update('offline');
  }
});
window.addEventListener('online', () => {
  if (wanted) { retry = 0; update('loading'); start(++generation); }
});

/* UI bindings */
$('heroPlay').onclick = $('homePlay').onclick = $('miniPlay').onclick = toggle;
$('npPrev').onclick = () => skip(-1);
$('npNext').onclick = $('next').onclick = () => skip(1);
$('npClose').onclick = () => {
  if (history.state?.player) history.back();
  else closePlayer(true);
};
$('miniOpen').onclick = $('homeOpen').onclick = $('homeExpand').onclick = () => openPlayer(false);
$('heroFav').onclick = $('homeFav').onclick = $('miniFav').onclick = () => toggleFav(current);
$('npVol').onclick = () => { $('volWrap').hidden = !$('volWrap').hidden; };
$('volRange').addEventListener('input', e => { audio.volume = Number(e.target.value); });

window.addEventListener('popstate', e => {
  if ($('shazamDialog').open) $('shazamDialog').close();
  if ($('timerDialog').open) $('timerDialog').close();
  const st = e.state || { view: 'home', filter: 'all', player: false };
  if (!st.player && playerOpen) {
    closePlayer(true);
    return;
  }
  if (st.player && !playerOpen) {
    openPlayer(true);
    return;
  }
  go(st.view === 'home' ? 'home' : (st.filter || 'all'), true);
});

$('npShare').onclick = async () => {
  if (!current) return;
  const text = `Escuchá ${current.name} (${current.freq} · ${current.city}) en RadioNorma`;
  try {
    if (navigator.share) await navigator.share({ title: current.name, text, url: location.href });
    else if (navigator.clipboard) {
      await navigator.clipboard.writeText(`${text} ${location.href}`);
      $('playerHelp').textContent = 'Enlace copiado.';
      $('playerHelp').hidden = false;
      setTimeout(() => { if ($('playerHelp').textContent === 'Enlace copiado.') $('playerHelp').hidden = true; }, 2200);
    }
  } catch {}
};

$('npShazam').onclick = () => $('shazamDialog').showModal();
$('closeShazam').onclick = () => $('shazamDialog').close();
$('npTimer').onclick = () => $('timerDialog').showModal();
$('closeTimer').onclick = () => $('timerDialog').close();
$('timerOptions').addEventListener('click', e => {
  const b = e.target.closest('button[data-min]');
  if (!b) return;
  setSleepTimer(Number(b.dataset.min));
  $('timerDialog').close();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && playerOpen && !$('shazamDialog').open && !$('timerDialog').open) {
    if (history.state?.player) history.back();
    else closePlayer(true);
  }
});

$('search').addEventListener('input', () => { limit = 30; render(); });
$('city').onchange = () => { limit = 30; render(); };
$('browse').onclick = $('emptyBrowse').onclick = () => go('all');
$('more').onclick = () => { limit += 30; render(); };

for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);

$('filters').addEventListener('click', e => {
  if (!e.target.matches('button[data-filter]')) return;
  filter = e.target.dataset.filter;
  limit = 30;
  for (const b of $('filters').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b === e.target));
  }
  render();
});

/* Theme: dark by default */
function theme(v) {
  document.body.classList.toggle('light', v === 'light');
  $('theme').textContent = v === 'light' ? '☾' : '☀';
  $('theme').setAttribute('aria-label', v === 'light' ? 'Usar modo oscuro' : 'Usar modo claro');
  $('theme').title = v === 'light' ? 'Usar modo oscuro' : 'Usar modo claro';
  document.querySelector('meta[name="theme-color"]').content = v === 'light' ? '#f6f4ef' : '#0b0d0e';
  store.set('theme', v);
}
theme(store.get('theme', 'dark'));
$('theme').onclick = () => theme(document.body.classList.contains('light') ? 'dark' : 'light');

/* MediaSession & PWA */
if ('mediaSession' in navigator) {
  for (const [action, fn] of Object.entries({
    play: () => { if (!wanted && current) select(current); },
    pause: stop,
    stop,
    previoustrack: () => skip(-1),
    nexttrack: () => skip(1)
  })) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch {}
  }
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  $('install').hidden = false;
});
$('install').onclick = async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  installPrompt = null;
  $('install').hidden = true;
};
window.addEventListener('appinstalled', () => { $('install').hidden = true; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn);

/* Init */
history.replaceState({ view: 'home', filter: 'all', player: false }, '');
$('list').classList.add('home-grid');
$('heroPlay').disabled = true;
$('homePlay').disabled = true;
$('miniPlay').disabled = true;

fetch('data/radios.json')
  .then(r => { if (!r.ok) throw Error('catalog'); return r.json(); })
  .then(data => {
    stations = data;
    $('stationTotal').textContent = `${stations.length} emisoras · Jujuy`;
    for (const city of [...new Set(stations.map(s => s.city))].sort((a, b) => a.localeCompare(b, 'es'))) {
      const opt = document.createElement('option');
      opt.value = opt.textContent = city;
      $('city').append(opt);
    }
    current = stations.find(s => s.id === store.get('last', 'lw8')) || stations[0];
    update('idle');
    enrichLogos();
  })
  .catch(() => {
    $('empty').textContent = 'No pudimos cargar las radios. Revisá tu conexión y recargá la página.';
    $('empty').hidden = false;
  });

const dock = document.querySelector('.dock');
const fitDock = () => document.documentElement.style.setProperty('--dock-height', Math.ceil(dock.getBoundingClientRect().height) + 'px');
new ResizeObserver(fitDock).observe(dock);
fitDock();

new IntersectionObserver(([entry]) => {
  homeHeroVisible = entry.isIntersecting;
  syncMiniPlayer();
}, { threshold: 0 }).observe($('homeHero'));
