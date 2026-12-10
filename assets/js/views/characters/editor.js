// Edit-all menu (#/characters/<id>/edit[?s=section][&c=choiceKey]): every stored field, every choice, extra proficiencies,
// overrides with computed hints, details, Advanced (special/custom abilities), delete.
import { h, mount } from '../../core/dom.js';
import { icon, toast, openModal, confirmDialog, input, select, field, markdownEditor, numberInput, checkbox, pickFromList } from '../../core/ui.js';
import { href, navigate } from '../../core/router.js';
import { uid, clone } from '../../core/util.js';
import { saveCustom } from '../../core/compendium.js';
import {
  VIEW, ABILITIES, DETAIL_FIELDS, getCharacter, persist, flushPersist, removeCharacter, normalize, totalLevel, prettify,
} from './data.js';
import {
  ready, isReady, onReady, cat, findEntry, entryName, derive, allChoices, skillList, toolList, languageList, profName, R,
  openPicker, openEntryEditor, describeModifiers, modifiersSummary, entrySubtitle, levelDown,
} from './bridge.js';
import { renderChoiceGroups, isAnswered, currentValue, choiceSection, choiceLabel, choiceHome, inEditOrder, revealChoice, openChoicesLine } from './choices.js';
import { renderScores } from './scores.js';
import { rerender, section, portraitField, md, fmt, chip, modifiersEditor, cleanModifiers, loading, entryModal, entryDetails } from './widgets.js';
import { openLevelUp } from './levelup.js';
import { deleteWithWarning } from './trash.js';
// Save bars, highlight color, proficiency tables
import { store } from '../../core/store.js';
import { saveNow, saveSoon } from '../../core/saving.js';
import { hasPendingWrite, DEFAULT_ACCENT, ACCENT_PRESETS } from './data.js';
import { accentOf, accentInk, accentAttrs, profMark, statBox } from './widgets.js';
import {
  SKIN_PRESETS, FONTS, BORDER_STYLES, BORDER_WIDTHS, CORNERS, STYLE_DEFAULTS, DEFAULT_HEADING_FONT, DEFAULT_TEXT_FONT,
  normalizeStyle, presetOf, applySkin,
} from './skin.js'; // Sheet style section
// XP set here opens Level Up when it crosses a threshold (same as the sheet's XP window)
import { setXp, xpLevelsCrossed, xpStatus, charLevel } from './engine-xp.js';
import { levelUpFlow, leftOpenText } from './levelup.js';
import { TAGS as SMART_TAGS, normalizeTags as normSmartTags } from './engine-tags.js'; // manual tags on custom abilities
import { removeAbilityFavorites, dropSpellFavorite, spellFavKey } from './engine-favs.js'; // a removed ability / spell drops its sheet star

const SECTIONS = [
  ['identity', 'Identity'], ['appearance', 'Sheet style'], ['classes', 'Classes & levels'], ['origin', 'Species & background'], ['abilities', 'Ability scores'],
  ['choices', 'Choices'], ['proficiencies', 'Proficiencies'], ['feats', 'Feats'], ['spells', 'Spells'], ['overrides', 'Overrides'],
  ['advanced', 'Advanced abilities'], ['details', 'Details'], ['danger', 'Delete'],
];

const E = { root: null, id: null, char: null, ui: {} };

export function showEditor(root, id, sectionId, { reload = false, choice = null } = {}) {
  E.root = root;
  if (reload || E.id !== id || !E.char) { if (E.id) flushPersist(E.id); E.id = id; E.char = getCharacter(id); E.ui = {}; }
  if (!E.char) {
    mount(root, h('div', { class: 'empty-state' }, icon('warning'), h('h3', null, 'Character not found'), h('div', { class: 'row' }, h('a', { class: 'btn', href: href(VIEW) }, 'All characters'))));
    return;
  }
  if (!isReady()) { mount(root, loading()); ready().then(() => { if (E.root === root && E.id === id) { render(); jump(sectionId, choice); } }); return; }
  render();
  jump(sectionId, choice);
}

export function hideEditor() { if (E.id) flushPersist(E.id); }

