import { api } from './api.js';
import { cart } from './cart.js';

const $ = (s) => document.querySelector(s);
const rp = (n) => 'Rp' + Number(n).toLocaleString('id-ID');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
// Placeholder foto otomatis jika image_url kosong
const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#FFF1E3"/><path d="M16 58c0-17 14-30 32-30s32 13 32 30c0 4-3 7-7 7H23c-4 0-7-3-7-7z" fill="#FF7A00"/><path d="M28 36l4 10M40 31l2 12M56 31l-2 12M68 36l-4 10" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>');

let products = [], settings = {}, requestId = null, submitting = false;

// Status efektif PO: open | closed | soon. Harus sama dengan poState_ di backend.
const poState = (p) => {
  const st = p.po_status || 'open', now = Date.now();
  if (st === 'closed' || st === 'soon') return st;
  if (p.po_start && now < new Date(p.po_start)) return 'soon';
  if ((p.po_end && now > new Date(p.po_end)) || (p.quota && p.sold >= p.quota)) return 'closed';
  return 'open';
};
const gallery = (p) => [p.image_url, ...(p.extra_images || [])].filter(Boolean);   // foto utama + tambahan
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), 3000); }

/* ---------- Render produk ---------- */
function renderProducts() {
  $('#products').innerHTML = products.map(p => {
    const st = poState(p), open = st === 'open', q = cart.qty(p.id), imgs = gallery(p);
    const tone = st === 'closed' ? 'opacity-50' : st === 'soon' ? 'grayscale !bg-stone-200 dark:!bg-neutral-700' : '';
    const pill = (t, c) => `<span class="text-[11px] ${c} rounded-full px-2 py-0.5 whitespace-nowrap">${t}</span>`;
    const badges = (st === 'closed' ? pill('PO Ditutup', 'bg-red-100 text-red-600') : st === 'soon' ? pill('Segera Hadir', 'bg-stone-300 text-stone-700') : '')
      + (p.bestseller && open ? pill('Best Seller', 'bg-orange-100 text-orange-600') : '');
    const img = `<img src="${esc(imgs[0]) || PLACEHOLDER}" onerror="this.onerror=null;this.src='${PLACEHOLDER}'" alt="${esc(p.name)}" class="w-24 h-24 rounded-2xl object-cover" loading="lazy">`;
    // 1 foto: tampilan sama seperti sebelumnya. >1 foto: tap untuk membuka carousel
    const zoomIcon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';
    // Semua foto dapat ditekan (1 foto = lightbox + zoom; >1 foto = carousel). Tanpa foto: placeholder, tidak bisa ditekan.
    const media = imgs.length
      ? `<button data-act="gallery" data-id="${esc(p.id)}" class="relative shrink-0 self-start" aria-label="Perbesar foto ${esc(p.name)}">${img}<span class="absolute bottom-1 right-1 text-[10px] bg-black/60 text-white rounded-full px-1.5 py-0.5 flex items-center gap-1">${imgs.length > 1 ? `1/${imgs.length}` : zoomIcon}</span></button>`
      : `<div class="shrink-0 self-start">${img}</div>`;
    const actions = open
      ? `<div class="flex items-center gap-2">${q ? `<button class="qbtn minus" data-act="dec" data-id="${esc(p.id)}" aria-label="Kurang">−</button><span class="w-5 text-center font-bold">${q}</span>` : ''}
         <button class="qbtn" data-act="inc" data-id="${esc(p.id)}" aria-label="Tambah">+</button></div>`
      : `<div class="flex items-center gap-2">${st === 'soon' && p.po_start ? `<span class="text-xs text-stone-500">Mulai ${fmtDate(p.po_start)}</span>` : ''}
         <button class="qbtn" disabled aria-disabled="true" aria-label="Tidak tersedia">+</button></div>`;
    return `<article class="card p-3 flex gap-3 ${tone}">${media}
      <div class="flex-1 min-w-0">
        <div class="flex gap-2 items-start flex-wrap"><h3 class="font-bold leading-tight">${esc(p.name)}</h3>${badges}</div>
        <p class="text-xs text-stone-500 mt-1">${esc(p.description)}</p>
        <p class="text-xs text-stone-500 mt-1">Isi ${p.pack} ${esc(p.unit)} · ${p.sold} terpesan${p.quota ? ' dari ' + p.quota : ''}</p>
        <div class="flex items-center justify-between mt-2"><b class="text-orange-500">${rp(p.price)}</b>${actions}</div></div></article>`;
  }).join('') || '<p class="text-center text-stone-500 py-10">Belum ada produk.</p>';
  renderBar();
}

