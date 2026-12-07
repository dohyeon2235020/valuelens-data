// 커머스 · API — 위키미디어 커먼스 상품 사진 (참가격 상품 이미지)
// 참가격에는 상품 사진이 없어서, 커먼스에서 자유 라이선스 사진을 골라 붙여요.
//   · 상품마다 다른 사진: 상품명에 든 낱말(config/commons-terms.json, 긴 낱말 우선)로 영어 검색어를 정하고,
//     그 검색어로 찾은 사진들 중 아직 다른 상품이 쓰지 않은 사진을 하나씩 나눠 줘요.
//   · 낱말이 없으면 품목 검색어(config/chamgagyeok-items.json), 그것도 모자라면 품목·카테고리 사진 묶음에서 겹치지 않게 골라요.
//   · 품목에 고정해 둔 사진(file)은 그 품목의 첫 상품에 써요.
// 브랜드 제품 사진이 아니라 품목을 보여 주는 일반 사진이에요. 저작자·라이선스를 함께 저장해 사이트에 표시해요.
// 키가 필요 없어요. 한 번 정한 상품 사진은 검색어가 바뀌지 않는 한 그대로 둬요.
import { readJSON, exists, fetchJSON, sleep } from './lib.mjs';

export const meta = { id: 'commons_images', name: '위키미디어 커먼스 상품 사진', kind: 'commerce', type: 'api', provider: 'Wikimedia Commons (commons.wikimedia.org)', file: 'data/commerce/api/commons-images.json',
    note: '참가격 상품마다 다른 대표 사진 · 저작자·라이선스 표시' };

const UA = { 'User-Agent': 'ValueLens-data/1.0 (https://github.com/dohyeon2235020/valuelens-data; student project)' };
const API = 'https://commons.wikimedia.org/w/api.php';
const FREE = /^(CC0|Public domain|PD|CC BY(-SA)? ?[0-9.]+|CC BY(-SA)?$|Attribution|GFDL)/i;
// 사진 고르기: 제목에 검색어의 핵심 낱말이 있어야 하고, 광고·지도·박물관·사람·옛날 자료 같은 사진은 뺌
const STOP = new Set(['bottle','bottles','bag','bags','pack','box','can','cans','tube','korean','jar','sack','block','roll','rolls','carton','glass','of','and','the','a','cup','cups','bowl','stick','sticks','paste','powder','slices','slice','products','product','drink','spray','plain','red','green','white','brown','dark','raw','fresh']);
const BAD = /\b(advert\w*|ads?|billboard|museum|recall(ed)?|menstrua\w*|blood|feces|urine|nude|naked|corpse|dead|shrine|monuments?|monumento|rue|street|junction|aerial|mustang|radio|wall|painting|yale|mosaic|panel|tanker|mill|moulin|altstadt|skyline|thani|church|temple|station|vauxhall|portrait|appendage|terracotta|aryballos|antique|ancient|roman|vintage|historic\w*|test(s|ing)?|project|protest|demonstration|soldiers?|military|war|logo|map|diagram|chart|icon|flag|coat of arms|signature|screenshot|poster|stamps?|banknote|plan|svg|book|cover|magazine|newspaper|label|packaging design|factory|manufacturing|machine|truck|ship|boat|aircraft|train|car|building|house|village|city|town|bridge|river|mountain|beach|statue|grave|tomb|people|man|woman|girl|boy|children|player|team|band|concert|holding|trademark|specimen|cyclist|stage)\b/i;
const OLDYEAR = /\b1[0-9]{3}s?\b(?!\s?(ml|g|kg|l)\b)/i;
function good(title, term) {
    const t = title.replace(/\.(jpe?g|png|webp)$/i, '').replace(/[_()\-,.]/g, ' ');
    if (BAD.test(t) || OLDYEAR.test(t)) return false;
    const core = term.toLowerCase().split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
    if (!core.length) return true;
    const tl = t.toLowerCase();
    return core.some(w => tl.includes(w.replace(/s$/, '')));
}
const CAT_POOL = { food: ['packaged food grocery', 'korean food ingredients', 'supermarket food products'], life: ['household products', 'cleaning supplies'], beauty: ['cosmetics products', 'personal care products'] };
const strip = s => String(s || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/\s+/g, ' ').trim();
const nk = s => String(s).replace(/\s+/g, '');