/** Remote change while the editor is open: reload unless a field is focused or a write is pending. */
export function editorExternalChange(id) {
  if (E.id !== id || !E.root?.isConnected || E.root.closest('[hidden]')) return;
  const a = document.activeElement;
  if (a && E.root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  const fresh = getCharacter(id);
  if (fresh) { E.char = fresh; render(); }
}

export const currentEditorId = () => E.id;

onReady(() => { if (E.char && E.root?.isConnected && !E.root.closest('[hidden]')) render(); });

// ?c=<choice key> (the sheet's open-choice links): that choice's own box, centred, flashed and focused
function jump(sectionId, choiceKey) {
  if (!sectionId && !choiceKey) return;
  requestAnimationFrame(() => {
    const box = choiceKey ? choiceBox(choiceKey) : null;
    if (box) { showChoice(box); return; }
    const el = sectionId && E.root.querySelector(`[data-sec="${CSS.escape(sectionId)}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

const choiceBox = (key) => E.root?.querySelector(`.ch-editor-main [data-choice="${CSS.escape(key)}"]`) || null;
const openBoxes = () => [...(E.root?.querySelectorAll('.ch-editor-main .ch-choice.is-pending') || [])];

/** Next open choice after the last one shown (else the first below the save bar), wrapping to the first. */
function nextChoice() {
  const boxes = openBoxes();
  if (!boxes.length) { toast('Every choice is made.'); return; }
  const cur = E.lastChoice ? choiceBox(E.lastChoice) : null;
  let next = null;
  if (cur) next = boxes.find((b) => b !== cur && (cur.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  else {
    const bar = E.root.querySelector('.ch-savebar.is-top')?.getBoundingClientRect().bottom ?? 0;
    next = boxes.find((b) => b.getBoundingClientRect().top > bar + 4);
  }
  showChoice(next || boxes[0]);
}

function showChoice(box) {
  const key = box.dataset.choice;
  E.lastChoice = key;
  const sec = box.closest('[data-sec]')?.dataset.sec || 'choices';
  history.replaceState(null, '', `${href(VIEW, E.id, 'edit')}?s=${sec}&c=${encodeURIComponent(key)}`);
  revealChoice(box);
}

function mutate(fn, { redraw = true } = {}) {
  fn(E.char);
  persist(E.char);
  if (redraw) render();
}

function render() {
  const c = E.char;
  const s = derive(c);
  const blankOv = { ...c, overrides: { ...blankOverrides(), proficiency: c.overrides.proficiency } };
  const computed = derive(blankOv);
  const choices = allChoices(c, s);
  // Open choices, each counted in the section that shows it (Species & background or Choices)
  const open = choices.filter((x) => !isAnswered(x, currentValue(x, c)));
  const openIn = { origin: 0, choices: 0 };
  for (const x of open) openIn[choiceSection(x, c)] += 1;
  const toPick = spellsToPick(s); // cantrips / prepared spells under each caster's limit: the Spells badge
  const ctx = { c, s, computed, choices, openIn, toPick };
  rerender(E.root, () => mount(E.root,
    h('header', { class: 'view-head' },
      h('h1', { class: 'view-title' }, `Edit ${c.name || 'character'}`),
      h('p', { class: 'view-sub' }, 'Every change applies instantly and is kept as a local draft; Save changes commits it for the party.')),
    saveBar(c, 'top', open.length),
    h('div', { class: 'ch-editor' },
      h('nav', { class: 'ch-editor-nav', 'aria-label': 'Edit sections' }, h('ul', { role: 'list' }, SECTIONS.map(([id, label]) => {
        const n = id === 'spells' ? toPick : openIn[id] || 0;
        const what = id === 'spells' ? `spell${n === 1 ? '' : 's'} still to pick` : `choice${n === 1 ? '' : 's'} still open here`;
        return h('li', null, h('button', { class: 'nav-item', type: 'button', onclick: () => { history.replaceState(null, '', `${href(VIEW, c.id, 'edit')}?s=${id}`); jump(id); } },
          label, n ? h('span', { class: 'badge badge-warn', title: `${n} ${what}` }, String(n)) : null));
      }))),
      h('div', { class: 'ch-editor-main stack-lg stack' },
        openList(open, c),
        identity(ctx), appearance(ctx), classes(ctx), origin(ctx), abilities(ctx), choicesSec(ctx), proficiencies(ctx), feats(ctx), spells(ctx),
        overrides(ctx), advanced(ctx), details(ctx), danger(ctx))),
    saveBar(c, 'bottom')));
  refreshSaveBars();
}

const blankOverrides = () => ({ ac: null, speed: null, initiative: null, hpMax: null, profBonus: null, passivePerception: null, abilities: {}, saves: {}, skills: {} });

/** "2 choices still open: Charlatan: ability scores, Fighting Style": each name jumps to its own box. */
function openList(open, c) {
  if (!open.length) return null;
  return h('div', { class: 'callout ch-pending ch-edit-open', 'data-callout': 'todo' },
    h('div', { class: 'callout-title ch-pending-line' },
      h('span', null, `${open.length} choice${open.length === 1 ? '' : 's'} still open:`),
      h('span', { class: 'ch-pending-list' }, inEditOrder(open, c).map((x, i) => [i ? ', ' : '', h('button', {
        class: 'ch-link-btn', type: 'button', 'data-fk': `go-${x.key}`, title: `Go to it (${choiceSection(x, c) === 'origin' ? 'Species & background' : 'Choices'})`,
        onclick: () => { const box = choiceBox(x.key); if (box) showChoice(box); },
      }, choiceLabel(x))]))));
}

// ---------- save bars (top, sticky, and bottom): flush the draft, then the same save as the sidebar ----------

const isUnsaved = () => store.isDirty() || (!!E.id && hasPendingWrite(E.id));

function saveBar(c, where, openCount = 0) {
  const next = where === 'top' && openCount > 0;
  return h('div', { class: ['ch-savebar', `is-${where}`, next && 'has-next'], 'data-savebar': where, role: where === 'top' ? 'region' : null, 'aria-label': where === 'top' ? 'Save' : null },
    h('a', { class: 'btn', href: href(VIEW, c.id), 'aria-label': 'Back to sheet' }, icon('chevron-left'), h('span', null, h('span', { class: 'ch-back-more' }, 'Back to '), 'sheet')),
    h('span', { class: 'spacer' }),
    // always in reach (the top bar is sticky): the next choice still to make
    next ? h('button', {
      class: 'btn ch-next-choice', type: 'button', 'data-fk': 'next-choice', onclick: nextChoice,
      title: 'Go to the next choice still to make', 'aria-label': `Next choice (${openCount} still open)`,
    }, icon('chevron-down'), h('span', { class: 'ch-next-word', 'aria-hidden': 'true' }, 'Next choice'), h('span', { class: 'badge badge-warn', 'aria-hidden': 'true' }, String(openCount))) : null,
    h('span', { class: 'ch-save-state ui text-sm', 'data-save-state': '', role: where === 'top' ? 'status' : null }),
    h('button', { class: 'btn btn-primary', type: 'button', 'data-save-btn': '', 'data-fk': `save-${where}`, onclick: saveChanges }, icon('save'), h('span', { 'data-save-label': '' })));
}

async function saveChanges() {
  if (!E.char || E.saving) return;
  flushPersist(E.char.id);
  if (!store.isDirty()) { refreshSaveBars(); return; }
  E.saving = true;
  refreshSaveBars();
  try { await saveNow(); } finally { E.saving = false; refreshSaveBars(); }
}

function refreshSaveBars() {
  if (!E.root?.isConnected) return;
  const unsaved = isUnsaved();
  E.root.querySelectorAll('[data-savebar]').forEach((bar) => {
    const st = bar.querySelector('[data-save-state]');
    const btn = bar.querySelector('[data-save-btn]');
    const label = bar.querySelector('[data-save-label]');
    if (st) st.textContent = E.saving ? 'Saving…' : unsaved ? 'Unsaved changes' : 'Everything is saved';
    if (btn) { btn.disabled = !!E.saving || !unsaved; btn.classList.toggle('is-loading', !!E.saving); btn.title = unsaved ? 'Commit all unsaved changes (Ctrl+S)' : 'Nothing to save'; }
    if (label) label.textContent = unsaved ? 'Save changes' : 'All saved';
  });
}

store.on(() => queueMicrotask(refreshSaveBars));

// ---------- sections ----------

function identity({ c }) {
  return section('identity', 'Identity', { iconName: 'user' },
    h('div', { class: 'field-grid' },
      field('Name', input({ value: c.name, 'data-fk': 'e-name', onchange: (e) => mutate((x) => { x.name = e.target.value.trim(); }) })),
      field('Player', input({ value: c.player, 'data-fk': 'e-player', onchange: (e) => mutate((x) => { x.player = e.target.value.trim(); }) })),
      field('Experience points', numberInput(c.xp, (v) => changeXp(v), { min: 0, 'data-fk': 'e-xp' }), xpHint(c))),
    portraitField(c, (v) => mutate((x) => { x.portrait = v; })),
    h('p', { class: 'muted ui text-sm' }, `Created ${c.created ? new Date(c.created).toLocaleDateString() : '—'}${c.createdBy ? ` by ${c.createdBy}` : ''} · id ${c.id}`));
}

/** Store the XP total (logged like the XP window); crossing a threshold above the current level opens Level Up. */
function changeXp(v) {
  const c = E.char;
  const before = Number(c.xp) || 0;
  const next = setXp(c, Math.max(0, v || 0), { note: 'Set in Edit all' });
  const crossed = xpLevelsCrossed(before, next.xp, charLevel(next), R());
  E.char = next;
  persist(next);
  render();
  if (crossed <= 0) return;
  const st = xpStatus(next, R());
  toast(`${next.name || 'The character'} reached level ${st.xpLevel}${st.due > 1 ? ` (${st.due} levels to take)` : ''}!`, { type: 'success', timeout: 5000 });
  setTimeout(() => {
    flushPersist(next.id);
    levelUpFlow(E.char, { fromXp: true, onApply: (lv, info) => { E.char = lv; persist(lv); render(); toast(`Now level ${totalLevel(lv)}.${leftOpenText(info?.leftOpen)}`, { type: 'success', timeout: info?.leftOpen?.length ? 6000 : 3500 }); } });
  }, 0);
}

/** An ability box for samples (highlight color, sheet style preview). */
const sampleAbility = (name, mod, score, save, prof) => h('div', { class: 'ch-abil' },
  h('div', { class: 'ch-abil-check' }, h('span', { class: 'ch-abil-name' }, name), h('span', { class: 'ch-abil-mod num' }, mod), h('span', { class: 'ch-abil-score num' }, score)),
  h('div', { class: 'ch-abil-save' }, profMark(prof ? 'proficient' : 'none'), h('span', { class: 'ch-abil-save-label' }, 'Save'), h('span', { class: 'ch-abil-save-val num' }, save)));

/** Sheet highlight color: color input + pigment presets + default; `onInput(hex)` previews while dragging. */
function accentField(c, { onInput } = {}) {
  const cur = accentOf(c);
  const paint = (hex) => onInput?.(hex);
  const set = (hex) => mutate((x) => {
    const v = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.toLowerCase() : null;
    x.style = { ...(x.style || {}), accent: v && v !== DEFAULT_ACCENT ? v : null };
  });
  return h('div', { class: 'ch-accent-field' },
    h('div', { class: 'stack stack-sm' },
      h('span', { class: 'field-label ui' }, 'Highlight color'),
      h('div', { class: 'row ch-accent-row' },
        h('input', { type: 'color', class: 'ch-color', value: cur, 'aria-label': 'Highlight color', 'data-fk': 'e-accent', oninput: (e) => paint(e.target.value), onchange: (e) => set(e.target.value) }),
        h('div', { class: 'ch-swatches', role: 'group', 'aria-label': 'Preset colors' }, ACCENT_PRESETS.map((p) => h('button', {
          class: 'ch-swatch', type: 'button', style: `--sw: ${p.value}`, title: p.name, 'aria-label': p.name, 'aria-pressed': String(cur === p.value), onclick: () => set(p.value),
        }))),
        h('button', { class: 'btn btn-sm btn-ghost', type: 'button', disabled: !c.style?.accent, onclick: () => set(null), title: 'Back to the default oxblood' }, icon('undo'), 'Default')),
      h('span', { class: 'field-hint' }, 'Colors the ability boxes and proficiency marks on the sheet; the lettering on it switches between light and dark to stay readable.')));
}

/**
 * Sheet style (char.style, skin.js): one-click looks, highlight color, page / box / border colors, border style and
 * width, corners, heading and text fonts, with a live preview. Only the look changes; the sheet's layout stays.
 */
function appearance({ c, s }) {
  const st = normalizeStyle(c.style);
  const preview = skinPreview(c, s);
  const abils = preview.querySelector('[data-hl-ink]');
  const paint = (patch) => {
    applySkin(preview, { ...st, ...patch });
    if (patch.accent && abils) { abils.style.setProperty('--ch-hl', patch.accent); abils.dataset.hlInk = accentInk(patch.accent); }
  };
  paint({});
  const set = (patch) => mutate((x) => { x.style = { ...(x.style || {}), ...normalizeStyle({ ...normalizeStyle(x.style), ...patch }) }; });
  const look = presetOf(c.style);
  const themeHex = (name) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().toLowerCase();
    return /^#[0-9a-f]{6}$/.test(v) ? v : '#ffffff';
  };
  const colorField = (label, key, cssVar, hint) => h('div', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    h('div', { class: 'ch-style-color' },
      h('input', {
        type: 'color', class: 'ch-color', value: st[key] || themeHex(cssVar), 'aria-label': label, 'data-fk': `e-sk-${key}`,
        oninput: (e) => paint({ [key]: e.target.value }), onchange: (e) => set({ [key]: e.target.value }),
      }),
      h('button', { class: 'btn btn-sm btn-ghost', type: 'button', disabled: !st[key], onclick: () => set({ [key]: null }), title: 'Back to the theme color' }, icon('undo'), 'Default')),
    hint ? h('span', { class: 'field-hint' }, hint) : null);
  const pickField = (label, key, list, dflt, { hint, disabled } = {}) => field(label,
    select(list.map((o) => ({ value: String(o.id), label: o.name })), String(st[key] ?? dflt),
      (v) => set({ [key]: key === 'borderWidth' ? Number(v) : v }), { 'data-fk': `e-sk-${key}`, disabled: !!disabled }),
    hint);
  const fixedWidth = st.borderStyle === 'double' || st.borderStyle === 'none';
  return section('appearance', 'Sheet style', {
    iconName: 'sparkle', sub: 'How this character’s sheet looks — the layout stays the same.',
    actions: [h('button', { class: 'btn btn-sm btn-ghost', type: 'button', disabled: look?.id === 'parchment', onclick: () => set({ ...STYLE_DEFAULTS }), 'data-fk': 'e-sk-reset', title: 'Back to the standard parchment look' }, icon('undo'), 'Reset to default')],
  },
  h('div', { class: 'ch-style-layout' },
    h('div', { class: 'stack' },
      h('div', { class: 'stack stack-sm' },
        h('span', { class: 'field-label ui' }, 'Looks'),
        h('div', { class: 'ch-style-presets', role: 'group', 'aria-label': 'Looks' }, SKIN_PRESETS.map((p) => h('button', {
          class: 'btn btn-sm ch-style-preset', type: 'button', 'aria-pressed': String(look?.id === p.id), 'data-fk': `e-sk-look-${p.id}`,
          title: p.id === 'parchment' ? 'The standard look (follows the light / dark theme)' : `Use the ${p.name} look (you can change any part afterwards)`,
          onclick: () => set({ ...p.style }),
        }, h('span', { class: 'ch-style-dot', style: `--sw-a: ${p.style.page || 'var(--bg)'}; --sw-b: ${p.style.panel || 'var(--surface)'}` }), p.name))),
        h('span', { class: 'field-hint' }, 'A look sets everything below at once, highlight color included.')),
      accentField(c, { onInput: (hex) => paint({ accent: hex }) }),
      h('div', { class: 'ch-style-grid' },
        colorField('Page background', 'page', '--bg'),
        colorField('Box fill', 'panel', '--surface', 'Panels, stat boxes and fields. Text turns light or dark to stay readable.'),
        colorField('Border color', 'border', '--border'),
        pickField('Border style', 'borderStyle', BORDER_STYLES, 'solid'),
        pickField('Border width', 'borderWidth', BORDER_WIDTHS, 1, { disabled: fixedWidth, hint: st.borderStyle === 'double' ? 'Double lines are always thick.' : null }),
        pickField('Corners', 'corners', CORNERS, 'soft'),
        pickField('Heading font', 'headingFont', FONTS, DEFAULT_HEADING_FONT, { hint: 'The name and section titles.' }),
        pickField('Text font', 'textFont', FONTS, DEFAULT_TEXT_FONT, { hint: 'Everything else on the sheet.' }))),
    h('div', { class: 'stack stack-sm' }, h('span', { class: 'field-label ui' }, 'Preview'), preview)));
}

/** A small piece of sheet (name, two stat boxes, an abilities panel, a line of text) to show a style on. */
function skinPreview(c, s) {
  return h('div', { class: 'ch-skin-preview', 'aria-hidden': 'true', 'data-fk': 'e-sk-preview' },
    h('div', null, h('div', { class: 'ch-name' }, c.name || 'Unnamed'), h('p', { class: 'ch-line' }, [`Level ${totalLevel(c) || 0}`, s.classLine].filter(Boolean).join(' · '))),
    h('div', { class: 'ch-skp-row' },
      statBox({ label: 'Armor Class', value: String(s.ac?.value ?? 10), sub: s.armorWorn?.name || 'Unarmored' }),
      statBox({ label: 'Speed', value: `${s.speed?.walk ?? 30} ft` })),
    section('skin-preview', 'Abilities & saving throws', { iconName: 'd20', attrs: accentAttrs(c), className: 'ch-sec-abils' },
      h('div', { class: 'ch-abils' }, sampleAbility('Strength', '+3', '16', '+5', true), sampleAbility('Wisdom', '+1', '12', '+1', false))),
    h('p', { class: 'ch-skp-text' }, 'Features, notes and lists use the text font.'));
}

function xpHint(c) {
  const t = R().xpByLevel;
  const lvl = totalLevel(c);
  if (!t || lvl >= 20) return '';
  return `Level ${lvl + 1} at ${t[lvl]?.toLocaleString?.() ?? t[lvl]} XP`;
}

function classes({ c, s }) {
  const total = totalLevel(c);
  return section('classes', 'Classes & levels', {
    iconName: 'level-up',
    actions: [h('button', { class: 'btn btn-sm', type: 'button', disabled: total >= 20, onclick: () => { flushPersist(c.id); openLevelUp(E.char, { onApply: (next, info) => { E.char = next; persist(next); render(); toast(`Now level ${totalLevel(next)}.${leftOpenText(info?.leftOpen)}`, { type: 'success', timeout: info?.leftOpen?.length ? 6000 : 3500 }); } }); } }, icon('level-up'), total ? 'Level up…' : 'Add a class…')],
  },
  c.classes.length ? c.classes.map((row, ci) => {
    const cls = findEntry('class', row.id);
    const die = cls?.hitDie || 8;
    const subs = cat('subclass').filter((x) => x.class === row.id);
    const subLvl = cls?.subclassLevel || 3;
    return h('div', { class: 'ch-edit-class' },
      h('div', { class: 'row' },
        h('strong', { class: 'ch-edit-class-name' }, cls?.name || prettify(row.id)),
        h('span', { class: 'badge' }, `Level ${row.level}`), h('span', { class: 'badge' }, `d${die}`), ci === 0 ? h('span', { class: 'badge badge-info' }, 'first class') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => removeLevel(row.id) }, icon('minus'), row.level > 1 ? 'Remove a level' : 'Remove class')),
      field('Subclass', select([{ value: '', label: row.level < subLvl ? `— (chosen at level ${subLvl})` : '— none —' }, ...subs.map((x) => ({ value: x.id, label: `${x.name}${x.origin === 'stub' ? ` (${x.source || 'stub'})` : x.origin === 'custom' ? ' (custom)' : ''}` }))],
        row.subclass || '', (v) => mutate((x) => {
          const r = x.classes.find((y) => y.id === row.id);
          r.subclass = v || null;
          for (const k of Object.keys(x.choices)) if (/subclass@/.test(k) && k.includes(`@${row.id}:`)) { if (v) x.choices[k] = v; else delete x.choices[k]; }
        }), { 'data-fk': `e-sub-${row.id}` })),
      h('div', null, h('span', { class: 'field-label ui' }, 'Hit die result per level'),
        h('div', { class: 'ch-hp-level-grid' }, Array.from({ length: row.level }, (_, li) => h('label', { class: 'field ch-hp-level' },
          h('span', { class: 'field-hint' }, `L${li + 1}`),
          numberInput(row.hp?.[li] ?? '', (v) => mutate((x) => {
            const r = x.classes.find((y) => y.id === row.id);
            r.hp = Array.from({ length: r.level }, (_, i) => r.hp?.[i] ?? Math.floor(die / 2) + 1);
            r.hp[li] = Math.max(1, Math.min(die, v || 1));
          }), { class: 'input input-sm ch-w-num', min: 1, max: die, placeholder: String(Math.floor(die / 2) + 1), 'data-fk': `e-hp-${row.id}-${li}` }))))));
  }) : h('p', { class: 'muted' }, 'No class yet. Use “Add a class…”.'),
  h('p', { class: 'muted ui text-sm' }, `Total level ${total}. Maximum HP ${s.hpMax} (CON ${fmt(s.abilities.con.mod)} per level). Removing a level also clears the choices made at that level.`));
}

async function removeLevel(classId) {
  const c = E.char;
  const row = c.classes.find((r) => r.id === classId);
  if (!row) return;
  const name = entryName('class', classId);
  const msg = row.level > 1 ? `Remove ${name} level ${row.level}? Choices made at that level are cleared.` : `Remove the ${name} class entirely? Its choices are cleared.`;
  if (!(await confirmDialog(msg, { okLabel: 'Remove', danger: true }))) return;
  const wasLast = row.level <= 1;
  const next = levelDown(c, classId);
  if (wasLast) {
    // Removing the class entirely: also drop its level-1 picks (skills, tools) and its spells.
    for (const k of Object.keys(next.choices)) if (k.includes(`@${classId}:`)) delete next.choices[k];
    next.spells = next.spells.filter((sp) => sp.class !== classId);
    if (!next.classes.length) next.skills = [];
  }
  E.char = next;
  persist(next);
  render();
}

function origin({ c, s, choices, openIn }) {
  const list = choices.filter((x) => choiceSection(x, c) === 'origin');
  return section('origin', 'Species & background', { iconName: 'compass', sub: openIn.origin ? `${openIn.origin} open` : null },
    h('div', { class: 'field-grid' },
      field('Species', select([{ value: '', label: '— none —' }, ...cat('species').map((x) => ({ value: x.id, label: `${x.name}${x.origin === 'stub' ? ` (${x.source || 'stub'})` : ''}` }))], c.species.id || '', (v) => mutate((x) => {
        for (const k of Object.keys(x.choices)) if (k.startsWith('species:')) delete x.choices[k];
        x.species = { id: v || null, subspecies: null, size: null };
      }), { 'data-fk': 'e-species' })),
      field('Background', select([{ value: '', label: '— none —' }, ...cat('background').map((x) => ({ value: x.id, label: `${x.name}${x.origin === 'stub' ? ` (${x.source || 'stub'})` : ''}` }))], c.background.id || '', (v) => mutate((x) => {
        const old = findEntry('background', x.background.id);
        for (const k of Object.keys(x.choices)) if (k.startsWith('background:') || (old?.feat?.id && k.startsWith(`feat:${old.feat.id}`))) delete x.choices[k];
        x.background = { id: v || null, abilityBonuses: {} };
      }), { 'data-fk': 'e-bg' }))),
    // the starting languages are open before any species or background is picked
    list.length ? renderChoiceGroups(list, { char: c, sheet: s, mutate, goTo: jump }) : null);
}

function abilities({ c, s, choices }) {
  // ability increases still to place (a background's +2/+1, an ASI) are made in Species & background or Choices
  const notice = openChoicesLine(inEditOrder(choices.filter((x) => choiceHome(x) === 'abilities'), c), c, null, { box: false, go: (x) => jump(choiceSection(x, c), x.key) });
  return section('abilities', 'Ability scores', { iconName: 'd20', notice }, renderScores({ char: c, sheet: s, mutate, ui: E.ui, bgWhere: 'Species & background' }));
}

function choicesSec({ c, s, choices, openIn }) {
  const open = openIn.choices;
  return section('choices', 'Choices', { iconName: 'check', sub: open ? `${open} open` : 'All made' },
    h('p', { class: 'muted ui text-sm' }, 'Re-open any menu from your classes, levels and feats. Species and background choices are in ',
      h('button', { class: 'ch-link-btn', type: 'button', onclick: () => jump('origin') }, 'Species & background'), ' above',
      openIn.origin ? h('strong', { class: 'ch-open-note' }, ` (${openIn.origin} open there)`) : null, '.'),
    renderChoiceGroups(choices, { char: c, sheet: s, mutate, goTo: jump }, { empty: 'No class choices yet: add a class first.', exclude: (x) => choiceSection(x, c) === 'origin' }));
}

// Skills, expertise and saves are edited in the tables below (overrides.proficiency); these stay simple add-lists.
const PROF_KINDS = [['armor', 'Armor'], ['weapons', 'Weapons'], ['tools', 'Tools'], ['languages', 'Languages']];
const LEVEL_NAME = { none: 'not proficient', proficient: 'proficient', expertise: 'expertise' };

/**
 * Store a skill's level: drop any extraProficiencies entry for it, then keep an override only where the result
 * differs from what the rules (class, background, species, feats, choices) grant.
 */
function setSkillLevel(id, level, rulesLevel) {
  mutate((x) => {
    x.extraProficiencies.skills = x.extraProficiencies.skills.filter((y) => y !== id);
    x.extraProficiencies.expertise = x.extraProficiencies.expertise.filter((y) => y !== id);
    const ov = (x.overrides.proficiency = x.overrides.proficiency || { skills: {}, saves: {} });
    ov.skills = { ...ov.skills };
    if (level === rulesLevel) delete ov.skills[id]; else ov.skills[id] = level;
  });
}

function setSaveProf(a, on, rulesOn) {
  mutate((x) => {
    x.extraProficiencies.saves = x.extraProficiencies.saves.filter((y) => y !== a);
    const ov = (x.overrides.proficiency = x.overrides.proficiency || { skills: {}, saves: {} });
    ov.saves = { ...ov.saves };
    if (on === rulesOn) delete ov.saves[a]; else ov.saves[a] = on;
  });
}

function sourceCell(sources, { changed, rulesText }) {
  return h('td', { class: 'ch-prof-src ui text-sm' },
    sources.length ? sources.map((x, i) => h('span', { class: ['ch-src', x.extra && 'is-extra'] }, i ? ' · ' : '', x.label, x.level === 'expertise' ? ' (expertise)' : '')) : h('span', { class: 'faint' }, '—'),
    changed ? h('span', { class: 'badge badge-warn ch-src-changed', title: `The rules give: ${rulesText}` }, `changed · rules: ${rulesText}`) : null);
}

function profTables({ c, s }) {
  const info = s.proficiencyInfo;
  if (!info) return h('p', { class: 'muted ui text-sm' }, 'Proficiency details appear once the rules have loaded.');
  const skillRows = skillList().map((sk) => {
    const p = info.skills[sk.id] || { state: 'none', rules: 'none', sources: [] };
    const x = s.skills[sk.id] || {};
    const changed = p.state !== p.rules;
    const name = sk.name;
    return h('tr', { 'data-stat': sk.id, class: changed ? 'is-changed' : null },
      h('td', { class: 'center' }, h('input', {
        type: 'checkbox', class: 'checkbox', checked: p.state !== 'none', 'aria-label': `${name} proficiency`, 'data-fk': `pf-sk-${sk.id}`,
        onchange: (e) => setSkillLevel(sk.id, e.target.checked ? (p.state === 'expertise' ? 'expertise' : 'proficient') : 'none', p.rules),
      })),
      h('td', { class: 'center' }, h('input', {
        type: 'checkbox', class: 'checkbox', checked: p.state === 'expertise', 'aria-label': `${name} expertise`, 'data-fk': `pf-ex-${sk.id}`,
        onchange: (e) => setSkillLevel(sk.id, e.target.checked ? 'expertise' : (p.state === 'none' ? 'none' : 'proficient'), p.rules),
      })),
      h('td', { class: 'cell-name' }, name, h('span', { class: 'ch-prof-ab ui' }, String(sk.ability).toUpperCase())),
      h('td', { class: 'num' }, fmt(x.bonus)),
      sourceCell(p.sources, { changed, rulesText: LEVEL_NAME[p.rules] }),
      h('td', { class: 'cell-actions' }, changed || p.override != null || p.sources.some((y) => y.extra)
        ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: `Reset to rules (${LEVEL_NAME[p.rules]})`, 'data-fk': `pf-rs-${sk.id}`, onclick: () => setSkillLevel(sk.id, p.rules, p.rules) }, icon('undo'), 'Reset')
        : null));
  });
  const saveRows = ABILITIES.map((a) => {
    const p = info.saves[a.id] || { state: false, rules: false, sources: [] };
    const changed = p.state !== p.rules;
    return h('tr', { 'data-stat': `save-${a.id}`, class: changed ? 'is-changed' : null },
      h('td', { class: 'center' }, h('input', {
        type: 'checkbox', class: 'checkbox', checked: !!p.state, 'aria-label': `${a.full} saving throw proficiency`, 'data-fk': `pf-sv-${a.id}`,
        onchange: (e) => setSaveProf(a.id, e.target.checked, p.rules),
      })),
      h('td', { class: 'cell-name' }, a.full),
      h('td', { class: 'num' }, fmt(s.abilities[a.id]?.save)),
      sourceCell(p.sources, { changed, rulesText: p.rules ? 'proficient' : 'not proficient' }),
      h('td', { class: 'cell-actions' }, changed || p.override != null || p.sources.some((y) => y.extra)
        ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: `Reset to rules (${p.rules ? 'proficient' : 'not proficient'})`, 'data-fk': `pf-rsv-${a.id}`, onclick: () => setSaveProf(a.id, p.rules, p.rules) }, icon('undo'), 'Reset')
        : null));
  });
  return h('div', { class: 'stack ch-prof-tables' },
    h('div', null, h('h4', { class: 'ch-mini-head' }, 'Skills'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table table-dense ch-prof-table' },
        h('thead', null, h('tr', null, h('th', { class: 'center' }, 'Prof'), h('th', { class: 'center' }, 'Expertise'), h('th', null, 'Skill'), h('th', { class: 'num' }, 'Bonus'), h('th', null, 'Granted by'), h('th', { class: 'cell-actions' }, h('span', { class: 'sr-only' }, 'Reset')))),
        h('tbody', null, skillRows)))),
    h('div', null, h('h4', { class: 'ch-mini-head' }, 'Saving throws'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table table-dense ch-prof-table' },
        h('thead', null, h('tr', null, h('th', { class: 'center' }, 'Prof'), h('th', null, 'Saving throw'), h('th', { class: 'num' }, 'Bonus'), h('th', null, 'Granted by'), h('th', { class: 'cell-actions' }, h('span', { class: 'sr-only' }, 'Reset')))),
        h('tbody', null, saveRows)))));
}

async function resetAllProficiency() {
  const c = E.char;
  const op = c.overrides.proficiency || { skills: {}, saves: {} };
  const n = Object.keys(op.skills || {}).length + Object.keys(op.saves || {}).length
    + c.extraProficiencies.skills.length + c.extraProficiencies.expertise.length + c.extraProficiencies.saves.length;
  if (!n) { toast('Skills and saving throws already follow the rules.'); return; }
  if (!(await confirmDialog(`Reset every skill and saving throw to what the rules grant? ${n} change${n === 1 ? '' : 's'} will be undone.`, { okLabel: 'Reset to rules' }))) return;
  mutate((x) => {
    x.overrides.proficiency = { skills: {}, saves: {} };
    x.extraProficiencies.skills = []; x.extraProficiencies.expertise = []; x.extraProficiencies.saves = [];
  });
}

function profOptions(kind) {
  switch (kind) {
    case 'skills': case 'expertise': return skillList().map((x) => ({ id: x.id, name: x.name }));
    case 'saves': return ABILITIES.map((a) => ({ id: a.id, name: a.full }));
    case 'armor': return ['light', 'medium', 'heavy', 'shields'].map((id) => ({ id, name: profName('armor', id) }));
    case 'weapons': return [...['simple', 'martial', 'improvised'].map((id) => ({ id, name: profName('weapons', id) })), ...cat('weapon').map((w) => ({ id: w.id, name: w.name, entry: w }))];
    case 'tools': return toolList().map((t) => ({ id: t.id, name: t.name, meta: prettify(t.category), entry: t }));
    case 'languages': return languageList().map((l) => ({ id: l.id, name: l.name, meta: l.rare ? 'rare' : '' }));
    default: return [];
  }
}

function proficiencies({ c, s, choices }) {
  // open skill, language, tool and mastery choices are made in Species & background or Choices; ticking here overrides
  const home = (x) => choiceHome(x) === 'skills' || choiceHome(x) === 'proficiencies';
  const notice = openChoicesLine(inEditOrder(choices.filter(home), c), c, null, { box: false, go: (x) => jump(choiceSection(x, c), x.key) });
  return section('proficiencies', 'Proficiencies', {
    iconName: 'book-open', sub: 'Tick or untick any skill or saving throw, including ones your class, background, species or feats grant.', notice,
    actions: [h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: resetAllProficiency }, icon('undo'), 'Reset all to rules')],
  },
  profTables({ c, s }),
  h('h4', { class: 'ch-mini-head ch-prof-extra-head' }, 'Extra armor, weapon, tool and language proficiencies'),
  h('div', { class: 'stack' }, PROF_KINDS.map(([kind, label]) => {
      const list = c.extraProficiencies[kind] || [];
      const add = async () => {
        const opts = profOptions(kind).filter((o) => !list.includes(o.id));
        const res = await pickFromList({ title: `Add ${label.toLowerCase()}`, items: opts, multi: true, render: (o) => h('div', { class: 'picker-item-main' }, h('span', { class: 'picker-item-title' }, o.name), o.meta ? h('small', { class: 'muted' }, o.meta) : null), search: (o) => o.name, ...entryDetails() });
        if (res?.length) mutate((x) => { x.extraProficiencies[kind] = [...new Set([...(x.extraProficiencies[kind] || []), ...res.map((o) => o.id)])]; });
      };
      return h('div', { class: 'ch-prof-edit' },
        h('h4', { class: 'ch-mini-head' }, label),
        h('div', { class: 'row ch-chip-row' },
          list.map((id) => chip(profName(kind, id), { onRemove: () => mutate((x) => { x.extraProficiencies[kind] = x.extraProficiencies[kind].filter((y) => y !== id); }) })),
          h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: add }, icon('plus'), 'Add')));
    })),
    h('p', { class: 'muted ui text-sm' }, `All armor: ${(s.proficiencies.armor || []).map((x) => profName('armor', x)).join(', ') || '—'} · Languages: ${(s.languages || []).map((x) => profName('languages', x)).join(', ') || '—'}`));
}

function feats({ c, s }) {
  const add = async () => {
    const res = await openPicker('feat', { title: 'Add a feat', multi: true });
    const picked = [].concat(res || []).filter(Boolean);
    if (picked.length) mutate((x) => { picked.forEach((f) => x.feats.push({ id: f.id, from: 'extra' })); });
  };
  const granted = s.features.filter((f) => f.source === 'Feat' || f.sourceType === 'feat');
  return section('feats', 'Feats', { iconName: 'star', actions: [h('button', { class: 'btn btn-sm', type: 'button', onclick: add }, icon('plus'), 'Add feat')] },
    h('p', { class: 'muted ui text-sm' }, 'Feats from your background, species and Ability Score Improvements are chosen in Choices. Add extra feats (DM rewards, boons) here.'),
    c.feats.length ? h('ul', { class: 'ch-edit-list', role: 'list' }, c.feats.map((f, i) => {
      const id = typeof f === 'object' ? f.id : f;
      const e = findEntry('feat', id);
      return h('li', { class: 'row' },
        e ? h('button', { class: 'ch-link-btn', type: 'button', onclick: () => entryModal(e) }, e.name) : prettify(id),
        h('span', { class: 'muted ui text-xs' }, e ? entrySubtitle(e) : 'unknown feat'),
        typeof f === 'object' && f.from ? h('span', { class: 'badge' }, prettify(f.from)) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn-icon btn-sm', type: 'button', 'aria-label': `Remove ${e?.name || id}`, title: 'Remove', onclick: () => mutate((x) => { x.feats.splice(i, 1); }) }, icon('trash')));
    })) : h('p', { class: 'faint ui text-sm' }, 'No extra feats.'),
    granted.length ? h('p', { class: 'ui text-sm' }, h('strong', null, 'All feats on the sheet: '), [...new Set(granted.map((f) => f.name))].join(', ')) : null);
}

const spellsToPick = (s) => s.spellcasting.reduce((n, sc) => n + Math.max(0, (sc.cantrips || 0) - (sc.cantripCount || 0)) + Math.max(0, (sc.prepared || 0) - (sc.preparedCount || 0)), 0);

function spells({ c, s, toPick }) {
  const casters = s.spellcasting.map((x) => x.class);
  const classOpts = [{ value: '', label: '— other —' }, ...[...new Set([...casters, ...c.classes.map((r) => r.id)])].map((id) => ({ value: id, label: entryName('class', id) }))];
  const add = async () => {
    const res = await openPicker('spell', { title: 'Add spells', multi: true });
    const picked = [].concat(res || []).filter(Boolean);
    if (picked.length) mutate((x) => { picked.forEach((e) => x.spells.push({ id: e.id, class: casters[0] || null, prepared: true, always: false })); });
  };
  // each caster's counts as on the sheet's Spells tab; what is still to pick in the warning color
  const cnt = (label, k, max, verb) => (max ? h('span', { class: k < max ? 'ch-open-note' : k > max ? 'danger-text' : 'muted' },
    `${label} ${k}/${max}${k < max ? ` · ${max - k} to ${verb}` : ''}`) : null);
  const counts = s.spellcasting.filter((sc) => sc.cantrips || sc.prepared).map((sc) => h('p', { class: 'ui text-sm ch-edit-spell-counts' },
    h('strong', null, entryName('class', sc.class)), cnt('Cantrips', sc.cantripCount || 0, sc.cantrips, 'learn'), cnt('Prepared', sc.preparedCount || 0, sc.prepared, 'prepare')));
  return section('spells', 'Spells', { iconName: 'sparkle', sub: toPick ? `${toPick} to pick` : null, actions: [h('button', { class: 'btn btn-sm', type: 'button', onclick: add }, icon('plus'), 'Add spells')] },
    counts.length ? counts : null,
    c.spells.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table table-dense' },
      h('thead', null, h('tr', null, h('th', null, 'Spell'), h('th', { class: 'num' }, 'Level'), h('th', null, 'Class'), h('th', { class: 'center' }, 'Prepared'), h('th', { class: 'center' }, 'Always'), h('th', { class: 'cell-actions' }, h('span', { class: 'sr-only' }, 'Remove')))),
      h('tbody', null, c.spells.map((sp, i) => {
        const e = findEntry('spell', sp.id);
        return h('tr', null,
          h('td', { class: 'cell-name' }, e ? h('button', { class: 'ch-link-btn', type: 'button', onclick: () => entryModal(e) }, e.name) : prettify(sp.id)),
          h('td', { class: 'num' }, e ? (e.level ? String(e.level) : 'C') : '—'),
          h('td', null, select(classOpts, sp.class || '', (v) => mutate((x) => { x.spells[i].class = v || null; }), { class: 'select input-sm', 'aria-label': 'Class', 'data-fk': `e-spc-${i}` })),
          h('td', { class: 'center' }, h('input', { type: 'checkbox', class: 'checkbox', checked: !!sp.prepared, 'aria-label': 'Prepared', 'data-fk': `e-spp-${i}`, onchange: (ev) => mutate((x) => { x.spells[i].prepared = ev.target.checked; }) })),
          h('td', { class: 'center' }, h('input', { type: 'checkbox', class: 'checkbox', checked: !!sp.always, 'aria-label': 'Always prepared', 'data-fk': `e-spa-${i}`, onchange: (ev) => mutate((x) => { x.spells[i].always = ev.target.checked; }) })),
          h('td', { class: 'cell-actions' }, h('button', { class: 'btn-icon btn-sm', type: 'button', 'aria-label': `Remove ${e?.name || sp.id}`, title: 'Remove', onclick: () => mutate((x) => { const [gone] = x.spells.splice(i, 1); dropSpellFavorite(x, spellFavKey(gone), derive(x).spells); }) }, icon('trash'))));
      })))) : h('p', { class: 'faint ui text-sm' }, 'No spells recorded.'),
    h('p', { class: 'muted ui text-sm' }, 'Spells granted by features, species and feats are listed on the sheet automatically and don’t need to be added here.'));
}

function overrides({ c, s, computed }) {
  const ov = c.overrides;
  const num = (key, label, value) => field(label,
    numberInput(ov[key] ?? '', (v) => mutate((x) => { x.overrides[key] = v; }), { placeholder: String(value ?? ''), 'data-fk': `ov-${key}` }),
    `Computed: ${value ?? '—'}${ov[key] != null ? ' · overridden' : ''}`);
  return section('overrides', 'Overrides', {
    iconName: 'settings',
    sub: 'Leave blank to use the computed value.',
    actions: [h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => mutate((x) => { x.overrides = { ...blankOverrides(), proficiency: x.overrides.proficiency || { skills: {}, saves: {} } }; }), title: 'Clear the numbers below (skill and save proficiency stays as set in Proficiencies)' }, icon('undo'), 'Clear all')],
  },
  h('div', { class: 'field-grid' },
    num('ac', 'Armor Class', computed.ac.value),
    num('speed', 'Speed (ft)', computed.speed.walk),
    num('initiative', 'Initiative', computed.initiative),
    num('hpMax', 'Hit point maximum', computed.hpMax),
    num('profBonus', 'Proficiency bonus', computed.profBonus),
    num('passivePerception', 'Passive Perception', computed.passive.perception)),
  h('h4', { class: 'ch-mini-head' }, 'Ability scores (replace)'),
  h('div', { class: 'ch-mod-grid ch-mod-grid-6' }, ABILITIES.map((a) => field(a.name,
    numberInput(ov.abilities[a.id] ?? '', (v) => mutate((x) => { if (v == null) delete x.overrides.abilities[a.id]; else x.overrides.abilities[a.id] = v; }), { class: 'input input-sm', placeholder: String(computed.abilities[a.id].score), 'data-fk': `ov-ab-${a.id}` }),
    `= ${computed.abilities[a.id].score}`))),
  h('h4', { class: 'ch-mini-head' }, 'Saving throws (flat bonus)'),
  h('div', { class: 'ch-mod-grid ch-mod-grid-6' }, ABILITIES.map((a) => field(a.name,
    numberInput(ov.saves[a.id] ?? '', (v) => mutate((x) => { if (!v) delete x.overrides.saves[a.id]; else x.overrides.saves[a.id] = v; }), { class: 'input input-sm', placeholder: '0', 'data-fk': `ov-sv-${a.id}` }),
    `now ${fmt(s.abilities[a.id].save)}`))),
  h('h4', { class: 'ch-mini-head' }, 'Skills (flat bonus)'),
  h('div', { class: 'ch-mod-grid ch-mod-grid-skills' }, skillList().map((sk) => field(sk.name,
    numberInput(ov.skills[sk.id] ?? '', (v) => mutate((x) => { if (!v) delete x.overrides.skills[sk.id]; else x.overrides.skills[sk.id] = v; }), { class: 'input input-sm', placeholder: '0', 'data-fk': `ov-sk-${sk.id}` }),
    `now ${fmt(s.skills[sk.id].bonus)}`))));
}

// ---------- Advanced: special & custom abilities ----------

function advanced({ c }) {
  const fromCompendium = async () => {
    const res = await openPicker(['ability', 'feat'], { title: 'Add a special ability or feat', multi: true });
    const picked = [].concat(res || []).filter(Boolean);
    if (!picked.length) return;
    mutate((x) => {
      for (const e of picked) {
        if (e.kind === 'feat') x.feats.push({ id: e.id, from: 'extra' });
        else x.abilities.push({ ref: `ability/${e.id}` });
      }
    });
    toast(`Added ${picked.map((e) => e.name).join(', ')}.`);
  };
  const createShared = async () => {
    const saved = await openEntryEditor('ability');
    if (saved) { mutate((x) => { x.abilities.push({ ref: `ability/${saved.id}` }); }); toast(`${saved.name} saved to the library and added.`, { type: 'success' }); }
  };
  return section('advanced', 'Advanced: special abilities', {
    iconName: 'sparkle',
    actions: [
      h('button', { class: 'btn btn-sm', type: 'button', onclick: fromCompendium }, icon('compendium'), 'From compendium'),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: createShared }, icon('plus'), 'New (shared library)'),
      h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => editInline(null) }, icon('edit'), 'New (this character only)')],
  },
  h('p', { class: 'muted ui text-sm' }, 'Boons, blessings, homebrew powers and DM rewards. Modifiers (AC, speed, scores, saves, skills, attack, damage, spell DC…) are added to the sheet automatically.'),
  c.abilities.length ? h('div', { class: 'stack' }, c.abilities.map((ab, i) => {
    const refId = ab.ref ? String(ab.ref).replace(/^ability\//, '') : null;
    const base = refId ? findEntry('ability', refId) : null;
    const rec = { ...(base || {}), ...ab };
    const mods = rec.modifiers ? (modifiersSummary(rec.modifiers) || describeModifiers(rec.modifiers)) : '';
    return h('div', { class: 'ch-ability card' },
      h('div', { class: 'row' },
        h('strong', null, rec.name || prettify(refId) || 'Custom ability'),
        h('span', { class: 'badge' }, refId ? (base ? (base.origin === 'custom' ? 'library' : prettify(base.origin)) : 'missing from library') : 'this character'),
        rec.uses ? h('span', { class: 'badge' }, `${rec.uses} use${rec.uses === 1 ? '' : 's'}${rec.recharge ? ` / ${rec.recharge} rest` : ''}`) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn-icon btn-sm', type: 'button', title: 'Edit', 'aria-label': `Edit ${rec.name}`, onclick: () => (refId && base && !ab.name ? editShared(base) : editInline(i)) }, icon('edit')),
        refId && base && !ab.name ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', title: 'Copy into this character to tweak it without changing the library', onclick: () => mutate((x) => { const { id: _i, kind: _k, origin: _o, path: _p, ...rest } = base; x.abilities[i] = { ...clone(rest), ...x.abilities[i], name: base.name, ref: undefined }; delete x.abilities[i].ref; }) }, icon('copy'), 'Make local copy') : null,
        h('button', { class: 'btn-icon btn-sm', type: 'button', title: 'Remove', 'aria-label': `Remove ${rec.name}`, onclick: async () => { if (await confirmDialog(`Remove ${rec.name || 'this ability'} from ${c.name}?`, { okLabel: 'Remove', danger: true })) mutate((x) => { removeAbilityFavorites(x, i); x.abilities.splice(i, 1); }); } }, icon('trash'))),
      rec.description ? md(rec.description) : null,
      mods ? h('p', { class: 'ui text-sm accent' }, mods) : null);
  })) : h('p', { class: 'faint ui text-sm' }, 'No special abilities yet.'));
}

async function editShared(entry) {
  const saved = await openEntryEditor('ability', entry);
  if (saved) { toast(`${saved.name} updated in the library.`); render(); }
}

function editInline(index) {
  const existing = index == null ? null : E.char.abilities[index];
  const draft = clone(existing) || { name: '', description: '', uses: null, recharge: '', modifiers: {} };
  delete draft.ref;
  const desc = markdownEditor({ value: draft.description || '', rows: 5, onInput: (v) => { draft.description = v; } });
  const mods = modifiersEditor(draft.modifiers || {}, (m) => { draft.modifiers = m; });
  const nameIn = input({ value: draft.name || '', placeholder: 'e.g. Stoneborn Grit', autofocus: true });
  openModal({
    title: existing ? `Edit ${existing.name || 'ability'}` : 'New special ability',
    wide: true,
    body: h('div', { class: 'stack' },
      field('Name', nameIn),
      field('Description', desc, 'Markdown; [[links]] work.'),
      h('div', { class: 'field-grid' },
        field('Uses', numberInput(draft.uses ?? '', (v) => { draft.uses = v; }, { min: 0, placeholder: 'unlimited' })),
        field('Recharge', select([{ value: '', label: '—' }, { value: 'short', label: 'Short or long rest' }, { value: 'long', label: 'Long rest' }], draft.recharge || '', (v) => { draft.recharge = v; }))),
      field('Smart tags', h('div', { class: 'row ch-chip-row' }, SMART_TAGS.map((t) => {
        const on = () => normSmartTags(draft.tags).includes(t.id);
        const b = h('button', {
          class: ['chip', on() && 'is-active'], type: 'button', 'aria-pressed': String(on()), title: t.hint,
          onclick: () => { const cur = normSmartTags(draft.tags); draft.tags = on() ? cur.filter((x) => x !== t.id) : [...cur, t.id]; b.classList.toggle('is-active', on()); b.setAttribute('aria-pressed', String(on())); },
        }, t.label);
        return b;
      })), 'Optional: where this shows in Features → Smart (it is also tagged from its text and modifiers).'),
      h('h3', { class: 'ch-mini-head' }, 'Modifiers'), mods,
      h('label', { class: 'checkbox' }, h('input', { type: 'checkbox', id: 'ch-ab-share' }), h('span', null, 'Also save to the shared library (Compendium → Abilities)'))),
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      {
        label: 'Save', kind: 'primary',
        onClick: (m) => {
          const name = nameIn.value.trim();
          if (!name) { toast('Give the ability a name.', { type: 'error' }); return false; }
          const rec = { name, description: draft.description || '', uses: draft.uses || null, recharge: draft.recharge || null, modifiers: cleanModifiers(draft.modifiers) };
          if (!rec.uses) delete rec.uses;
          if (!rec.recharge) delete rec.recharge;
          if (!Object.keys(rec.modifiers).length) delete rec.modifiers;
          const tags = normSmartTags(draft.tags);
          if (tags.length) rec.tags = tags;
          const share = m.el.querySelector('#ch-ab-share')?.checked;
          if (share) {
            const saved = saveCustom('ability', rec);
            mutate((x) => { if (index == null) x.abilities.push({ ref: `ability/${saved.id}` }); else x.abilities[index] = { ref: `ability/${saved.id}` }; });
            toast(`${name} saved to the library.`, { type: 'success' });
            return true;
          }
          mutate((x) => { if (index == null) x.abilities.push(rec); else x.abilities[index] = rec; });
          return true;
        },
      },
    ],
  });
}

// ---------- details & danger ----------

function details({ c }) {
  const short = DETAIL_FIELDS.filter((f) => !f.long);
  const long = DETAIL_FIELDS.filter((f) => f.long);
  return section('details', 'Details & story', { iconName: 'journal' },
    h('div', { class: 'field-grid' }, short.map((f) => field(f.label, f.type === 'alignment'
      ? select([{ value: '', label: '—' }, ...(R().alignments || []).map((a) => ({ value: a.id, label: a.name }))], c.details[f.key], (v) => mutate((x) => { x.details[f.key] = v; }), { 'data-fk': `ed-${f.key}` })
      : input({ value: c.details[f.key] || '', 'data-fk': `ed-${f.key}`, onchange: (e) => mutate((x) => { x.details[f.key] = e.target.value; }, { redraw: false }) }), f.hint))),
    [...long, { key: 'notes', label: 'Notes', long: true }].map((f) => field(f.label, markdownEditor({ value: c.details[f.key] || '', rows: 3, onInput: (v) => { E.char.details[f.key] = v; persist(E.char); } }), f.hint)));
}

function danger({ c }) {
  return section('danger', 'Duplicate or delete', { iconName: 'warning' },
    h('div', { class: 'row' },
      h('button', {
        class: 'btn', type: 'button',
        onclick: () => {
          const copy = normalize(clone(E.char));
          copy.name = `${E.char.name || 'Character'} (copy)`;
          copy.id = uid(copy.name);
          copy.created = new Date().toISOString();
          copy.deceased = false; copy.deceasedOn = null; // a copy is a new sheet: alive (only the DM could undo a death)
          persist(copy, { now: true });
          toast(`Created ${copy.name}.`);
          saveSoon(`new character “${copy.name}”`);
          navigate(href(VIEW, copy.id));
        },
      }, icon('copy'), 'Duplicate'),
      h('button', {
        class: 'btn btn-danger', type: 'button',
        onclick: async () => {
          if (!(await deleteWithWarning(c))) return;
          E.char = null; E.id = null;
          toast(`${c.name || 'Character'} moved to Recently deleted.`);
          navigate(href(VIEW));
        },
      }, icon('trash'), 'Delete character')));
}