/* ---------- Scroll lock (lightbox & halaman pembayaran) ---------- */
let locks = 0;
const lockScroll = () => { if (locks++ === 0) document.body.style.overflow = 'hidden'; };
const unlockScroll = () => { locks = Math.max(0, locks - 1); if (!locks) document.body.style.overflow = ''; };

/* ---------- Lightbox foto: fullscreen, swipe, panah (desktop), counter, thumbnail, zoom ringan ---------- */
function openLightbox(images, start = 0, title = '') {
  const imgs = images.filter(Boolean); if (!imgs.length) return;
  const multi = imgs.length > 1, SC = 2.4, fb = `this.onerror=null;this.src='${PLACEHOLDER}'`;
  const o = document.createElement('div');
  o.className = 'lb'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', title || 'Foto');
  o.innerHTML = `<div class="lb-top"><button class="lb-x" data-lb="close" aria-label="Tutup">×</button><div class="lb-title">${esc(title)}</div><span class="lb-count"></span></div>
    <div class="lb-wrap"><div class="lb-stage">${imgs.map(u => `<div class="lb-slide"><img src="${esc(u)}" alt="${esc(title)}" draggable="false" onerror="${fb}"></div>`).join('')}</div>
      ${multi ? '<button class="lb-nav prev" data-lb="prev" aria-label="Foto sebelumnya">‹</button><button class="lb-nav next" data-lb="next" aria-label="Foto berikutnya">›</button>' : ''}
      <div class="lb-hint">Ketuk gambar untuk zoom</div></div>
    ${multi ? `<div class="lb-thumbs">${imgs.map((u, i) => `<button class="lb-th" data-lb="go" data-i="${i}" aria-label="Foto ${i + 1}"><img src="${esc(u)}" alt="" onerror="${fb}"></button>`).join('')}</div>` : ''}`;
  const stage = o.querySelector('.lb-stage'), count = o.querySelector('.lb-count'), ths = [...o.querySelectorAll('.lb-th')];
  let idx = Math.min(Math.max(start, 0), imgs.length - 1), zoom = null, drag = null, closed = false;
  const W = () => stage.clientWidth || 1;
  const clamp = (v, m) => Math.max(-m, Math.min(m, v));
  const mark = () => {                                   // sinkronkan counter & thumbnail dengan posisi swipe
    idx = Math.round(stage.scrollLeft / W());
    if (!multi) return;
    count.textContent = `${idx + 1}/${imgs.length}`; ths.forEach((t, k) => t.classList.toggle('on', k === idx));
  };
  const resetZoom = () => { if (!zoom) return; zoom.img.style.transform = ''; stage.classList.remove('zoomed'); zoom = null; };
  const go = (i) => { resetZoom(); stage.scrollTo({ left: Math.min(Math.max(i, 0), imgs.length - 1) * W(), behavior: 'smooth' }); };
  const paint = () => { zoom.img.style.transform = `translate(${zoom.tx}px,${zoom.ty}px) scale(${SC})`; };
  function toggleZoom(img, cx, cy) {                     // zoom ke titik yang ditekan; tekan lagi untuk kembali
    if (zoom) return resetZoom();
    const r = img.getBoundingClientRect(), mx = r.width * (SC - 1) / 2, my = r.height * (SC - 1) / 2;
    zoom = { img, mx, my, tx: clamp((cx - r.left - r.width / 2) * (1 - SC), mx), ty: clamp((cy - r.top - r.height / 2) * (1 - SC), my) };
    stage.classList.add('zoomed'); img.style.transition = 'transform .2s'; paint();
  }
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.tagName !== 'IMG') return;
    drag = { img: e.target, x: e.clientX, y: e.clientY, moved: false, tx: zoom ? zoom.tx : 0, ty: zoom ? zoom.ty : 0 };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
    if (zoom && drag.moved) { zoom.tx = clamp(drag.tx + dx, zoom.mx); zoom.ty = clamp(drag.ty + dy, zoom.my); zoom.img.style.transition = 'none'; paint(); }   // geser saat zoom
  });
  stage.addEventListener('pointerup', (e) => { if (drag && !drag.moved) toggleZoom(drag.img, e.clientX, e.clientY); drag = null; });
  stage.addEventListener('pointercancel', () => { drag = null; });   // swipe sentuh diambil alih scroll: bukan "tap"
  stage.addEventListener('scroll', mark, { passive: true });
  const onKey = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') go(idx + 1); else if (e.key === 'ArrowLeft') go(idx - 1); };
  const onResize = () => { resetZoom(); stage.scrollLeft = idx * W(); };
  const onPop = () => close(true);                       // tombol Back HP menutup lightbox, bukan keluar halaman
  function close(fromPop) {
    if (closed) return; closed = true;
    document.removeEventListener('keydown', onKey); window.removeEventListener('popstate', onPop); window.removeEventListener('resize', onResize);
    o.remove(); unlockScroll();
    if (fromPop !== true) history.back();
  }
  o.addEventListener('click', (e) => {
    const t = e.target.closest('[data-lb]');
    if (t) { const a = t.dataset.lb; if (a === 'close') return close(); if (a === 'prev') return go(idx - 1); if (a === 'next') return go(idx + 1); if (a === 'go') return go(+t.dataset.i); }
    else if (e.target.classList.contains('lb-slide') && !zoom) close();
  });
  document.body.append(o); lockScroll();
  stage.scrollLeft = idx * W(); mark();
  history.pushState({ lb: 1 }, '');
  window.addEventListener('popstate', onPop); document.addEventListener('keydown', onKey); window.addEventListener('resize', onResize);
  o.querySelector('.lb-x').focus();
}
function openGallery(id) { const p = products.find(x => x.id === id); if (p) openLightbox(gallery(p), 0, p.name); }

