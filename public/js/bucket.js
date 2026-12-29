// Bucket list tab: a wall of photo cards. Tapping one opens the plan its owner wrote for getting there.
import * as store from './store.js';
import { ui } from './context.js';
import { fmtDate } from './date.js';
import { confirmDialog, esc, icon, openModal, toast } from './ui.js';

const MAX_SIDE = 1600; // photos are resized on the device before upload
const FALLBACK_SIDE = 720; // smaller copy kept inline when the server can't take the upload

// ---------- photos ----------
async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
function draw(img, side) {
  const w = img.width;
  const h = img.height;
  const k = Math.min(1, side / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (canvas, q) => new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', q));

/** Resize a picked photo and store it. Resolves to the URL to save on the item. */
async function preparePhoto(file) {
  const img = await decode(file);
  const blob = await toBlob(draw(img, MAX_SIDE), 0.84);
  try {
    const r = await fetch('/api/photos', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    const j = await r.json();
    if (r.ok && j.ok && j.url) return j.url;
    throw new Error(j?.error?.message || 'upload failed');
  } catch {
    // Offline or no server: keep a smaller copy inside the item itself.
    return draw(img, FALLBACK_SIDE).toDataURL('image/jpeg', 0.72);
  }
}

// ---------- tab ----------
const photoStyle = (b) => (b.photo ? ` style="background-image:url('${esc(b.photo)}')"` : '');

function card(b) {
  return `<li><button type="button" class="bk-card ${b.photo ? '' : 'no-photo'} ${b.done ? 'is-done' : ''}" data-bk-open="${b.id}" aria-label="${esc(b.title)}${b.done ? ', achieved' : ''}. Open">
    <span class="bk-photo"${photoStyle(b)}>${b.photo ? '' : icon('mountain')}</span>
    ${b.done ? `<span class="bk-badge">${icon('check')}Achieved</span>` : ''}
    <span class="bk-caption">${esc(b.title)}</span>
  </button></li>`;
}

export function renderBucket(main) {
  const all = store.state.bucket;
  const open = all.filter((b) => !b.done).sort((a, b) => a.createdAt - b.createdAt);
  const done = all.filter((b) => b.done).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
  const head = `<div class="gl-head">
      <div><h2 class="gl-title">Bucket list</h2><p class="muted small">${all.length ? `${done.length} of ${all.length} achieved` : 'The things you want to do in your life'}</p></div>
      <button type="button" class="btn btn-primary" data-bk-new>${icon('plus')}Add to bucket list</button>
    </div>`;
  const body = all.length
    ? `${open.length ? `<ul class="bk-grid" aria-label="Still to do">${open.map(card).join('')}</ul>` : '<p class="muted">Everything on your list is done. Time to dream up something new.</p>'}
       ${done.length ? `<h3 class="gl-h3 bk-h3">${icon('check')}Achieved (${done.length})</h3><ul class="bk-grid" aria-label="Achieved">${done.map(card).join('')}</ul>` : ''}`
    : `<div class="gl-empty">${icon('mountain')}<h3>Start your bucket list</h3><p class="muted">Add a dream with a photo of it. Tap its card any time to read how you plan to make it happen.</p>
        <button type="button" class="btn btn-primary" data-bk-new>${icon('plus')}Add your first one</button></div>`;
  main.innerHTML = `<div class="hb gl bk" role="region" aria-label="Bucket list">${head}${body}</div>`;
}

// ---------- detail ----------
export function openBucketDetail(id) {
  const b = store.getBucket(id);
  if (!b) return;
  const m = openModal({
    className: 'modal-md bk-detail',
    labelledBy: 'bkDTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="bkDTitle">${esc(b.title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="dlg-body">
      ${b.photo ? `<div class="bk-hero"><img src="${esc(b.photo)}" alt="Photo for ${esc(b.title)}"></div>` : ''}
      ${b.done ? `<p class="bk-done-note">${icon('check')}Achieved${b.doneAt ? ` on ${esc(fmtDate(b.doneAt, { month: 'long', day: 'numeric', year: 'numeric' }))}` : ''}</p>` : ''}
      <h3 class="bk-how-h">How I'll achieve it</h3>
      ${b.how.trim() ? `<div class="bk-how">${esc(b.how.trim())}</div>` : `<p class="muted">You haven't written your plan yet. </p><p><button type="button" class="btn btn-soft btn-sm" data-bk-edit>${icon('edit')}Write your plan</button></p>`}
    </div>
    <div class="dlg-foot">
      <button type="button" class="btn btn-ghost btn-danger-text" data-bk-del>${icon('trash')}<span>Delete</span></button>
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-bk-done>${icon(b.done ? 'undo' : 'check')}<span>${b.done ? 'Not done yet' : 'Mark achieved'}</span></button>
      <button type="button" class="btn btn-primary" data-bk-edit>${icon('edit')}Edit</button>
    </div>`,
    initialFocus: '[data-close]',
  });
  m.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-bk-edit]')) {
      m.close();
      return openBucketEditor({ id });
    }
    if (e.target.closest('[data-bk-done]')) {
      store.setBucketDone(id, !b.done);
      m.close();
      return toast(b.done ? `“${b.title}” achieved. Well done!` : `“${b.title}” is back on your list.`, { type: 'success' });
    }
    if (e.target.closest('[data-bk-del]')) {
      m.close();
      if (!(await confirmDialog({ title: `Delete “${b.title}”?`, message: 'Its photo and plan go with it.', confirmLabel: 'Delete', danger: true }))) return;
      const gone = store.deleteBucket(id);
      toast(`Deleted “${b.title}”.`, { action: { label: 'Undo', fn: () => store.restoreBucket(gone) } });
    }
  });
}

// ---------- editor ----------
export function openBucketEditor({ id = null } = {}) {
  const b = id ? store.getBucket(id) : null;
  let photo = b?.photo || '';
  let busy = false;
  const m = openModal({
    className: 'modal-md hb-editor bk-editor',
    labelledBy: 'bkEdTitle',
    sheet: true,
    html: `<div class="dlg-head"><h2 class="dlg-title" id="bkEdTitle">${b ? 'Edit bucket list item' : 'Add to bucket list'}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <form class="dlg-body hb-form" id="bkForm" novalidate>
      <div class="field"><span class="field-label" id="bkPhotoL">Photo</span>
        <label class="bk-pick" aria-labelledby="bkPhotoL">
          <input type="file" id="bkFile" accept="image/*" class="sr-only">
          <span class="bk-pick-img" id="bkPreview"></span>
          <span class="bk-pick-cta" id="bkPickCta"></span>
        </label>
        <div class="bk-pick-acts" id="bkPickActs"></div></div>
      <div class="field"><label class="field-label" for="bkTitle">What do you want to do?</label>
        <input id="bkTitle" name="title" class="input" maxlength="120" required autocomplete="off" placeholder="e.g. See the northern lights" value="${esc(b?.title || '')}">
        <p class="field-error small" id="bkTitleErr" hidden>Give it a name.</p></div>
      <div class="field"><label class="field-label" for="bkHow">How I'll achieve it</label>
        <textarea id="bkHow" name="how" class="input" rows="7" maxlength="5000" placeholder="Save ₹5,000 a month&#10;Book a trip to Tromsø for February&#10;Learn night photography">${esc(b?.how || '')}</textarea></div>
    </form>
    <div class="dlg-foot">
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost" data-close>Cancel</button>
      <button type="submit" form="bkForm" class="btn btn-primary" id="bkSave">${icon('check')}${b ? 'Save' : 'Add'}</button>
    </div>`,
    initialFocus: '#bkTitle',
  });
  const f = m.el.querySelector('#bkForm');
  const preview = m.el.querySelector('#bkPreview');
  const cta = m.el.querySelector('#bkPickCta');
  const acts = m.el.querySelector('#bkPickActs');
  const paint = (msg) => {
    preview.style.backgroundImage = photo ? `url("${photo.replace(/"/g, '%22')}")` : '';
    preview.classList.toggle('has-photo', Boolean(photo));
    cta.innerHTML = msg ? esc(msg) : photo ? '' : `${icon('plus')}<span>Add a photo</span>`;
    acts.innerHTML = photo && !msg ? `<button type="button" class="btn btn-ghost btn-sm" data-bk-change>${icon('edit')}Change photo</button><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-bk-rmphoto>${icon('x')}Remove photo</button>` : '';
  };
  paint();
  m.el.querySelector('#bkFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/') && file.type) return toast('Pick an image file.', { type: 'error' });
    busy = true;
    paint('Adding photo…');
    try {
      photo = await preparePhoto(file);
      paint();
    } catch {
      paint();
      toast("Couldn't read that photo. Try a JPEG or PNG.", { type: 'error' });
    } finally {
      busy = false;
    }
  });
  acts.addEventListener('click', (e) => {
    if (e.target.closest('[data-bk-change]')) m.el.querySelector('#bkFile').click();
    if (e.target.closest('[data-bk-rmphoto]')) {
      photo = '';
      paint();
    }
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return toast('Wait a moment, the photo is still being added.');
    const title = f.title.value.trim();
    m.el.querySelector('#bkTitleErr').hidden = Boolean(title);
    if (!title) return f.title.focus();
    const saved = store.saveBucket({ id: b?.id, title, photo, how: f.how.value });
    m.close();
    toast(b ? 'Saved.' : `“${saved.title}” added to your bucket list.`, { type: 'success' });
  });
  f.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) f.requestSubmit();
  });
}

export function initBucket(main) {
  main.addEventListener('click', (e) => {
    if (ui.tab !== 'bucket') return;
    if (e.target.closest('[data-bk-new]')) return openBucketEditor();
    const c = e.target.closest('[data-bk-open]');
    if (c) openBucketDetail(c.dataset.bkOpen);
  });
}
