// Small shared UI pieces for the Characters tab: pips, steppers, stat boxes, sections,
// portraits, markdown blocks, focus-preserving re-render and the modifiers editor.
import { h, clear } from '../../core/dom.js';
import { icon, openModal, numberInput, input, select, toast } from '../../core/ui.js';
import { renderInto, renderInline } from '../../core/markdown.js';
import { store } from '../../core/store.js';
import { fmtMod, clone, slugify } from '../../core/util.js';
import { saveSoon, majorSaveOn } from '../../core/saving.js';
import { ABILITIES, PORTRAIT_DIR, DEFAULT_ACCENT, initials, shortId, pathOf, prettify } from './data.js';
import { renderEntry, skillList, damageTypes } from './bridge.js';

export const fmt = (n) => fmtMod(Number(n) || 0);
export const rollDie = (sides) => 1 + Math.floor(Math.random() * Math.max(1, Number(sides) || 1));

/**
 * Re-render `root` with `build()` while keeping scroll position and the focused control
 * (controls carry data-fk="stable-key").
 */
export function rerender(root, build) {
  const scroller = root.closest('.view');
  const top = scroller ? scroller.scrollTop : null;
  const a = document.activeElement;
  const fk = a && root.contains(a) ? a.dataset?.fk : null;
  let sel = null;
  if (fk && typeof a.selectionStart === 'number') { try { sel = [a.selectionStart, a.selectionEnd]; } catch { sel = null; } }
  build();
  if (scroller && top != null) scroller.scrollTop = top;
  if (fk) {
    const el = root.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel && el.setSelectionRange) { try { el.setSelectionRange(sel[0], sel[1]); } catch { /* number inputs */ } }
    }
  }
}

/**
 * Row of toggleable pips. 'used' (slots, hit dice, feature uses): what is left is solid on the left and what is spent
 * hollow on the right; a click on a solid pip spends one (the last solid one empties), on a hollow one gets one back.
 * 'mark' (exhaustion) fills from the left: clicking pip i sets the count to i (if it was marked) or i+1.
 */
export function pips({ max, used = 0, onChange, label = '', kind = 'used', fk }) {
  const n = Math.max(0, Number(max) || 0);
  const u = Math.min(n, Math.max(0, Number(used) || 0));
  const spend = kind === 'used';
  const wrap = h('span', { class: ['ch-pips', `ch-pips-${kind}`], role: 'group', 'aria-label': `${label} ${u} of ${n} ${spend ? 'used' : 'marked'}` });
  for (let i = 0; i < n; i++) {
    const on = spend ? i >= n - u : i < u;
    wrap.append(h('button', {
      type: 'button', class: ['ch-pip', on && 'is-on'], 'aria-pressed': on ? 'true' : 'false',
      'data-fk': fk ? `${fk}:${i}` : null,
      title: spend ? `${label}: ${on ? 'get one back' : 'use one'}`.trim() : `${label} ${i + 1}`.trim(),
      onclick: () => onChange?.(spend ? u + (on ? -1 : 1) : on ? i : i + 1),
    }));
  }
  return wrap;
}

/** Number with −/+ buttons. */
export function stepper(value, onChange, { min = -Infinity, max = Infinity, step = 1, fk, label = '', width } = {}) {
  const v = Number(value) || 0;
  const set = (n) => onChange?.(Math.min(max, Math.max(min, n)));
  const box = numberInput(v, (n) => set(n ?? 0), { class: 'input input-sm ch-step-input', min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null, step, 'data-fk': fk, 'aria-label': label, style: width ? { width } : null });
  return h('span', { class: 'ch-stepper' },
    h('button', { class: 'btn-icon btn-sm', type: 'button', 'aria-label': `Decrease ${label}`, disabled: v <= min, onclick: () => set(v - step), 'data-fk': fk ? `${fk}:-` : null }, icon('minus')),
    box,
    h('button', { class: 'btn-icon btn-sm', type: 'button', 'aria-label': `Increase ${label}`, disabled: v >= max, onclick: () => set(v + step), 'data-fk': fk ? `${fk}:+` : null }, icon('plus')));
}