/* ---------- Salin teks (nomor rekening, nomor order) ---------- */
async function copyText(text, msg, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {                                               // fallback untuk browser lama / non-HTTPS
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
    try { ok = document.execCommand('copy'); } catch {} t.remove();
  }
  if (!ok) return toast('Gagal menyalin. Salin manual ya.');
  toast(msg || 'Nomor rekening berhasil disalin');
  if (btn?.classList.contains('copy-btn')) { const old = btn.innerHTML; btn.classList.add('done'); btn.textContent = 'Tersalin ✓'; setTimeout(() => { btn.innerHTML = old; btn.classList.remove('done'); }, 1800); }
}

/* ---------- Rekening bank: teks di Pengaturan -> kartu terpisah ---------- */
// Format: satu rekening per baris, mis. "BCA 2040445148 a.n Dhaifina". Rekening multi-baris dipisah baris kosong.
const NUM_RE = /(\d[\d\s.-]{4,}\d)/;
function parseBanks(text) {
  const raw = String(text || '').replace(/\r/g, '').trim(); if (!raw) return [];
  let blocks = raw.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  if (blocks.length === 1) { const lines = raw.split('\n').map(l => l.trim()).filter(Boolean); if (lines.filter(l => NUM_RE.test(l)).length > 1) blocks = lines; }
  return blocks.map(b => {
    const flat = b.replace(/\s*\n\s*/g, ' ').trim(), m = flat.match(NUM_RE);
    const number = m ? m[1].replace(/\D/g, '') : '';
    if (number.length < 6) return { raw: b };           // tidak bisa dikenali: tampilkan apa adanya
    const bank = flat.slice(0, m.index).replace(/\b(transfer|bank|rekening|rek|no|nomor|ke)\b\.?/gi, '').replace(/[:|–-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Bank';
    const after = flat.slice(m.index + m[0].length).trim(), hm = after.match(/(?:a\.?\s?n\.?|atas\s+nama)\s*[:.]?\s*(.+)$/i);
    return { bank, number, holder: (hm ? hm[1] : after.replace(/^[:|–\s-]+/, '')).trim() };
  });
}
const GENERIC_BANK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#FF7A00" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 20h18"/></svg>';
const BANK_SLUGS = ['bca', 'mandiri', 'bni', 'bri', 'maybank', 'cimb', 'permata', 'bsi', 'btn', 'danamon', 'jago', 'seabank'];
const missingLogos = new Set();
// Logo dicari di assets/banks/<bank>.svg lalu .png. Jika tidak ada -> ikon bank umum.
function bankLogo(name) {
  const n = String(name).toLowerCase().replace(/[^a-z]/g, ''), slug = BANK_SLUGS.find(k => n.includes(k));
  return !slug || missingLogos.has(slug) ? GENERIC_BANK : `<img src="assets/banks/${slug}.svg" alt="${esc(name)}" data-logo="${slug}" data-try="svg">`;
}
document.addEventListener('error', (e) => {            // 'error' tidak bubble -> pakai capture
  const im = e.target; if (!(im instanceof HTMLImageElement) || !im.dataset.logo) return;
  if (im.dataset.try === 'svg') { im.dataset.try = 'png'; im.src = `assets/banks/${im.dataset.logo}.png`; }
  else { missingLogos.add(im.dataset.logo); im.outerHTML = GENERIC_BANK; }
}, true);
function bankCard(a) {
  if (!a.number) return `<div class="bank-card"><pre class="whitespace-pre-wrap font-semibold">${esc(a.raw)}</pre></div>`;
  return `<div class="bank-card"><div class="bank-top"><div class="bank-logo">${bankLogo(a.bank)}</div><div class="bank-name">Transfer ${esc(a.bank)}</div></div>
    <div class="bank-num">${esc(a.number)}</div>${a.holder ? `<div class="bank-holder">a.n ${esc(a.holder)}</div>` : ''}
    <button class="copy-btn" data-act="copy" data-copy="${esc(a.number)}">Salin Nomor Rekening</button></div>`;
}

/* ---------- QRIS ---------- */
function qrisCard(total) {
  return `<div class="pp-amt-box"><div class="muted text-xs">Total pembayaran</div><div class="pp-amt">${rp(total)}</div></div>
    <div class="qris-frame"><img src="${esc(settings.qris_url)}" alt="QRIS ${esc(settings.business_name || '')}" data-act="qris-zoom"></div>
    <div class="btn-row"><button class="btn-o" data-act="qris-zoom">Perbesar QRIS</button><button class="copy-btn" data-act="qris-dl">Download QRIS</button></div>`;
}
async function downloadQris(btn) {
  const old = btn.textContent; btn.textContent = 'Menyiapkan…'; btn.disabled = true;
  try {
    const blob = await (await fetch(settings.qris_url)).blob(), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'QRIS-' + String(settings.business_name || 'NaelFood').replace(/\W+/g, '-') + '.' + ((blob.type.split('/')[1] || 'jpg').split('+')[0].replace('jpeg', 'jpg'));
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('QRIS berhasil diunduh');
  } catch { window.open(settings.qris_url, '_blank', 'noopener'); toast('Tekan lama gambar QRIS lalu pilih Simpan Gambar'); }   // gambar lintas-domain tidak selalu bisa diunduh langsung
  finally { btn.textContent = old; btn.disabled = false; }
}

function renderBar() {
  const n = cart.count(), bar = $('#cartBar');
  bar.classList.toggle('hidden', n === 0);
  bar.innerHTML = `<span>${n} item</span><span>Lihat keranjang · ${rp(cart.total(products))}</span>`;
}

/* ---------- Countdown ---------- */
function startCountdown() {
  const ends = products.filter(p => p.po_end).map(p => new Date(p.po_end).getTime());
  const starts = products.filter(p => p.po_start).map(p => new Date(p.po_start).getTime());
  if (starts.length) $('#poStart').textContent = fmtDate(Math.min(...starts));
  if (!ends.length) return;
  const end = Math.max(...ends);
  $('#poEnd').textContent = fmtDate(end);
  const tick = () => {
    const ms = end - Date.now();
    if (ms <= 0) { $('#countdown').textContent = 'PO Telah Ditutup'; return; }
    const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4), s = Math.floor(ms % 6e4 / 1e3);
    $('#countdown').textContent = `${d}h ${h}j ${m}m ${s}d lagi`;
  };
  tick(); setInterval(tick, 1000);
}

/* ---------- Sheet: keranjang, form, sukses ---------- */
function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.remove('hidden'); }
function closeSheet() { $('#sheet').classList.add('hidden'); }