function toPhoto(p, term) {
    const ii = p.imageinfo?.[0]; if (!ii) return null;
    const md = ii.extmetadata || {}, lic = strip(md.LicenseShortName?.value);
    if (!/image\/(jpeg|png|webp)/.test(ii.mime || '') || !FREE.test(lic) || /NC|ND/.test(lic)) return null;
    if ((ii.width || 0) < 400 || (ii.height || 0) < 300) return null;
    const title = p.title.replace(/^File:/, '');
    return { image: ii.thumburl || ii.url, sourceUrl: ii.descriptionurl, title, artist: strip(md.Artist?.value).slice(0, 120) || '작자 미상', license: lic, term };
}
async function query(params) {
    const q = new URLSearchParams({ action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: '640', origin: '*', ...params });
    const d = await fetchJSON(`${API}?${q}`, { headers: UA });
    return Object.values(d.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
}
// 검색어 하나로 쓸 수 있는 사진 목록 (제목에 검색어가 든 사진 먼저, 그다음 일반 검색)
const poolCache = {};
let calls = 0;
async function pool(term, need = 25) {
    if (poolCache[term]) return poolCache[term];
    const out = [], seen = new Set();
    for (const s of [`intitle:"${term}" filetype:bitmap`, `${term} filetype:bitmap`]) {
        try { const pages = await query({ generator: 'search', gsrsearch: s, gsrnamespace: '6', gsrlimit: '50' }); calls++;
            for (const p of pages) { const ph = toPhoto(p, term); if (ph && !seen.has(ph.title) && good(ph.title, term)) { seen.add(ph.title); out.push(ph); } } }
        catch (e) { /* 다음 검색으로 */ }
        await sleep(process.env.FAST ? 0 : 250);
        if (out.length >= need) break;
    }
    // 핵심 낱말이 더 많이 든 사진 먼저
    const core = term.toLowerCase().split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
    const score = t => core.filter(w => t.toLowerCase().includes(w.replace(/s$/, ''))).length;
    out.sort((a, b) => score(b.title) - score(a.title));
    return (poolCache[term] = out);
}
async function pinned(file, term) {
    try { const pages = await query({ titles: 'File:' + file }); calls++; await sleep(process.env.FAST ? 0 : 250); return pages.map(p => toPhoto(p, file)).find(Boolean) || null; }
    catch (e) { return null; }
}

export async function run() {
    const cfg = readJSON('config/chamgagyeok-items.json');
    const terms = readJSON('config/commons-terms.json').terms.map(([k, v]) => [nk(k), v]).sort((a, b) => b[0].length - a[0].length);
    const itemCfg = Object.fromEntries([...cfg.items, ...Object.values(cfg.fallback)].map(i => [i.item, i]));
    const catOfItem = Object.fromEntries(cfg.items.map(i => [i.item, i.cat]));
    Object.entries(cfg.fallback).forEach(([cat, f]) => { catOfItem[f.item] = cat; });
    const prev = exists(meta.file) ? readJSON(meta.file) : {};
    const cg = exists('data/commerce/api/chamgagyeok.json') ? readJSON('data/commerce/api/chamgagyeok.json') : null;
    const list = (cg?.products || []).map(p => ({ code: p.code, name: p.name, item: p.item, cat: p.category || catOfItem[p.item] || 'food' }));
    if (!list.length) throw new Error('참가격 상품 목록이 없어요 (chamgagyeok 수집 먼저).');

    // 상품별 검색어: 상품명 낱말 → 품목 검색어
    list.forEach(p => { const n = nk(p.name); const hit = terms.find(([k]) => n.includes(k)); p.term = hit ? hit[1] : (itemCfg[p.item]?.commons || CAT_POOL[p.cat][0]); });

    const need = {}; list.forEach(p => { need[p.term] = (need[p.term] || 0) + 1; });
    const used = new Set(), products = {};
    let kept = 0, found = 0, broad = 0;
    // 1) 이전에 정한 사진 유지 (검색어가 같고 다른 상품과 겹치지 않을 때)
    for (const p of list) {
        const old = prev.products?.[p.code];
        if (old && old.term === p.term && !used.has(old.title) && (good(old.title, p.term) || old.title === itemCfg[p.item]?.file)) { products[p.code] = old; used.add(old.title); kept++; }
    }
    // 2) 품목 고정 사진은 그 품목 첫 상품에
    for (const p of list) {
        if (products[p.code]) continue;
        const f = itemCfg[p.item]?.file; if (!f || used.has(f)) continue;
        const ph = await pinned(f, p.term);
        if (ph && !used.has(ph.title)) { products[p.code] = { ...ph, term: p.term }; used.add(ph.title); found++; }
    }
    // 3) 나머지: 상품 검색어 → 품목 검색어 → 카테고리 묶음 순으로, 아직 안 쓴 사진
    const missing = [];
    for (const p of list) {
        if (products[p.code]) continue;
        const tries = [p.term, itemCfg[p.item]?.commons, ...CAT_POOL[p.cat]].filter((t, i, a) => t && a.indexOf(t) === i);
        let pick = null;
        for (const [i, t] of tries.entries()) {
            pick = (await pool(t, (need[t] || 1) + 4)).find(ph => !used.has(ph.title));
            if (pick) { if (i > 0) broad++; break; }
        }
        if (pick) { products[p.code] = { ...pick, term: p.term }; used.add(pick.title); found++; }
        else missing.push(p.name);
    }
    if (!Object.keys(products).length) throw new Error('사진을 하나도 찾지 못했어요.');
    // 가상 상품 중 사진이 겹치는 것 (config/commons-terms.json의 virtual)
    const virtual = {};
    for (const [id, term] of readJSON('config/commons-terms.json').virtual || []) {
        const old = prev.virtual?.[id];
        const pick = old && old.term === term && !used.has(old.title) && good(old.title, term) ? old : (await pool(term)).find(ph => !used.has(ph.title));
        if (pick) { virtual[id] = { ...pick, term }; used.add(pick.title); }
    }
    // 품목 대표 사진 (예전 사이트 호환): 그 품목 첫 상품의 사진
    const items = {};
    list.forEach(p => { if (!items[p.item] && products[p.code]) items[p.item] = products[p.code]; });
    const n = Object.keys(products).length;
    return { status: 'ok', count: n,
        message: `상품 사진 ${n}/${list.length}개 · 모두 다른 사진 (새로 ${found} · 유지 ${kept}${broad ? ` · 넓은 검색어로 찾음 ${broad}` : ''}${missing.length ? ` · 못 찾음 ${missing.length}` : ''}) · 검색 ${calls}회`,
        data: { products, items, virtual, missing } };
}
