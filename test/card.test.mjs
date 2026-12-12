// Unit tests for the card logic: the card file is evaluated with stubs, no browser needed.
import assert from 'node:assert/strict';
import { bundle } from '../scripts/bundle.mjs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Run west of UTC: a date-only "YYYY-MM-DD" parsed as UTC midnight shows the day before there,
// which CI runners (UTC) would never reveal. Node applies a TZ change made at runtime.
process.env.TZ = 'America/New_York';

// The card assembled from its ES modules (src/saint-of-the-day-card/), as scripts/build-frontend.mjs does.
const source = bundle('src/saint-of-the-day-card/index.js');

// Minimal DOM: enough for the card's shadow root, innerHTML writes and listeners.
class FakeNode {
  constructor() {
    this.innerHTML = '';
    this.listeners = {};
    this.classList = { toggle: (name, on) => (this.classes = { ...this.classes, [name]: on }) };
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
  querySelector(sel) {
    if (!this.children) this.children = {};
    if (!this.children[sel]) this.children[sel] = new FakeNode();
    return this.children[sel];
  }
}
class FakeElement {
  constructor() {
    this.attributes = {};
    this.events = [];
  }
  attachShadow() {
    this.shadowRoot = new FakeNode();
    return this.shadowRoot;
  }
  toggleAttribute(name, on) {
    if (on) this.attributes[name] = '';
    else delete this.attributes[name];
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  dispatchEvent(ev) {
    this.events.push(ev);
  }
}

const defined = {};
const context = {
  HTMLElement: FakeElement,
  customElements: { get: (name) => defined[name], define: (name, cls) => (defined[name] = cls) },
  window: {},
  navigator: { language: 'en' },
  document: { addEventListener() {}, removeEventListener() {}, createElement: () => ({}) },
  CustomEvent: class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  },
  Intl,
  console: { info() {}, log: console.log },
};
vm.createContext(context);
vm.runInContext(
  `${source}\nthis.saintEditorSchema = saintEditorSchema;
this.saint = { saintEsc, saintLang, saintLocale, saintParseDate, saintJoin, saintWish, SaintCard, SaintMiniCard, SaintI18n, SAINT_DEFAULTS };`,
  context,
  // Named after the card's entry module, so that node --experimental-test-coverage reports it.
  { filename: fileURLToPath(new URL('../src/saint-of-the-day-card/index.js', import.meta.url)) },
);
const { saintEsc, saintLang, saintLocale, saintParseDate, saintJoin, saintWish, SaintCard, SaintMiniCard, SaintI18n, SAINT_DEFAULTS } = context.saint;

const TODAY = {
  entity_id: 'sensor.saint_of_the_day_saint_of_the_day',
  state: 'Sts Anne et Joachim',
  attributes: {
    date: '2026-07-26',
    names: ['Anne', 'Joachim'],
    config_entry_id: 'abc',
    upcoming: [
      { date: '2026-07-27', label: 'Ste Nathalie', names: ['Nathalie'] },
      { date: '2026-07-28', label: 'St Samson', names: ['Samson'] },
      { date: '2026-07-29', label: 'Ste Marthe', names: ['Marthe'] },
      { date: '2026-07-30', label: 'Ste Juliette', names: ['Juliette'] },
    ],
  },
};
const hassWith = (states, lang = 'en', extra = {}) => ({ states, language: lang, locale: { language: lang }, ...extra });

function render(Cls, config, hass) {
  const card = new Cls();
  card.setConfig(config);
  card.hass = hass;
  return card;
}

test('the elements and the card picker entries are defined', () => {
  assert.equal(defined['saint-of-the-day-card'], SaintCard);
  assert.equal(defined['saint-of-the-day-mini-card'], SaintMiniCard);
  assert.ok(defined['saint-of-the-day-card-editor']);
  assert.deepEqual(
    [...context.window.customCards.map((c) => c.type)],
    ['saint-of-the-day-card', 'saint-of-the-day-mini-card'],
  );
});

test('saintEsc escapes HTML', () => {
  assert.equal(saintEsc('<b a="1">\'&'), '&lt;b a=&quot;1&quot;&gt;&#39;&amp;');
  assert.equal(saintEsc(null), '');
});

test('saintLang and saintLocale follow the card option, then Home Assistant, then English', () => {
  assert.equal(saintLang({ locale: { language: 'fr-FR' } }), 'fr');
  assert.equal(saintLang({ locale: { language: 'sr-Latn' } }), 'sr-Latn');
  assert.equal(saintLang({ locale: { language: 'pt-BR' } }), 'pt');
  assert.equal(saintLang({ locale: { language: 'xx' } }), 'en');
  assert.equal(saintLang({ language: 'fr' }, { language: 'de' }), 'de');
  assert.equal(saintLocale({ language: 'pt' }), 'pt-PT');
  assert.equal(saintLocale({ locale: { language: 'fr-CA' } }), 'fr-CA');
  assert.equal(saintLocale({ locale: { language: 'sr-Latn' } }, { language: 'sr' }), 'sr');
});

test('every language has every key of English, with the {names} placeholder', () => {
  const keys = (o) => Object.keys(o).sort();
  const en = SaintI18n.en;
  assert.equal(Object.keys(SaintI18n).length, 22);
  for (const [lang, t] of Object.entries(SaintI18n)) {
    assert.deepEqual(keys(t), keys(en), lang);
    assert.deepEqual(keys(t.editor), keys(en.editor), lang);
    assert.ok(t.wish.includes('{names}'), lang);
    for (const v of [...Object.values(t).filter((x) => typeof x === 'string'), ...Object.values(t.editor)]) assert.ok(v.trim(), lang);
  }
});

test('a date alone is a local date, not UTC midnight', () => {
  const d = saintParseDate('2026-07-26');
  assert.equal(d.getDate(), 26);
  assert.equal(d.getMonth(), 6);
  assert.equal(saintParseDate('nope'), null);
});

test('the wish joins the first names in the card language, and is empty on a feast without names', () => {
  assert.equal(saintJoin(['Anne', 'Joachim'], 'en'), 'Anne and Joachim');
  assert.equal(saintJoin(['Anne', 'Joachim'], 'fr'), 'Anne et Joachim');
  assert.equal(saintWish(SaintI18n.fr, ['Anne', 'Joachim'], 'fr'), 'Bonne fête, Anne et Joachim !');
  assert.equal(saintWish(SaintI18n.en, [], 'en'), '');
});

test('the full card shows the feast, the wish, tomorrow and the configured number of next days', () => {
  const card = render(SaintCard, { upcoming_days: 3 }, hassWith({ [TODAY.entity_id]: TODAY }));
  const header = card.shadowRoot.children['.header'].innerHTML;
  const body = card.shadowRoot.children['.body'].innerHTML;
  assert.match(header, /Saint of the day/);
  assert.match(header, /Sunday, July 26/);
  assert.match(body, /Sts Anne et Joachim/);
  assert.match(body, /Happy name day, Anne and Joachim!/);
  assert.match(body, /Tomorrow<\/span><span class="what">Ste Nathalie/);
  assert.match(body, /St Samson/);
  assert.match(body, /Ste Marthe/);
  assert.doesNotMatch(body, /Ste Juliette/);
});

test('upcoming_days 0 and show_wish false hide the list and the wish', () => {
  const card = render(SaintCard, { upcoming_days: 0, show_wish: false }, hassWith({ [TODAY.entity_id]: TODAY }));
  const body = card.shadowRoot.children['.body'].innerHTML;
  assert.doesNotMatch(body, /upcoming/);
  assert.doesNotMatch(body, /Happy name day/);
});

test('upcoming_days is clamped to 0..7', () => {
  const card = new SaintCard();
  card.setConfig({ upcoming_days: 42 });
  assert.equal(card._config.upcoming_days, 7);
  card.setConfig({ upcoming_days: -3 });
  assert.equal(card._config.upcoming_days, 0);
  card.setConfig({ upcoming_days: 'x' });
  assert.equal(card._config.upcoming_days, SAINT_DEFAULTS.upcoming_days);
});

test('the card follows its language option', () => {
  const card = render(SaintCard, { language: 'fr' }, hassWith({ [TODAY.entity_id]: TODAY }));
  assert.match(card.shadowRoot.children['.header'].innerHTML, /Saint du jour/);
  assert.match(card.shadowRoot.children['.body'].innerHTML, /Demain/);
});

test('the sensor is found by its attributes, else by the entity registry', () => {
  assert.equal(SaintCard._findEntity(hassWith({ 'sensor.other': { attributes: {} }, [TODAY.entity_id]: TODAY })), TODAY.entity_id);
  const unavailable = { state: 'unavailable', attributes: {} };
  const hass = hassWith(
    { 'sensor.x': unavailable },
    'en',
    { entities: { 'sensor.x': { platform: 'saint_of_the_day', translation_key: 'today' } } },
  );
  assert.equal(SaintCard._findEntity(hass), 'sensor.x');
  assert.deepEqual({ ...SaintCard.getStubConfig(hassWith({})) }, {});
});

test('missing or unavailable sensor messages', () => {
  let card = render(SaintCard, {}, hassWith({}));
  assert.match(card.shadowRoot.children['.body'].innerHTML, /sensor not found/);
  card = render(SaintCard, { entity: 'sensor.x' }, hassWith({ 'sensor.x': { state: 'unavailable', attributes: {} } }));
  assert.match(card.shadowRoot.children['.body'].innerHTML, /unavailable for now/);
});

test('the card redraws only when the sensor or the language changes', () => {
  const states = { [TODAY.entity_id]: TODAY };
  const card = render(SaintCard, {}, hassWith(states));
  let renders = 0;
  const original = card._render.bind(card);
  card._render = () => {
    renders += 1;
    original();
  };
  card.hass = hassWith(states);
  assert.equal(renders, 0);
  card.hass = hassWith({ [TODAY.entity_id]: { ...TODAY, state: 'Ste Nathalie' } });
  assert.equal(renders, 1);
  card.hass = hassWith({ [TODAY.entity_id]: card._lastState }, 'fr');
  assert.equal(renders, 2);
});

test('the mini card shows the feast only, and its detail button switches to the full card and back', () => {
  const card = render(SaintMiniCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  assert.equal(card.attributes.mini, '');
  assert.doesNotMatch(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
  assert.match(card.shadowRoot.children['.header'].innerHTML, /arrow-expand/);
  assert.equal(card.getCardSize(), 2);
  assert.deepEqual({ ...card.getGridOptions() }, { columns: 6, min_columns: 4, rows: 'auto' });
  card._toggleDetail({ stopPropagation() {}, detail: 1 });
  assert.match(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
  assert.match(card.shadowRoot.children['.header'].innerHTML, /arrow-collapse/);
  // A click outside the card folds it back.
  card._onOutsideMini({ composedPath: () => [] });
  assert.doesNotMatch(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
});

test('a click on the feast opens the more-info dialog of the sensor', () => {
  const card = render(SaintCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  card._moreInfo();
  assert.equal(card.events[0].type, 'hass-more-info');
  assert.equal(card.events[0].detail.entityId, TODAY.entity_id);
});

test('both cards have the illustrated banner with the project icon; the compact mini card lays the feast on it', () => {
  const card = render(SaintCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  const header = card.shadowRoot.children['.header'].innerHTML;
  assert.match(header, /<div class="banner st-ok">/);
  assert.match(header, /<svg class="scene"/);
  assert.match(header, /<div class="floor"><\/div>/);
  assert.match(header, /class="arm"/);
  assert.match(header, /<div class="badge"><ha-icon icon="mdi:calendar">/);
  // The status pill right after the title, the date under them.
  assert.match(header, /<div class="trow"><div class="name">Saint of the day<\/div><span class="pill" title="Today" aria-label="Today"><span class="dot"><\/span><span class="pt">Today<\/span><\/span><\/div><div class="sub"[^>]*>Sunday, July 26/);
  const mini = render(SaintMiniCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  const miniHeader = mini.shadowRoot.children['.header'];
  assert.match(miniHeader.innerHTML, /<div class="banner mini with-detail st-ok">/);
  assert.match(miniHeader.innerHTML, /<div class="badge"><ha-icon icon="mdi:calendar">/);
  assert.match(miniHeader.innerHTML, /class="titles feast" role="button" tabindex="0"><div class="trow"><div class="name">Sts Anne et Joachim<\/div><span class="pill" title="Today" aria-label="Today"><span class="dot"><\/span><span class="pt">Today<\/span><\/span><\/div><div class="sub"[^>]*>Happy name day/);
  assert.equal(mini.shadowRoot.children['.body'].innerHTML, '');
  // Without the wish, the date.
  const noWish = render(SaintMiniCard, { show_wish: false }, hassWith({ [TODAY.entity_id]: TODAY }));
  assert.match(noWish.shadowRoot.children['.header'].innerHTML, /<div class="sub"[^>]*>Sunday, July 26/);
  // Unfolded, the mini card is the full card.
  mini._toggleDetail({ stopPropagation() {}, detail: 1 });
  assert.match(miniHeader.innerHTML, /<div class="banner with-detail st-ok">/);
  assert.match(mini.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
});

test('a new feast fades in, a redraw of the same feast does not', () => {
  const card = render(SaintCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  const body = card.shadowRoot.children['.body'];
  assert.equal(body.classes.enter, true);
  card.hass = hassWith({ [TODAY.entity_id]: card._lastState }, 'fr');
  assert.equal(body.classes.enter, false);
  card.hass = hassWith({ [TODAY.entity_id]: { ...TODAY, state: 'Ste Nathalie', attributes: { ...TODAY.attributes, date: '2026-07-27' } } });
  assert.equal(body.classes.enter, true);
});

test('the animations stop for reduced motion, and every loop divides the 6 s of the GIFs', () => {
  const css = SaintCard._styles();
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.scene \*, \.enter \* \{ animation: none !important; \}/);
  for (const [, seconds] of css.matchAll(/animation: saint-(?!in)[a-z]+ ([\d.]+)s/g)) {
    const s = Number(seconds);
    // The rose window has 8 petals: one turn of 48 s repeats every 6 s.
    assert.ok(s === 48 || Number.isInteger(6 / s), `${s} s`);
  }
});

test('night with the dark mode alone, unless illustration_theme forces it, and redraws when it changes', () => {
  const states = { [TODAY.entity_id]: TODAY };
  const card = render(SaintCard, {}, hassWith(states));
  const header = card.shadowRoot.children['.header'];
  assert.match(header.innerHTML, /<div class="banner st-ok">/);
  card.hass = hassWith(states, 'en', { themes: { darkMode: true } });
  assert.match(header.innerHTML, /<div class="banner night st-ok">/);
  // The dark theme takes the night picture even while the sun is up; a light theme keeps the day.
  card.hass = hassWith({ ...states, 'sun.sun': { state: 'above_horizon' } }, 'en', { themes: { darkMode: true } });
  assert.match(header.innerHTML, /<div class="banner night st-ok">/);
  card.hass = hassWith({ ...states, 'sun.sun': { state: 'above_horizon' } }, 'en', { themes: { darkMode: false } });
  assert.match(header.innerHTML, /<div class="banner st-ok">/);
  // The theme alone decides: a light theme keeps the day picture after sunset.
  card.hass = hassWith({ ...states, 'sun.sun': { state: 'below_horizon' } });
  assert.match(header.innerHTML, /<div class="banner st-ok">/);
  const day = render(SaintCard, { illustration_theme: 'day' }, hassWith({ ...states, 'sun.sun': { state: 'below_horizon' } }, 'en', { themes: { darkMode: true } }));
  assert.match(day.shadowRoot.children['.header'].innerHTML, /<div class="banner st-ok">/);
  const night = render(SaintCard, { illustration_theme: 'night' }, hassWith(states));
  assert.match(night.shadowRoot.children['.header'].innerHTML, /<div class="banner night st-ok">/);
  const mini = render(SaintMiniCard, {}, hassWith(states, 'en', { themes: { darkMode: true } }));
  assert.match(mini.shadowRoot.children['.header'].innerHTML, /<div class="banner mini night with-detail st-ok">/);
});

test('the round icon and the scene show the status: feast known, sensor unavailable, no sensor', () => {
  const off = render(SaintCard, { entity: TODAY.entity_id }, hassWith({ [TODAY.entity_id]: { ...TODAY, state: 'unavailable', attributes: {} } }));
  assert.match(off.shadowRoot.children['.header'].innerHTML, /<div class="banner st-off">/);
  const alert = render(SaintCard, { entity: 'sensor.missing' }, hassWith({}));
  assert.match(alert.shadowRoot.children['.header'].innerHTML, /<div class="banner st-alert">/);
  // The status pill says it too, in the round icon's colour.
  assert.match(off.shadowRoot.children['.header'].innerHTML, /<span class="pt">Unavailable<\/span>/);
  assert.match(alert.shadowRoot.children['.header'].innerHTML, /<span class="pt">Not found<\/span>/);
  const css = SaintCard._styles();
  assert.match(css, /\.pill \{[^}]*background: color-mix\(in srgb, var\(--st\) 18%, rgba\(255,255,255,\.78\)\)/);
  assert.match(css, /\.badge \{[^}]*color: var\(--st\)/);
  assert.match(css, /\.st-off \{ --st: /);
  assert.match(css, /\.st-alert \{ --st: /);
  assert.match(css, /\.st-off \.scene \*, \.st-alert \.scene \* \{ animation: none !important; \}/);
});

test('the banner is 90 px on both cards with a 10 px strip of paving stones, day and night', () => {
  const css = SaintCard._styles();
  assert.match(css, /\.banner \{ position: relative; height: var\(--banner-h, 90px\);[^}]*--floor-h: 10px;/);
  assert.doesNotMatch(css, /\.banner\.mini[^{]*\{[^}]*--banner-h/);
  assert.match(css, /\.floor \{[^}]*#d4c4df 0 15px, #c6b2d4 15px 30px/);
  assert.match(css, /\.night \.floor \{[^}]*#3a2b48 0 15px, #30233d 15px 30px/);
});

test('illustration false drops the banner, on both cards (a plain header, as on the other cards), and the editor offers both new options', () => {
  const states = { [TODAY.entity_id]: TODAY };
  const card = render(SaintCard, { illustration: false }, hassWith(states, 'en', { themes: { darkMode: true } }));
  const html = card.shadowRoot.children['.header'].innerHTML;
  assert.match(html, /<div class="titlebar st-ok"><div class="head">/);
  assert.doesNotMatch(html, /class="banner/);
  assert.doesNotMatch(html, /class="scene"|class="floor"/);
  const mini = render(SaintMiniCard, { illustration: false }, hassWith(states));
  assert.match(mini.shadowRoot.children['.header'].innerHTML, /<div class="titlebar mini with-detail st-ok">/);
  assert.equal(SAINT_DEFAULTS.illustration, true);
  assert.equal(SAINT_DEFAULTS.illustration_theme, 'auto');
  const schema = JSON.stringify(context.saintEditorSchema(SaintI18n.en.editor));
  assert.match(schema, /"name":"illustration"/);
  assert.match(schema, /"name":"illustration_theme".*"value":"auto".*"value":"day".*"value":"night"/);
});

test('the mini card keeps a strip of wall for its detail button, the full card does not', () => {
  const states = { [TODAY.entity_id]: TODAY };
  const card = render(SaintCard, {}, hassWith(states));
  assert.doesNotMatch(card.shadowRoot.children['.header'].innerHTML, /with-detail/);
  const mini = render(SaintMiniCard, {}, hassWith(states));
  assert.match(mini.shadowRoot.children['.header'].innerHTML, /<div class="banner mini with-detail st-ok">/);
  mini._toggleDetail({ stopPropagation() {}, detail: 1 });
  assert.match(mini.shadowRoot.children['.header'].innerHTML, /<div class="banner with-detail st-ok">.*arrow-collapse/s);
  assert.match(SaintCard._styles(), /\.with-detail \.scene \{ right: 36px; \}/);
});

test('show_background false removes the wall of the banner, on both cards, and is offered in the editor', () => {
  const states = { [TODAY.entity_id]: TODAY };
  const card = render(SaintCard, {}, hassWith(states));
  assert.doesNotMatch(card.shadowRoot.children['.header'].innerHTML, /plain/);
  const plain = render(SaintCard, { show_background: false }, hassWith(states));
  assert.match(plain.shadowRoot.children['.header'].innerHTML, /<div class="banner plain st-ok">/);
  const mini = render(SaintMiniCard, { show_background: false }, hassWith(states, 'en', { themes: { darkMode: true } }));
  assert.match(mini.shadowRoot.children['.header'].innerHTML, /<div class="banner mini night plain with-detail st-ok">/);
  assert.equal(SAINT_DEFAULTS.show_background, true);
  const css = SaintCard._styles();
  assert.match(css, /\.banner\.plain, \.titlebar \{ background: none;/);
  // The plain rules come after the dark ones, so that they win in a dark theme.
  assert.ok(css.indexOf('.banner.plain,') > css.indexOf('.banner.night {'));
});

test('a tap elsewhere folds the mini card back (iOS sends no click), and leaving the page brings it back compact', () => {
  const card = render(SaintMiniCard, {}, hassWith({ [TODAY.entity_id]: TODAY }));
  card.connectedCallback();
  card._toggleDetail({ stopPropagation() {}, detail: 1 });
  card._miniWatch.tap({ composedPath: () => [card] });
  assert.match(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
  card._miniWatch.tap({ composedPath: () => [{ localName: 'div' }] });
  assert.doesNotMatch(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
  card._toggleDetail({ stopPropagation() {}, detail: 1 });
  card.disconnectedCallback();
  card.connectedCallback();
  assert.match(card.shadowRoot.children['.header'].innerHTML, /arrow-expand/);
  assert.doesNotMatch(card.shadowRoot.children['.body'].innerHTML, /Ste Nathalie/);
});

test('leaving the page stops watching the width, coming back watches it again', () => {
  const log = [];
  context.ResizeObserver = class {
    observe() {
      log.push('observe');
    }
    disconnect() {
      log.push('disconnect');
    }
  };
  context.cancelAnimationFrame = () => log.push('cancel');
  try {
    for (const Card of [SaintCard, SaintMiniCard]) {
      log.length = 0;
      const card = render(Card, {}, hassWith({ [TODAY.entity_id]: TODAY }));
      card._fitFrame = 7;
      card.disconnectedCallback();
      assert.deepEqual(log, ['observe', 'disconnect', 'cancel']);
      assert.equal(card._fitFrame, null);
      card.connectedCallback();
      assert.deepEqual(log, ['observe', 'disconnect', 'cancel', 'observe']);
    }
  } finally {
    delete context.ResizeObserver;
    delete context.cancelAnimationFrame;
  }
});

test('charter: no filled button, the feast tile has the 10 px tile radius', () => {
  assert.match(source, /'\.body \.feast \{[^}]*border-radius: 10px;/);
  // Only the mini card's detail button, frosted on the banner: no filled face in the card's own buttons.
  assert.deepEqual([...source.matchAll(/<button class="([^"]*)"/g)].map((m) => m[1]), ['detail']);
});