/* ---------- Pembayaran ---------- */
// QRIS & Transfer hanya muncul jika admin sudah mengisi gambar QRIS / info rekening di Pengaturan.
const payAvail = () => ['QRIS', 'Transfer Bank', 'Tunai Saat Ambil'].filter(m => m === 'QRIS' ? settings.qris_url : m === 'Transfer Bank' ? settings.bank_info : true);
const payBlock = () => `<fieldset class="grid gap-2"><legend class="text-sm font-semibold mb-1">Metode pembayaran *</legend>
  ${payAvail().map(m => `<label class="pay-opt"><input type="radio" name="pay" value="${m}" class="w-5 h-5 accent-orange-500"><span class="font-semibold">${m}</span></label>`).join('')}</fieldset>`;
const PAY_ICON = {
  'QRIS': '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#FF7A00" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg>',
  'Transfer Bank': GENERIC_BANK,
  'Tunai Saat Ambil': '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#FF7A00" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>',
};
function closePayPage() { const el = $('#payPage'); if (el) { el.remove(); unlockScroll(); } }
function showPayPage(d) {
  closePayPage();
  const steps = {
    'QRIS': ['Buka aplikasi e-wallet atau m-banking Anda.', `Scan QRIS di atas dan bayar tepat ${rp(d.total)}.`, 'Simpan bukti pembayaran.', 'Kirim bukti ke WhatsApp admin agar pesanan segera dikonfirmasi.'],
    'Transfer Bank': ['Pilih salah satu rekening di atas.', `Transfer tepat ${rp(d.total)}.`, 'Simpan bukti transfer.', 'Kirim bukti ke WhatsApp admin agar pesanan segera dikonfirmasi.'],
    'Tunai Saat Ambil': [`Siapkan uang tunai ${rp(d.total)}.`, 'Bayar langsung saat mengambil pesanan.'],
  }[d.pm] || [];
  const body = d.pm === 'QRIS' ? qrisCard(d.total)
    : d.pm === 'Transfer Bank' ? `<div class="pp-amt-box"><div class="muted text-xs">Total yang harus ditransfer</div><div class="pp-amt">${rp(d.total)}</div></div>${parseBanks(settings.bank_info).map(bankCard).join('')}`
    : `<div class="pp-amt-box"><div class="muted text-xs">Bayar saat mengambil pesanan</div><div class="pp-amt">${rp(d.total)}</div></div>`;
  const el = document.createElement('div');
  el.id = 'payPage'; el.className = 'pp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Pesanan diterima');
  el.innerHTML = `<div class="pp-scroll">
    <div class="pp-head"><div class="pp-check"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <div class="pp-title">Pesanan Diterima</div><div class="pp-sub">Terima kasih, ${esc(d.name)}!</div>
      <button class="pp-order" data-act="copy" data-copy="${esc(d.orderId)}" data-msg="Nomor order berhasil disalin" aria-label="Salin nomor order"><span><small>Nomor Order</small><b>${esc(d.orderId)}</b></span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg></button></div>
    <div class="pp-in">
      <section class="pp-card pp-first"><div class="pp-h">Ringkasan Pesanan</div>
        ${d.items.map(i => `<div class="pp-row"><span>${esc(i.name)} <span class="muted">× ${i.qty}</span></span><b>${rp(i.price * i.qty)}</b></div>`).join('')}
        <div class="pp-row pp-total"><span>Total</span><span style="color:#FF7A00">${rp(d.total)}</span></div></section>
      <section class="pp-card"><div class="pp-h">Metode Pembayaran</div>
        <div class="pp-method"><div class="pp-mi">${PAY_ICON[d.pm] || ''}</div><div class="flex-1"><b>${esc(d.pm)}</b></div><span class="chip">Belum Bayar</span></div></section>
      <section class="pp-card"><div class="pp-h">Instruksi Pembayaran</div>${body}
        <ol class="pp-steps">${steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol></section>
    </div></div>
    <div class="pp-bar">${d.waHref ? `<a class="btn-wa" target="_blank" rel="noopener" href="${esc(d.waHref)}">Kirim ke WhatsApp Admin</a>` : '<p class="muted text-sm text-center">Pesanan Anda sudah tercatat. Admin akan menghubungi Anda.</p>'}
      <button class="btn-ghost" data-act="pp-close">Selesai</button></div>`;
  document.body.append(el); lockScroll();
}

