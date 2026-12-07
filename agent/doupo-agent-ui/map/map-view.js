/**
 * 舆图 · 插件侧（悬浮球第 15 个信息窗）
 *
 * 数据与大前端那份同源（`map-data.js`，由 dev/.tmp-make-map-part.mjs 双写生成），
 * 但这里不依赖任何 0 层前端环境：自己建全屏浮层、自己管缩放与命中。
 *
 * 两条硬约束：
 *  1. 「完整数据、分层显示」——每个区域同时有 `p`（粗略）与 `pf`（完整）两套形状；
 *     全图/中景一律用粗的，近观时才把「自己所在的主域/子域」换成完整的，
 *     其余仍用粗的。数据一点没删，只是画的时候按远近挑精度。
 *  2. 「前往此地」只把地名填进输入框，不替玩家发送。
 */

import { MAP_W, MAP_H, MAP_VB, MAP_LAND, MAP_LAND_FINE, MAP_MAINS, MAP_SUBS, MAP_POIS } from './map-data.js';

const NS = 'http://www.w3.org/2000/svg';
const HERE_KEY = '乌坦城';
const OVERLAY_ID = 'daiMapOverlay';

const mapState = { k: 1, tx: 0, ty: 0, z: 'far', focus: -1, open: false, built: false, drag: null, here: { main: '', sub: '' } };

function mk(tag, attrs = {}) {
    const el = document.createElementNS(NS, tag);
    for (const key in attrs) el.setAttribute(key, attrs[key]);
    return el;
}
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function isDark() {
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'xuantie') return true;
    if (theme === 'qinglian' || theme === 'guling' || theme === 'danta') return false;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim();
    if (!bg) return true;
    const m = bg.match(/\d+/g);
    if (!m) return true;
    const [r, g, b] = m.map(Number);
    return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

/* ---------------- 地界判定 ---------------- */

/** 当前所在地：由外部（index.js）通过 setMapHere 传进来，没有就退回源数据里的乌坦城。 */
export function setMapHere(name) {
    if (typeof name === 'string' && name.trim()) mapState.hereName = name.trim();
}

function hereName() {
    const raw = String(mapState.hereName || '').trim();
    if (!raw) return HERE_KEY;
    const hit = MAP_POIS.find(p => raw.includes(p.n)) || MAP_POIS.find(p => p.n.includes(raw));
    return hit ? hit.n : HERE_KEY;
}