/**
 * A count typed or stepped by one with arrow buttons (down | number | up), kept to min…max; `total` adds "/ total"
 * outside the box (Hit Dice left of 11). The browser's own spin buttons are hidden (characters.css .ch-cnt).
 */
export function counter(value, onChange, { min = 0, max = Infinity, fk, label = '', total = null } = {}) {
  const clamp = (n) => Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));
  const v = clamp(value);
  const box = numberInput(v, (n) => onChange?.(n == null ? v : clamp(n)), {
    class: 'input input-sm ch-cnt-input', min, max: Number.isFinite(max) ? max : null, step: 1, 'data-fk': fk, 'aria-label': label,
  });
  return h('span', { class: 'ch-cnt' },
    h('button', { class: 'btn-icon btn-sm ch-cnt-btn', type: 'button', 'aria-label': `Decrease ${label}`, disabled: v <= min, onclick: () => onChange?.(clamp(v - 1)), 'data-fk': fk ? `${fk}:-` : null }, icon('chevron-down')),
    box,
    h('button', { class: 'btn-icon btn-sm ch-cnt-btn', type: 'button', 'aria-label': `Increase ${label}`, disabled: v >= max, onclick: () => onChange?.(clamp(v + 1)), 'data-fk': fk ? `${fk}:+` : null }, icon('chevron-up')),
    total != null ? h('span', { class: 'ch-cnt-total num', 'aria-hidden': 'true' }, `/ ${total}`) : null);
}

/** Big stat box (AC, Initiative…). */
export function statBox({ label, value, sub, stat, title, onClick, className }) {
  const tag = onClick ? 'button' : 'div';
  return h(tag, {
    class: ['ch-stat', onClick && 'is-interactive', className], 'data-stat': stat || null, title: title || null,
    type: onClick ? 'button' : null, onclick: onClick || null,
  },
  h('span', { class: 'ch-stat-label' }, label),
  h('span', { class: 'ch-stat-value num' }, value),
  sub ? h('span', { class: 'ch-stat-sub' }, sub) : null);
}

// ---------- debuffed values (sheet.adjust) ----------