function showCart() {
  const rows = cart.entries().map(([id, q]) => {
    const p = products.find(x => x.id === id); if (!p) return '';
    return `<div class="flex items-center justify-between py-2 gap-2">
      <div class="min-w-0"><div class="font-semibold truncate">${esc(p.name)}</div><div class="text-xs text-stone-500">${rp(p.price)} × ${q} = ${rp(p.price * q)}</div></div>
      <div class="flex items-center gap-2"><button class="qbtn minus" data-act="dec" data-id="${id}">−</button><b>${q}</b><button class="qbtn" data-act="inc" data-id="${id}">+</button>
      <button class="text-red-500 text-sm px-1" data-act="del" data-id="${id}">Hapus</button></div></div>`;
  }).join('');
  if (!rows) return closeSheet();
  requestId = requestId || crypto.randomUUID(); // kunci anti-duplikat order
  openSheet(`<div class="flex justify-between items-center mb-2"><h2 class="font-extrabold text-lg">Keranjang</h2>
      <button data-act="clear" class="text-sm text-stone-500">Kosongkan</button></div>
    ${rows}
    <div class="flex justify-between font-extrabold py-3 border-t mt-2"><span>Total</span><span class="text-orange-500">${rp(cart.total(products))}</span></div>
    <div class="grid gap-3">
      <input id="fName" class="inp" placeholder="Nama pemesan *" maxlength="60">
      <input id="fWa" class="inp" placeholder="Nomor WhatsApp * (08xxxxxxxxxx)" inputmode="tel" maxlength="16">
      <input id="fDiv" class="inp" placeholder="Divisi / Departemen" maxlength="60">
      <textarea id="fNote" class="inp" rows="2" placeholder="Catatan pesanan" maxlength="200"></textarea>
      ${payBlock()}
      <p id="fErr" class="text-red-500 text-sm hidden"></p>
      <button id="btnOrder" data-act="order" class="bg-orange-500 text-white rounded-2xl py-3.5 font-bold disabled:opacity-50">Pesan Sekarang</button>
      <button data-act="close" class="text-sm text-stone-500">Tutup</button></div>`);
}