function ringContains(path, px, py) {
    if (!path) return false;
    const nums = path.replace(/[MZ]/g, ' ').split(/[L\s]+/).filter(Boolean).map(Number);
    let inside = false;
    for (let i = 0, j = nums.length - 2; i < nums.length; j = i, i += 2) {
        const xi = nums[i], yi = nums[i + 1], xj = nums[j], yj = nums[j + 1];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

/**
 * 此刻站在哪个主域、哪个子域。
 * 源数据里 80 处地标没有子域（如乌坦城），这时在该主域的所有子域里
 * 先用射线法挑「罩住该点且面积最小」的那块；一个都罩不住（点在子域缝隙里）
 * 再退回主域内中心离得最近的那块，总比只剩主域、子域空着强。
 */
export function hereRegions() {
    const name = hereName();
    let poi = MAP_POIS.find(p => p.n === name) || MAP_POIS.find(p => p.n === HERE_KEY) || null;
    if (!poi) return { main: '', sub: '', poi: null };
    let sub = poi.s || '';
    const main = poi.m || '';
    if (main) {
        const inMain = MAP_SUBS.filter(s => s.m === main);
        if (sub && !inMain.some(s => s.n === sub)) sub = '';
        if (!sub) {
            let best = null, bestA = Infinity;
            for (const s of inMain) {
                if (!ringContains(s.pf || s.p, poi.x, poi.y)) continue;
                if (s.a < bestA) { best = s; bestA = s.a; }
            }
            if (best) sub = best.n;
        }
        if (!sub && inMain.length) {
            let near = null, nearD = Infinity;
            for (const s of inMain) {
                const d = Math.hypot(s.cx - poi.x, s.cy - poi.y);
                if (d < nearD) { near = s; nearD = d; }
            }
            if (near) sub = near.n;
        }
    }
    return { main, sub, poi };
}

/* ---------------- 浮层 ---------------- */

function overlay() { return document.getElementById(OVERLAY_ID); }

function buildOverlay() {
    if (overlay()) return overlay();
    const wrap = document.createElement('div');
    wrap.id = OVERLAY_ID;
    wrap.setAttribute('data-z', 'far');
    wrap.innerHTML = `
      <div class="dai-map-stage">
        <svg class="dai-map-svg" id="daiMapSvg" viewBox="${MAP_VB.x} ${MAP_VB.y} ${MAP_VB.w} ${MAP_VB.h}" preserveAspectRatio="xMidYMid meet">
          <g class="dai-map-grid" id="daiMapGrid"></g>
          <g id="daiMapVp">
            <path class="dai-map-land-halo" d="${MAP_LAND}"></path>
            <g id="daiMapGMain"></g>
            <g id="daiMapGSub"></g>
            <path class="dai-map-land" d="${MAP_LAND}"></path>
            <g id="daiMapGfx"></g>
            <g id="daiMapGov"></g>
          </g>
        </svg>
      </div>
      <div class="dai-map-frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
      <div class="dai-map-plate dai-map-title">
        <div class="t1"><b>舆</b>图 · 斗气大陆</div>
        <div class="t2">DOUPO QI // ATLAS</div>
        <div class="t3">十一主域 · 七十四子域 · <i>五百四十八</i>处地标</div>
      </div>
      <div class="dai-map-plate dai-map-tools">
        <div class="row">
          <input id="daiMapQ" placeholder="寻地 · 输入地名" autocomplete="off" spellcheck="false">
          <button class="zb" id="daiMapZin" title="放大">＋</button>
          <button class="zb" id="daiMapZout" title="缩小">－</button>
          <button class="zb" id="daiMapZreset" title="复位">归</button>
          <button class="zb" id="daiMapClose" title="关闭（Esc）">✕</button>
        </div>
        <div id="daiMapHits"></div>
        <div class="zinfo"><span id="daiMapZlabel">全图</span><span class="bar"><i id="daiMapZbar"></i></span><span id="daiMapZpct">100</span></div>
      </div>
      <div class="dai-map-plate dai-map-legend">
        <div class="hd">域 · TERRITORIES</div>
        <div id="daiMapLegend"></div>
        <div class="tip">滚轮缩放 · 拖拽平移 · 点色块或地名查阅</div>
      </div>
      <div class="dai-map-plate dai-map-here">
        <div class="h">此刻 · HERE</div>
        <div class="v" id="daiMapHereName"></div>
        <div class="s" id="daiMapHereSub"></div>
      </div>
      <div class="dai-map-plate dai-map-card">
        <div class="cap"><span class="kk" id="daiMapCardKind">POINT</span><span class="cl" id="daiMapCardClose">✕</span></div>
        <h3 id="daiMapCardTitle"></h3>
        <div class="sub" id="daiMapCardSub"></div>
        <div class="body" id="daiMapCardBody"></div>
        <div class="near" id="daiMapCardNear"></div>
        <div class="acts"><button id="daiMapCardGo">前往此地</button><button class="gray" id="daiMapCardZoom">近观</button></div>
      </div>
      <div class="dai-map-hint">ESC 关闭 · 滚轮缩放 · 拖拽平移</div>`;
    document.body.appendChild(wrap);
    return wrap;
}

function buildGeometry() {
    if (mapState.built) return;
    const gMain = document.getElementById('daiMapGMain');
    const gSub = document.getElementById('daiMapGSub');
    const grid = document.getElementById('daiMapGrid');
    if (!gMain || !gSub || !grid) return;
    MAP_MAINS.forEach((m, i) => gMain.appendChild(mk('path', { class: 'dai-map-rg-main', 'data-mg': 'main', 'data-mi': String(i), d: m.p })));
    MAP_SUBS.forEach((s, i) => gSub.appendChild(mk('path', { class: 'dai-map-rg-sub', 'data-mg': 'sub', 'data-mi': String(i), d: s.p })));
    const step = 500;
    for (let x = Math.ceil(MAP_VB.x / step) * step; x < MAP_VB.x + MAP_VB.w; x += step) {
        grid.appendChild(mk('line', { x1: x, y1: MAP_VB.y, x2: x, y2: MAP_VB.y + MAP_VB.h }));
    }
    for (let y = Math.ceil(MAP_VB.y / step) * step; y < MAP_VB.y + MAP_VB.h; y += step) {
        grid.appendChild(mk('line', { x1: MAP_VB.x, y1: y, x2: MAP_VB.x + MAP_VB.w, y2: y }));
    }
    [gMain, gSub].forEach(g => g.querySelectorAll('path').forEach(el => {
        el.addEventListener('mouseenter', () => el.classList.add('hot'));
        el.addEventListener('mouseleave', () => el.classList.remove('hot'));
        el.addEventListener('click', ev => {
            ev.stopPropagation();
            const kind = el.getAttribute('data-mg');
            const i = Number(el.getAttribute('data-mi'));
            showCard(kind, kind === 'main' ? MAP_MAINS[i] : MAP_SUBS[i]);
        });
    }));
    mapState.built = true;
}

function paintFills() {
    const dark = isDark();
    document.querySelectorAll('#daiMapGMain path').forEach(el => {
        const m = MAP_MAINS[Number(el.getAttribute('data-mi'))];
        if (m) { el.setAttribute('fill', dark ? m.cd : m.cl); el.setAttribute('fill-opacity', dark ? '.92' : '.9'); }
    });
    document.querySelectorAll('#daiMapGSub path').forEach(el => {
        const s = MAP_SUBS[Number(el.getAttribute('data-mi'))];
        if (s) { el.setAttribute('fill', dark ? s.cd : s.cl); el.setAttribute('fill-opacity', dark ? '.86' : '.84'); }
    });
}

function paintHome() {
    const here = hereRegions();
    mapState.here = { main: here.main, sub: here.sub };
    document.querySelectorAll('#daiMapGMain path').forEach(el => {
        const m = MAP_MAINS[Number(el.getAttribute('data-mi'))];
        el.classList.toggle('is-home', !!here.main && !!m && m.n === here.main);
    });
    document.querySelectorAll('#daiMapGSub path').forEach(el => {
        const s = MAP_SUBS[Number(el.getAttribute('data-mi'))];
        el.classList.toggle('is-home', !!here.sub && !!s && s.n === here.sub);
    });
    const nm = document.getElementById('daiMapHereName');
    const sb = document.getElementById('daiMapHereSub');
    if (nm) nm.textContent = hereName();
    if (sb) {
        const parts = [here.main, here.sub].filter(Boolean);
        sb.textContent = parts.length ? parts.join(' · ') : '斗气大陆';
    }
    const root = overlay();
    if (root) {
        root.dataset.homeMain = here.main || '';
        root.dataset.homeSub = here.sub || '';
    }
}

/**
 * 换精度：只有近观时才把自己所在的主域/子域换成完整的形状（pf），
 * 其余区域在任何缩放级别下都用粗形状（p）。只改 d，不重建节点。
 */
function applyPrecision() {
    const fine = mapState.z === 'near';
    const here = mapState.here;
    document.querySelectorAll('#daiMapGMain path').forEach(el => {
        const rec = MAP_MAINS[Number(el.getAttribute('data-mi'))];
        if (!rec) return;
        const useFine = fine && !!here.main && rec.n === here.main && !!rec.pf;
        const d = useFine ? rec.pf : rec.p;
        if (el.getAttribute('d') !== d) el.setAttribute('d', d);
        el.classList.toggle('is-fine', useFine);
    });
    document.querySelectorAll('#daiMapGSub path').forEach(el => {
        const rec = MAP_SUBS[Number(el.getAttribute('data-mi'))];
        if (!rec) return;
        const useFine = fine && !!here.sub && rec.n === here.sub && !!rec.pf;
        const d = useFine ? rec.pf : rec.p;
        if (el.getAttribute('d') !== d) el.setAttribute('d', d);
        el.classList.toggle('is-fine', useFine);
    });
    const halo = document.querySelector('#daiMapVp .dai-map-land-halo');
    const land = document.querySelector('#daiMapVp .dai-map-land');
    const d = fine ? MAP_LAND_FINE : MAP_LAND;
    if (halo) halo.setAttribute('d', d);
    if (land) land.setAttribute('d', d);
    const root = overlay();
    if (root) root.dataset.precision = fine ? 'fine' : 'coarse';
}

function renderLegend() {
    const box = document.getElementById('daiMapLegend');
    if (!box) return;
    const dark = isDark();
    box.textContent = '';
    [...MAP_MAINS].map((m, i) => ({ m, i })).sort((a, b) => b.m.a - a.m.a).forEach(({ m, i }) => {
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<i class="sw" style="background:${dark ? m.cd : m.cl}"></i><span class="nm">${esc(m.n)}</span><span class="ct">${m.a}</span>`;
        row.addEventListener('click', () => {
            mapState.focus = mapState.focus === i ? -1 : i;
            box.querySelectorAll('.row').forEach(r => r.classList.remove('on'));
            if (mapState.focus >= 0) row.classList.add('on');
            applyFocus();
            if (mapState.focus >= 0) flyTo(m.cx, m.cy, 2.1);
        });
        box.appendChild(row);
    });
}

function applyFocus() {
    const root = overlay();
    document.querySelectorAll('#daiMapGMain path').forEach(el => el.classList.toggle('is-focus', Number(el.getAttribute('data-mi')) === mapState.focus));
    if (root) root.classList.toggle('has-focus', mapState.focus >= 0);
}

/* ---------------- 坐标与视口 ---------------- */

const rectOf = () => document.getElementById('daiMapSvg').getBoundingClientRect();
const ctmOf = () => document.getElementById('daiMapSvg').getScreenCTM() || { a: 1 };
const unitPerPx = () => 1 / ((ctmOf().a || 1) * mapState.k);
function toUser(cx, cy) {
    const m = ctmOf();
    const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
}
function toLocal(ux, uy) {
    const m = ctmOf(), rect = rectOf();
    const p = new DOMPoint(ux, uy).matrixTransform(m);
    return { sx: p.x - rect.left, sy: p.y - rect.top };
}
function visibleRect() {
    const rect = rectOf();
    const a = toUser(rect.left, rect.top), b = toUser(rect.right, rect.bottom);
    return {
        x1: (Math.min(a.x, b.x) - mapState.tx) / mapState.k, y1: (Math.min(a.y, b.y) - mapState.ty) / mapState.k,
        x2: (Math.max(a.x, b.x) - mapState.tx) / mapState.k, y2: (Math.max(a.y, b.y) - mapState.ty) / mapState.k,
    };
}

/* ---------------- 标注 ---------------- */

function buildOverlayLabels() {
    const ov = document.getElementById('daiMapGov');
    if (!ov) return;
    ov.textContent = '';
    const placed = [];
    const u = unitPerPx();
    const rect = rectOf();
    const W = rect.width, H = rect.height;
    const vb = visibleRect();
    const z = mapState.z;
    const inView = (x, y) => x > vb.x1 - 30 && x < vb.x2 + 30 && y > vb.y1 - 30 && y < vb.y2 + 30;
    const fits = (sx, sy, w, h) => {
        if (sx - w / 2 < 4 || sx + w / 2 > W - 4 || sy - h / 2 < 4 || sy + h / 2 > H - 4) return false;
        for (const b of placed) {
            if (Math.abs(sx - b[0]) < (w + b[2]) / 2 + 5 && Math.abs(sy - b[1]) < (h + b[3]) / 2 + 3) return false;
        }
        placed.push([sx, sy, w, h]);
        return true;
    };
    const addText = (cls, x, y, str, px) => {
        const p = toLocal(mapState.tx + x * mapState.k, mapState.ty + y * mapState.k);
        if (!fits(p.sx, p.sy, str.length * px * 1.02, px * 1.6)) return false;
        const t = mk('text', { class: `dai-map-lb ${cls}`, transform: `translate(${x} ${y}) scale(${u})`, 'font-size': px, 'stroke-width': Math.max(1.7, px / 7) });
        t.textContent = str;
        ov.appendChild(t);
        return true;
    };
    [...MAP_MAINS].sort((a, b) => b.a - a.a).forEach(m => {
        if (inView(m.cx, m.cy)) addText('main', m.cx, m.cy, m.n, z === 'far' ? 17 : z === 'mid' ? 19 : 21);
    });
    if (z !== 'far') {
        let got = 0;
        const lim = z === 'mid' ? 26 : 60;
        for (const s of [...MAP_SUBS].sort((a, b) => b.a - a.a)) {
            if (got >= lim) break;
            if (!inView(s.cx, s.cy)) continue;
            if (addText('sub', s.cx, s.cy, s.n, z === 'mid' ? 11.5 : 12.5)) got++;
        }
    }
    const pois = [...MAP_POIS].sort((a, b) => b.pr - a.pr);
    for (const p of pois) {
        if (!inView(p.x, p.y)) continue;
        if (z === 'far' && !p.pr) continue;
        const rad = z === 'far' ? 2.9 : z === 'mid' ? 3.1 : 3.5;
        const g = mk('g', { transform: `translate(${p.x} ${p.y}) scale(${u})` });
        const c = mk('circle', { class: `dai-map-poi${p.pr ? ' pri' : ''}`, 'data-mg': 'poi', 'data-mi': String(p.i), r: rad, 'stroke-width': Math.max(1.1, rad / 2.6) });
        c.addEventListener('click', ev => { ev.stopPropagation(); showCard('poi', p); });
        g.appendChild(c);
        ov.appendChild(g);
    }
    if (z === 'near') {
        let shown = 0;
        for (const p of pois) {
            if (shown >= 40) break;
            if (!p.pr || !inView(p.x, p.y)) continue;
            if (addText('poi', p.x, p.y - 9, p.n, 10.5)) shown++;
        }
    }
    const home = hereRegions().poi;
    if (home) {
        const g = mk('g', { transform: `translate(${home.x} ${home.y}) scale(${u})` });
        g.appendChild(mk('circle', { r: 11, fill: 'var(--dai-accent)', 'fill-opacity': '.12' }));
        g.appendChild(mk('circle', { class: 'dai-map-here-dot', r: 4.6 }));
        ov.appendChild(g);
    }
}

function applyView() {
    const { tx, ty, k } = mapState;
    const vp = document.getElementById('daiMapVp');
    if (vp) vp.setAttribute('transform', `translate(${tx} ${ty}) scale(${k})`);
    const z = k < 1.5 ? 'far' : k < 3.4 ? 'mid' : 'near';
    if (mapState.z !== z) {
        mapState.z = z;
        overlay()?.setAttribute('data-z', z);
    }
    const lbl = document.getElementById('daiMapZlabel');
    if (lbl) lbl.textContent = { far: '全图', mid: '中景', near: '近观' }[z];
    const pct = document.getElementById('daiMapZpct');
    if (pct) pct.textContent = String(Math.round(k * 100));
    const bar = document.getElementById('daiMapZbar');
    if (bar) bar.style.width = Math.min(100, Math.max(6, (k / 9) * 100)) + '%';
    applyPrecision();
    buildOverlayLabels();
}

function flyTo(mx, my, kk) {
    mapState.k = Math.min(18, Math.max(0.9, kk));
    mapState.tx = (MAP_VB.x + MAP_VB.w / 2) - mx * mapState.k;
    mapState.ty = (MAP_VB.y + MAP_VB.h / 2) - my * mapState.k;
    applyView();
}
function zoomAt(f, ux, uy) {
    const k = Math.min(18, Math.max(0.9, mapState.k * f));
    const mx = (ux - mapState.tx) / mapState.k, my = (uy - mapState.ty) / mapState.k;
    mapState.k = k;
    mapState.tx = ux - mx * k;
    mapState.ty = uy - my * k;
    applyView();
}
function zoomCenter(f) {
    const rect = rectOf();
    const u = toUser(rect.left + rect.width / 2, rect.top + rect.height / 2);
    zoomAt(f, u.x, u.y);
}

/* ---------------- 地标卡片 ---------------- */

const KIND_LABEL = { main: 'TERRITORY // 主域', sub: 'SUBDOMAIN // 子域', poi: 'LANDMARK // 地标' };

function showCard(kind, data) {
    if (!data) return;
    const card = overlay()?.querySelector('.dai-map-card');
    if (!card) return;
    card.classList.add('on');
    mapState.cardKind = kind;
    mapState.cardData = data;
    document.getElementById('daiMapCardKind').textContent = KIND_LABEL[kind] || 'POINT';
    document.getElementById('daiMapCardTitle').textContent = data.n || '';
    const subText = kind === 'main' ? `主域 · 约 ${data.a} 平方里`
        : kind === 'sub' ? `${data.m || '斗气大陆'} · 子域 · 约 ${data.a} 平方里`
            : [data.m, data.s].filter(Boolean).join(' · ') || '斗气大陆';
    document.getElementById('daiMapCardSub').textContent = subText;
    document.getElementById('daiMapCardBody').textContent = data.d || '此地暂无所载。';
    const nearBox = document.getElementById('daiMapCardNear');
    nearBox.innerHTML = '';
    const cx = kind === 'poi' ? data.x : data.cx, cy = kind === 'poi' ? data.y : data.cy;
    const near = MAP_POIS.filter(p => p !== data)
        .map(p => ({ p, dd: (p.x - cx) ** 2 + (p.y - cy) ** 2 }))
        .sort((a, b) => a.dd - b.dd).slice(0, 6).map(x => x.p);
    if (near.length) {
        nearBox.innerHTML = `<div class="hd">近旁</div>` + near.map(p => `<span class="tag" data-poi="${p.i}">${esc(p.n)}</span>`).join('');
        nearBox.querySelectorAll('.tag').forEach(el => el.addEventListener('click', () => {
            const p = MAP_POIS[Number(el.getAttribute('data-poi'))];
            if (p) { showCard('poi', p); flyTo(p.x, p.y, Math.max(4.2, mapState.k)); }
        }));
    }
}

function hideCard() {
    overlay()?.querySelector('.dai-map-card')?.classList.remove('on');
}

/* ---------------- 搜索 ---------------- */

function search(q) {
    const box = document.getElementById('daiMapHits');
    if (!box) return;
    const key = String(q || '').trim();
    box.innerHTML = '';
    if (!key) { box.classList.remove('on'); return; }
    const hits = MAP_POIS.filter(p => p.n.includes(key)).slice(0, 14);
    const subs = MAP_SUBS.filter(s => s.n.includes(key)).slice(0, 6);
    const rows = [...subs.map(s => ({ kind: 'sub', data: s })), ...hits.map(p => ({ kind: 'poi', data: p }))];
    if (!rows.length) {
        box.innerHTML = `<div class="hit none">没找到「${esc(key)}」</div>`;
        box.classList.add('on');
        return;
    }
    box.innerHTML = rows.map((r, i) => `<div class="hit" data-i="${i}"><b>${esc(r.data.n)}</b><span>${esc(r.kind === 'sub' ? (r.data.m || '') : (r.data.s || r.data.m || ''))}</span></div>`).join('');
    box.classList.add('on');
    box.querySelectorAll('.hit[data-i]').forEach(el => el.addEventListener('click', () => {
        const r = rows[Number(el.getAttribute('data-i'))];
        if (!r) return;
        showCard(r.kind, r.data);
        if (r.kind === 'poi') flyTo(r.data.x, r.data.y, 4.2);
        else flyTo(r.data.cx, r.data.cy, 2.6);
        box.classList.remove('on');
    }));
}

/* ---------------- 交互绑定 ---------------- */

function bindOnce() {
    const root = overlay();
    if (!root || mapState.bound) return;
    mapState.bound = true;

    document.getElementById('daiMapClose').addEventListener('click', closeMap);
    document.getElementById('daiMapZin').addEventListener('click', () => zoomCenter(1.35));
    document.getElementById('daiMapZout').addEventListener('click', () => zoomCenter(1 / 1.35));
    document.getElementById('daiMapZreset').addEventListener('click', () => { mapState.k = 1; mapState.tx = 0; mapState.ty = 0; mapState.focus = -1; applyFocus(); hideCard(); applyView(); });
    document.getElementById('daiMapCardClose').addEventListener('click', hideCard);
    document.getElementById('daiMapQ').addEventListener('input', ev => search(ev.target.value));
    document.getElementById('daiMapCardZoom').addEventListener('click', () => {
        const d = mapState.cardData;
        if (!d) return;
        flyTo(mapState.cardKind === 'poi' ? d.x : d.cx, mapState.cardKind === 'poi' ? d.y : d.cy, Math.max(4.6, mapState.k * 1.8));
    });
    document.getElementById('daiMapCardGo').addEventListener('click', () => {
        const d = mapState.cardData;
        if (!d) return;
        const box = document.querySelector('#send_textarea') || document.querySelector('#playerInput') || document.querySelector('textarea');
        if (!box) return;
        box.value = `前往${d.n}`;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        box.focus();
        closeMap();
    });

    const svg = document.getElementById('daiMapSvg');
    svg.addEventListener('wheel', ev => {
        ev.preventDefault();
        const u = toUser(ev.clientX, ev.clientY);
        zoomAt(ev.deltaY < 0 ? 1.14 : 1 / 1.14, u.x, u.y);
    }, { passive: false });
    svg.addEventListener('pointerdown', ev => {
        if (ev.target.closest('.dai-map-lb')) return;
        mapState.drag = { x: ev.clientX, y: ev.clientY, tx: mapState.tx, ty: mapState.ty };
        svg.setPointerCapture?.(ev.pointerId);
    });
    svg.addEventListener('pointermove', ev => {
        const d = mapState.drag;
        if (!d) return;
        const s = 1 / (ctmOf().a || 1);
        mapState.tx = d.tx + (ev.clientX - d.x) * s;
        mapState.ty = d.ty + (ev.clientY - d.y) * s;
        applyView();
    });
    const endDrag = () => { mapState.drag = null; };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);

    root.addEventListener('click', ev => {
        if (ev.target === root || ev.target.classList?.contains('dai-map-stage')) hideCard();
    });
    document.addEventListener('keydown', ev => {
        if (!mapState.open) return;
        if (ev.key === 'Escape') { ev.preventDefault(); closeMap(); }
    });
    window.addEventListener('resize', () => { if (mapState.open) applyView(); });
}

/* ---------------- 对外 ---------------- */

export function openMap({ here } = {}) {
    if (here) setMapHere(here);
    const root = buildOverlay();
    buildGeometry();
    paintFills();
    paintHome();
    renderLegend();
    bindOnce();
    document.getElementById('daiMapHereName').textContent = hereName();
    const hr = hereRegions();
    const sb = document.getElementById('daiMapHereSub');
    if (sb) {
        const parts = [hr.main, hr.sub].filter(Boolean);
        sb.textContent = parts.length ? parts.join(' · ') : '斗气大陆';
    }
    root.classList.add('on');
    mapState.open = true;
    mapState.k = 1; mapState.tx = 0; mapState.ty = 0; mapState.focus = -1; mapState.z = 'far';
    root.setAttribute('data-z', 'far');
    applyFocus();
    hideCard();
    applyView();
    return true;
}

export function closeMap() {
    const root = overlay();
    if (!root) return;
    root.classList.remove('on');
    mapState.open = false;
    document.getElementById('daiMapHits')?.classList.remove('on');
}

export function isMapOpen() { return !!mapState.open; }

/** 悬浮球信息窗要的那份摘要（rows/lists 结构跟其它 14 个窗一致）。 */
export function mapSnapshot() {
    const here = hereRegions();
    return {
        hereName: hereName(),
        main: here.main,
        sub: here.sub,
        mains: MAP_MAINS.map(m => ({ n: m.n, a: m.a, subs: MAP_SUBS.filter(s => s.m === m.n).length, pois: MAP_POIS.filter(p => p.m === m.n).length })),
        subs: MAP_SUBS.filter(s => !here.main || s.m === here.main).map(s => ({ n: s.n, m: s.m, a: s.a })),
        near: here.poi
            ? MAP_POIS.filter(p => p !== here.poi).map(p => ({ p, dd: (p.x - here.poi.x) ** 2 + (p.y - here.poi.y) ** 2 }))
                .sort((a, b) => a.dd - b.dd).slice(0, 8).map(x => x.p)
            : [],
        totalMains: MAP_MAINS.length,
        totalSubs: MAP_SUBS.length,
        totalPois: MAP_POIS.length,
    };
}

export { MAP_MAINS, MAP_SUBS, MAP_POIS, MAP_W, MAP_H };