const fmtAdj = (v, format) => (v == null || v === '' ? '—' : format === 'mod' ? fmt(v) : format === 'ft' ? `${v} ft` : String(v));
const fmtDelta = (n, format) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}${format === 'ft' ? ' ft' : ''}`;
const adjCard = { el: null, target: null, wired: false };
const overlayRoot = () => document.querySelector('body > #overlays') || document.body;

function adjBody(a) {
  const changed = a.value !== a.base;
  return [
    h('div', { class: 'ch-adj-title' }, a.label),
    changed ? h('div', { class: 'ch-adj-was' }, 'Normally ', h('strong', { class: 'num' }, fmtAdj(a.base, a.format)), ', now ', h('strong', { class: 'num ch-adj-now' }, fmtAdj(a.value, a.format))) : null,
    h('ul', { class: 'ch-adj-reasons', role: 'list' }, a.reasons.map((r) => h('li', null,
      h('span', { class: 'ch-adj-why' }, r.label),
      r.amount ? h('span', { class: 'num ch-adj-amt' }, fmtDelta(r.amount, a.format === 'text' ? 'mod' : a.format)) : null,
      r.note ? h('span', { class: 'ch-adj-note' }, r.note) : null))),
  ];
}

function hideAdj(el) {
  if (el && adjCard.target !== el) return;
  adjCard.target = null;
  if (adjCard.el) adjCard.el.hidden = true;
}

/**
 * Card of a bonus term (attack.extras, or the damage's ability modifier): what it is, where it comes from, when it
 * applies, whether it is in the roll; then where it lives on the sheet ("Click: see Dueling in Features & traits"; on
 * touch a button, since the tap opened the card).
 */
function tipBody(x, el) {
  const what = `${x.text}${x.type ? ` ${prettify(x.type)}` : ''}`;
  const go = canGo(el) ? el._go : null;
  return [
    h('div', { class: 'ch-adj-title' }, x.label, ' ', h('span', { class: ['num', 'ch-tip-amt', x.base && 'is-base'] }, what)),
    x.source ? h('div', { class: 'ch-tip-src' }, x.source) : null,
    x.when ? h('div', { class: 'ch-tip-when' }, x.when) : null,
    h('div', { class: 'ch-tip-foot' }, x.miss ? 'Dealt when the attack misses.' : x.cond ? 'Not in the damage roll: add it when it applies.' : x.note || 'Included in the damage roll.'),
    go ? (adjCard.via === 'touch'
      ? h('button', { class: 'btn btn-sm ch-tip-go', type: 'button', onclick: () => { hideAdj(); go.run(); } }, `See ${go.label}`, icon('chevron-right', 14))
      : h('div', { class: 'ch-tip-go' }, `${adjCard.via === 'focus' ? 'Enter' : 'Click'}: see ${go.label}`)) : null,
  ];
}

/** A term can take you to its source unless it sits in a roll button or link (there a click rolls / follows that). */
const canGo = (el) => !!el?._go && !el.parentElement?.closest('button, a');

function showAdj(el, via = 'pointer') {
  const a = el?._adj;
  if (!(a || el?._tip) || !el.isConnected) return;
  adjCard.via = via;
  if (!adjCard.el || !adjCard.el.isConnected) adjCard.el = overlayRoot().appendChild(h('div', { class: 'ch-adj-card', role: 'tooltip', hidden: true }));
  const card = adjCard.el;
  card.replaceChildren(...(el._tip ? tipBody(el._tip, el) : adjBody(a)).filter(Boolean));
  card.hidden = false;
  adjCard.target = el;
  const r = el.getBoundingClientRect();
  const w = card.offsetWidth;
  const ht = card.offsetHeight;
  const pad = 8;
  let top = r.bottom + 6;
  if (top + ht > window.innerHeight - pad) top = Math.max(pad, r.top - ht - 6);
  const left = Math.min(Math.max(pad, r.left + r.width / 2 - w / 2), window.innerWidth - w - pad);
  card.style.top = `${Math.round(top)}px`;
  card.style.left = `${Math.round(Math.max(pad, left))}px`;
}

function wireAdj() {
  if (adjCard.wired) return;
  adjCard.wired = true;
  // Keyboard: focusing the value (or the roll button around it) shows the card.
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!(t instanceof Element) || !t.matches(':focus-visible')) return;
    const el = t.closest('.ch-adj, .ch-buff') || t.querySelector?.('.ch-adj, .ch-buff');
    if (el) showAdj(el, 'focus');
  });
  document.addEventListener('focusout', (e) => { if (adjCard.target && e.target instanceof Element && (e.target === adjCard.target || e.target.contains(adjCard.target))) hideAdj(); });
  document.addEventListener('pointerdown', (e) => { if (adjCard.target && !adjCard.target.contains(e.target) && !adjCard.el?.contains(e.target)) hideAdj(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideAdj(); });
  // A card opened from the keyboard follows its value while the view scrolls (Tab scrolls it into view); others close.
  let raf = 0;
  window.addEventListener('scroll', () => {
    if (adjCard.via !== 'focus' || !adjCard.target) { hideAdj(); return; }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (adjCard.target) showAdj(adjCard.target, 'focus'); });
  }, { capture: true, passive: true });
  window.addEventListener('resize', () => hideAdj(), { passive: true });
}

/**
 * A displayed stat that debuffs may have changed. key: a `sheet.adjust` key ('ac', 'skill:stealth', 'spellAttack:wizard', …);
 * text: the already-formatted value. Lowered values get `.ch-adj.is-debuff` (debuff color), note-only debuffs
 * (Disadvantage, auto-fail…) `.is-noted` with a small marker; both show a card with the normal value and every reason
 * while hovered or focused (tap toggles it on touch).
 */
export function adjustedValue(sheet, key, text, { className } = {}) {
  const a = sheet?.adjust?.[key];
  if (!a || !a.reasons?.length) return h('span', { class: ['num', className] }, String(text));
  const changed = a.value !== a.base;
  const said = a.reasons.map((r) => `${r.label}${r.amount ? ` ${fmtDelta(r.amount, a.format === 'text' ? 'mod' : a.format)}` : ''}${r.note ? `: ${r.note}` : ''}`).join('; ');
  const el = h('span', { class: ['num', 'ch-adj', changed ? 'is-debuff' : 'is-noted', className], 'data-adj': key, tabindex: '0' },
    String(text),
    changed ? null : h('span', { class: 'ch-adj-mark', 'aria-hidden': 'true' }),
    h('span', { class: 'sr-only' }, changed ? ` (normally ${fmtAdj(a.base, a.format)}: ${said})` : ` (${said})`));
  el._adj = a;
  return wireCard(el);
}

/** Hover / focus / tap behavior of a value with a card (debuffed value, bonus term). */
function wireCard(el) {
  wireAdj();
  el.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') showAdj(el); });
  el.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hideAdj(el); });
  el.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') { if (adjCard.target === el) hideAdj(); else showAdj(el, 'touch'); } });
  queueMicrotask(() => {
    // Inside a roll button the button takes the focus; a stray card from a re-render is dropped.
    if (el.parentElement?.closest('button, a, [tabindex]')) el.removeAttribute('tabindex');
    else if (canGo(el)) el.setAttribute('role', 'button');
    if (adjCard.target && !adjCard.target.isConnected) hideAdj();
  });
  return el;
}

/**
 * A bonus added to a stat by a feature, feat, trait, mastery or item (an `attack.extras` entry {key, label, source,
 * text, type, cond, when, note}): drawn in the bonus color (`.ch-buff`; `.is-cond` = only sometimes, not in the roll;
 * `x.base`: the damage's own ability modifier, `.is-base`, in the text color), with a card naming what grants it while
 * hovered or focused (tap on touch). named: the label follows the number. go {label, run}: a click (Enter) on it goes
 * to its source on the sheet; on touch the tap opens the card and its "See …" button goes.
 */
export function bonusTerm(x, { named = false, className, go = null } = {}) {
  const what = `${x.text}${x.type ? ` ${prettify(x.type)}` : ''}`;
  const el = h('span', { class: ['ch-buff', x.cond && 'is-cond', x.base && 'is-base', go && 'can-go', className], tabindex: '0', 'data-buff': x.key },
    what, named ? h('span', { class: 'ch-buff-name' }, ` ${x.label}`) : null,
    h('span', { class: 'sr-only' }, ` (${named ? '' : `${x.label}, `}${x.source || ''}${x.cond ? '; when it applies' : ''})`));
  el._tip = x;
  if (go) {
    el._go = go;
    el.addEventListener('pointerdown', (e) => { el._pointer = e.pointerType; });
    const follow = (e) => { e.preventDefault(); e.stopPropagation(); hideAdj(); go.run(); };
    // touch: the tap opens the card (wireCard), whose button goes
    el.addEventListener('click', (e) => { if (canGo(el) && el._pointer !== 'touch') follow(e); });
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && canGo(el)) follow(e); });
  }
  return wireCard(el);
}

// ---------- highlight color & proficiency marks ----------

export const accentOf = (char) => (/^#[0-9a-f]{6}$/i.test(char?.style?.accent || '') ? char.style.accent.toLowerCase() : DEFAULT_ACCENT);

function luminance(hex) {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** 'light' | 'dark': the ink (tokens --pin-glyph / --pin-ink, same in both themes) with more contrast on the color. */
export function accentInk(hex) {
  const L = luminance(/^#[0-9a-f]{6}$/i.test(hex || '') ? hex : DEFAULT_ACCENT);
  const light = (0.955 + 0.05) / (L + 0.05); // --pin-glyph #fffaf0
  const dark = (L + 0.05) / (0.0108 + 0.05); // --pin-ink #1f1a14
  return light >= dark ? 'light' : 'dark';
}

/** Attributes carrying a character's highlight color (`--ch-hl` + data-hl-ink) for a container. */
export function accentAttrs(char) {
  const hex = accentOf(char); // validated #rrggbb, safe in a style string (h() can't set custom properties from an object)
  return { style: `--ch-hl: ${hex}`, 'data-hl-ink': accentInk(hex) };
}

const PROF_TEXT = { none: 'Not proficient', proficient: 'Proficient', expertise: 'Expertise', half: 'Half proficiency (Jack of All Trades)' };

/** Display-only proficiency mark: level 'none' | 'proficient' | 'expertise' | 'half'. */
export function profMark(level, { title } = {}) {
  const lv = PROF_TEXT[level] ? level : 'none';
  return h('span', { class: ['ch-pmark', `is-${lv}`], role: 'img', 'aria-label': PROF_TEXT[lv], title: title || PROF_TEXT[lv] });
}

/** Section panel with a heading row. attrs: extra attributes for the <section> (style, data-*). */
/** A panel section; `notice` (optional) sits between the head and the body, and shows even when the body is folded. */
export function section(id, title, { iconName, actions = [], className, sub, attrs, notice } = {}, ...body) {
  return h('section', { ...(attrs || {}), class: ['panel', 'ch-sec', className], 'data-sec': id, id: `ch-sec-${id}`, 'aria-labelledby': `ch-h-${id}` },
    h('header', { class: 'panel-head ch-sec-head' },
      iconName ? icon(iconName) : null,
      h('h2', { class: 'ch-sec-title', id: `ch-h-${id}` }, title),
      sub ? h('span', { class: 'ch-sec-sub muted' }, sub) : null,
      h('span', { class: 'spacer' }),
      actions),
    notice || null,
    h('div', { class: 'panel-body ch-sec-body' }, body));
}

/** Rendered markdown block (links become hyperlinks). */
export function md(src, { empty = '', className } = {}) {
  const el = h('div', { class: ['prose', 'ch-md', className] });
  if (String(src || '').trim()) renderInto(el, src);
  else if (empty) el.append(h('p', { class: 'muted ch-empty-line' }, empty));
  return el;
}

/** Inline markdown in a span (short fields such as Location may contain [[links]]). */
export function mdInline(src, { empty = '—' } = {}) {
  const el = h('span', { class: 'ch-md-inline' });
  if (String(src || '').trim()) el.innerHTML = renderInline(src);
  else el.append(h('span', { class: 'faint' }, empty));
  return el;
}

/** Portrait image (repo path or URL) or a crest with initials. */
export function portrait(char, { size = 'md' } = {}) {
  const box = h('div', { class: ['ch-portrait', `ch-portrait-${size}`], 'aria-hidden': 'true' },
    h('span', { class: 'ch-crest' }, initials(char?.name)));
  const src = char?.portrait;
  if (src) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', onerror: () => img.remove() });
    if (/^(https?:|data:)/.test(src)) { img.src = src; box.append(img); }
    else store.fileUrl(src).then((url) => { if (url) { img.src = url; box.append(img); } }).catch(() => {});
  }
  return box;
}

/** Portrait picker: URL or upload (stored in the repo under content/characters/portraits/). */
export function portraitField(char, onChange) {
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > 3 * 1024 * 1024) { toast('That image is over 3 MB; please use a smaller one.', { type: 'error' }); return; }
    const ext = (f.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const path = `${PORTRAIT_DIR}/${slugify(char.name || 'portrait')}-${shortId()}.${ext}`;
    try { await store.putBinary(path, f); } catch (e) { toast(`Could not store the image: ${e.message}`, { type: 'error' }); return; }
    // A saved sheet commits the upload right away; in the builder it goes with the new character when it is created.
    const live = !!char.id && store.has(pathOf(char.id));
    onChange(path);
    if (live) saveSoon(`portrait for ${char.name || char.id}`);
    toast(majorSaveOn() ? (live ? 'Portrait added.' : 'Portrait added. It is saved with the new character.') : 'Portrait added. It is uploaded with your next Save.');
  });
  const isUrl = /^https?:/.test(char.portrait || '');
  return h('div', { class: 'ch-portrait-field' },
    portrait(char, { size: 'lg' }),
    h('div', { class: 'stack stack-sm' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Portrait'),
        input({ value: isUrl ? char.portrait : '', placeholder: 'Paste an image URL (https://…)', 'data-fk': 'portrait-url', onchange: (e) => onChange(e.target.value.trim() || null) })),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => file.click() }, icon('upload'), 'Upload image'),
        char.portrait ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => onChange(null) }, icon('trash'), 'Remove') : null,
        char.portrait && !isUrl ? h('span', { class: 'muted ui text-xs' }, char.portrait.split('/').pop()) : null),
      file));
}

// ---------- small action menu (the sheet header's "More") ----------

let menuOpen = null;
/**
 * A "More" button (⋯) that opens a short menu of actions under it. items: [{label, hint?, icon? (name or node), onSelect(anchor),
 * disabled?, fk?}] or a function returning them (read each time it opens). Arrow keys / Home / End move, Enter or a
 * click runs an item, Esc / Tab / a click elsewhere / scrolling closes it (Esc puts the focus back on the button).
 */
export function moreMenu(items, { label = 'More', className = '', fk = 'more' } = {}) {
  const btn = h('button', {
    class: ['btn', 'btn-sm', 'ch-more-btn', className], type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    'aria-label': label, title: label, 'data-fk': fk,
    onclick: () => (menuOpen?.anchor === btn ? menuOpen.close() : openMenu(btn, typeof items === 'function' ? items() : items)),
  }, icon('more'));
  return btn;
}

function openMenu(anchor, items) {
  menuOpen?.close();
  const list = [].concat(items || []).filter(Boolean);
  const buttons = list.map((it) => h('button', {
    type: 'button', role: 'menuitem', class: 'ch-menu-item', disabled: !!it.disabled, tabindex: -1, 'data-fk': it.fk || null,
    onclick: () => { close(false); it.onSelect?.(anchor); },
  }, typeof it.icon === 'string' ? icon(it.icon) : it.icon || null,
  h('span', { class: 'ch-menu-text' }, h('span', { class: 'ch-menu-label' }, it.label), it.hint ? h('span', { class: 'ch-menu-hint' }, it.hint) : null)));
  const el = h('div', { class: 'ch-menu', role: 'menu', 'aria-label': anchor.getAttribute('aria-label') || 'More' }, buttons);
  (document.querySelector('body > #overlays') || document.body).append(el);
  anchor.setAttribute('aria-expanded', 'true');
  const place = () => {
    const a = anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    let top = a.bottom + 4;
    if (top + r.height > innerHeight - 8) top = Math.max(8, a.top - r.height - 4);
    el.style.left = `${Math.round(Math.max(8, Math.min(a.right - r.width, innerWidth - r.width - 8)))}px`;
    el.style.top = `${Math.round(top)}px`;
  };
  place();
  const live = () => buttons.filter((b) => !b.disabled);
  const move = (d) => {
    const l = live();
    if (!l.length) return;
    const i = l.indexOf(document.activeElement);
    l[d === 'first' ? 0 : d === 'last' ? l.length - 1 : (i + d + l.length) % l.length].focus();
  };
  move('first');
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); move('first'); }
    else if (e.key === 'End') { e.preventDefault(); move('last'); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(false); };
  const onScroll = (e) => { if (!el.contains(e.target)) close(false); };
  el.addEventListener('keydown', onKey);
  setTimeout(() => {
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
  }, 0);
  let closed = false;
  function close(restore) {
    if (closed) return;
    closed = true;
    el.remove();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', place);
    anchor.setAttribute('aria-expanded', 'false');
    if (menuOpen?.el === el) menuOpen = null;
    if (restore && anchor.isConnected) anchor.focus();
  }
  menuOpen = { el, anchor, close: () => close(false) };
  return menuOpen;
}

/** Modal showing a compendium entry. */
export function entryModal(entry, { title, actions = [] } = {}) {
  if (!entry) return null;
  return openModal({ title: title || entry.name, wide: true, body: renderEntry(entry), actions: [...actions, { label: 'Close', kind: 'ghost' }] });
}

/** pickFromList options giving rows that carry a compendium entry (get(row), default row.entry) a Details button. */
export function entryDetails(get = (o) => o?.entry) {
  return { details: (o) => renderEntry(get(o)), hasDetails: (o) => !!get(o) };
}

export function chip(label, { onRemove, title, active, onClick, className } = {}) {
  const tag = onClick ? 'button' : 'span';
  return h(tag, { class: ['chip', active && 'is-active', className], type: onClick ? 'button' : null, title: title || null, onclick: onClick || null, 'aria-pressed': onClick ? String(!!active) : null },
    label,
    onRemove ? h('button', { class: 'chip-x', type: 'button', 'aria-label': `Remove ${label}`, onclick: (e) => { e.stopPropagation(); onRemove(); } }, icon('close')) : null);
}

/** Hit point bar: its width clamps at 0 % (current hit points may be below 0, engine-hp.js); the number is the caller's. */
export function hpBar(current, max, temp = 0) {
  const m = Math.max(1, Number(max) || 0);
  const n = Number(current) || 0;
  const c = Math.max(0, Math.min(m, n));
  const pct = Math.round((c / m) * 100);
  const tpct = Math.min(100 - pct, Math.round(((Number(temp) || 0) / m) * 100));
  const state = pct <= 25 ? 'is-low' : pct <= 50 ? 'is-mid' : '';
  return h('div', {
    class: ['ch-hpbar', state], role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': m, 'aria-valuenow': c, 'aria-label': 'Hit points',
    'aria-valuetext': n < 0 ? `−${-n} of ${m}` : null,
  },
    h('span', { class: 'ch-hpbar-fill', style: { width: `${pct}%` } }),
    tpct > 0 ? h('span', { class: 'ch-hpbar-temp', style: { width: `${tpct}%` } }) : null);
}

export function loading(text = 'Consulting the rules…') {
  return h('div', { class: 'ch-loading' }, h('span', { class: 'spinner' }), h('span', null, text));
}

// ---------- modifiers editor (custom abilities / overrides) ----------

const MOD_FIELDS = [
  ['ac', 'AC'], ['speed', 'Speed (ft)'], ['initiative', 'Initiative'], ['hpPerLevel', 'HP per level'], ['hpMax', 'HP max'],
  ['profBonus', 'Proficiency bonus'], ['attack', 'Attack rolls'], ['damage', 'Weapon damage'], ['spellDc', 'Spell save DC'], ['spellAttack', 'Spell attack'],
];

export function cleanModifiers(m) {
  const out = {};
  for (const [k] of MOD_FIELDS) if (Number(m?.[k])) out[k] = Number(m[k]);
  for (const k of ['abilities', 'saves', 'skills']) {
    const o = Object.fromEntries(Object.entries(m?.[k] || {}).filter(([, v]) => Number(v)).map(([a, v]) => [a, Number(v)]));
    if (Object.keys(o).length) out[k] = o;
  }
  if (m?.resistances?.length) out.resistances = [...new Set(m.resistances)];
  if (String(m?.senses || '').trim()) out.senses = String(m.senses).trim();
  return out;
}

/** Additive modifiers form: {ac, speed, …, abilities:{str}, saves:{all|str}, skills:{all|stealth}, resistances:[], senses} */
export function modifiersEditor(mods, onChange) {
  const m = clone(mods) || {};
  m.abilities = m.abilities || {}; m.saves = m.saves || {}; m.skills = m.skills || {}; m.resistances = m.resistances || [];
  const fire = () => onChange?.(cleanModifiers(m));
  const num = (obj, key, label) => h('label', { class: 'field ch-mod-field' }, h('span', { class: 'field-label' }, label),
    numberInput(obj[key] ?? '', (v) => { if (v == null || v === 0) delete obj[key]; else obj[key] = v; fire(); }, { class: 'input input-sm', placeholder: '0', step: 1 }));
  const skillsBox = h('div', { class: 'stack stack-sm' });
  const drawSkills = () => {
    clear(skillsBox);
    const rows = Object.entries(m.skills);
    rows.forEach(([sk, v]) => skillsBox.append(h('div', { class: 'row row-nowrap' },
      select([{ value: 'all', label: 'All skills' }, ...skillList().map((s) => ({ value: s.id, label: s.name }))], sk, (nv) => {
        const val = m.skills[sk]; delete m.skills[sk]; m.skills[nv] = val; drawSkills(); fire();
      }, { class: 'select input-sm' }),
      numberInput(v, (n) => { m.skills[sk] = n || 0; fire(); }, { class: 'input input-sm ch-w-num', step: 1 }),
      h('button', { class: 'btn-icon btn-sm', type: 'button', 'aria-label': 'Remove', onclick: () => { delete m.skills[sk]; drawSkills(); fire(); } }, icon('trash')))));
    skillsBox.append(h('button', {
      class: 'btn btn-sm btn-ghost', type: 'button',
      onclick: () => { const free = skillList().find((s) => !(s.id in m.skills)); m.skills[free ? free.id : 'all'] = 1; drawSkills(); fire(); },
    }, icon('plus'), 'Skill bonus'));
  };
  drawSkills();
  const resist = h('div', { class: 'row ch-chip-row' }, damageTypes().map((d) => {
    const b = h('button', {
      class: ['chip', m.resistances.includes(d.id) && 'is-active'], type: 'button', 'aria-pressed': String(m.resistances.includes(d.id)),
      onclick: () => {
        const on = m.resistances.includes(d.id);
        m.resistances = on ? m.resistances.filter((x) => x !== d.id) : [...m.resistances, d.id];
        b.classList.toggle('is-active', !on); b.setAttribute('aria-pressed', String(!on)); fire();
      },
    }, d.name);
    return b;
  }));
  return h('div', { class: 'ch-mods stack' },
    h('div', { class: 'ch-mod-grid' }, MOD_FIELDS.map(([k, l]) => num(m, k, l))),
    h('div', null, h('h4', { class: 'ch-mini-head' }, 'Ability scores'), h('div', { class: 'ch-mod-grid ch-mod-grid-6' }, ABILITIES.map((a) => num(m.abilities, a.id, a.name)))),
    h('div', null, h('h4', { class: 'ch-mini-head' }, 'Saving throws'), h('div', { class: 'ch-mod-grid ch-mod-grid-7' }, [num(m.saves, 'all', 'All'), ...ABILITIES.map((a) => num(m.saves, a.id, a.name))])),
    h('div', null, h('h4', { class: 'ch-mini-head' }, 'Skills'), skillsBox),
    damageTypes().length ? h('div', null, h('h4', { class: 'ch-mini-head' }, 'Resistances'), resist) : null,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Senses'), input({ value: m.senses || '', placeholder: 'e.g. Darkvision 60 ft.', onchange: (e) => { m.senses = e.target.value; fire(); } })));
}