async function submitOrder() {
  if (submitting) return;
  const name = $('#fName').value.trim(), wa = $('#fWa').value.replace(/[\s-]/g, ''), err = $('#fErr');
  const pm = document.querySelector('input[name=pay]:checked')?.value;
  const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
  if (!name) return fail('Nama wajib diisi.');
  if (!/^(\+62|62|0)8\d{7,12}$/.test(wa)) return fail('Nomor WhatsApp tidak valid.');
  if (!cart.count()) return fail('Pilih minimal satu produk.');
  if (!pm) return fail('Pilih metode pembayaran.');
  submitting = true; $('#btnOrder').disabled = true; $('#btnOrder').textContent = 'Memproses…';
  try {
    const items = cart.entries().map(([product_id, qty]) => ({ product_id, qty }));
    const res = await api.createOrder({ request_id: requestId, name, whatsapp: wa, division: $('#fDiv').value.trim(), notes: $('#fNote').value.trim(), payment_method: pm, items });
    const lineItems = items.map(i => { const p = products.find(x => x.id === i.product_id); return { name: p.name, qty: i.qty, price: p.price }; });
    const lines = lineItems.map(i => `- ${i.name} x${i.qty}`).join('\n');
    const total = cart.total(products);
    // Nomor & nama admin selalu dari Settings (tidak ada di kode)
    const msg = `Halo Kak ${settings.admin_name || 'Admin'},\n\nSaya ingin melakukan pemesanan:\n\n${lines}\n\nTotal:\n${rp(total)}\n\nMetode Pembayaran:\n${pm}\n\nNama:\n${name}\n\nNomor Order:\n${res.order_id}\n\nTerima kasih.`;
    cart.clear(); requestId = null; renderProducts(); closeSheet();
    showPayPage({ orderId: res.order_id, name, items: lineItems, total, pm, waHref: settings.admin_wa ? `https://wa.me/${settings.admin_wa}?text=${encodeURIComponent(msg)}` : '' });
  } catch (e) { fail(e.message); $('#btnOrder').disabled = false; $('#btnOrder').textContent = 'Pesan Sekarang'; }
  finally { submitting = false; }
}

/* ---------- Event delegation ---------- */
document.addEventListener('click', (e) => {
  if (e.target.id === 'sheet') return closeSheet();
  const btn = e.target.closest('[data-act], #cartBar'); if (!btn) return;
  if (btn.id === 'cartBar') return showCart();
  const { act, id } = btn.dataset, sheetOpen = !$('#sheet').classList.contains('hidden');
  if (act === 'gallery') return openGallery(id);
  if (act === 'copy') return copyText(btn.dataset.copy, btn.dataset.msg, btn);
  if (act === 'qris-zoom') return openLightbox([settings.qris_url], 0, 'QRIS');
  if (act === 'qris-dl') return downloadQris(btn);
  if (act === 'pp-close') return closePayPage();
  if (act === 'inc') cart.set(id, cart.qty(id) + 1);
  if (act === 'dec') cart.set(id, cart.qty(id) - 1);
  if (act === 'del') cart.remove(id);
  if (act === 'clear') cart.clear();
  if (act === 'close') return closeSheet();
  if (act === 'order') return submitOrder();
  renderProducts();
  if (sheetOpen) showCart();
});

/* ---------- Init ---------- */
(async function init() {
  try {
    [products, settings] = await Promise.all([api.getProducts(), api.getSettings()]);
    if (settings.info_text) $('#info').textContent = settings.info_text;
    // Buang dari keranjang produk yang sudah tidak bisa dipesan (ditutup / segera hadir / dihapus)
    cart.entries().forEach(([id]) => { const p = products.find(x => x.id === id); if (!p || poState(p) !== 'open') cart.remove(id); });
    renderProducts(); startCountdown();
  } catch (e) { toast('Gagal memuat produk: ' + e.message); }
  finally { $('#loading').remove(); }
})();
