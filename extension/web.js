// 反转X · 任意网页翻译：右键菜单注入。两种模式——只看中文（译文顶替原文）、双语对照（原文在上、译文在下）。
// 只在用户点右键菜单时由后台注入（activeTab），不常驻任何网站。翻译请求走和 X 同一条后台长连接（同一服务链、同一份落盘缓存）。
(() => {
  if (window.__xbtw) return;

  // ---------------- 段落切分 ----------------
  // 行内标签：可以属于同一段话的。一个块元素的子孙全是行内内容，它就是一段（叶子块）；
  // 块里混着子块（比如 <li>文字<ul>…</ul></li>）时，把连续的行内内容当一段，译文插在这段后面。
  const INLINE = new Set('A ABBR B BDI BDO BR CITE CODE DATA DFN EM FONT I IMG KBD LABEL MARK Q S SAMP SMALL SPAN STRONG SUB SUP TIME U VAR WBR DEL INS SVG BUTTON INPUT PICTURE'.split(' '));
  // 没有可译文字、也不影响「是不是一段话」的：直接略过
  const NO_TEXT = new Set('SCRIPT STYLE NOSCRIPT TEMPLATE SVG IMG PICTURE VIDEO AUDIO CANVAS IFRAME OBJECT EMBED BR WBR INPUT BUTTON SELECT TEXTAREA MATH HEAD LINK META'.split(' '));
  // 整块不碰：代码块、导航菜单、可编辑区、标了不翻译的、隐藏的
  const SKIP_BLOCK = 'pre, nav, [role="navigation"], [role="menu"], [role="menubar"], [role="toolbar"], [contenteditable=""], [contenteditable="true"], [aria-hidden="true"], [hidden]';
  const SKIP_ANY = '[translate="no"], .notranslate';
  const BTN = 'a, button, [role="button"], [role="tab"], [role="link"], [role="menuitem"]';
  // 别的翻译工具（沉浸式、Chrome 整页翻译）插进来的译文，以及 X 页面上反转X 自己的节点
  const FOREIGN = 'font.notranslate, .immersive-translate-target-wrapper, [data-immersive-translate-translation-element-mark], [data-xbt]';

  const units = []; // {el, nodes|null, anchor, text, links, key, state, tr}
  let leafUnit = new WeakMap(); // 叶子块元素 → unit
  let runUnit = new WeakMap(); // 混合块里一段行内内容的第一个节点 → unit

  // 返回 2＝没有文字（图标、图片、隐藏的），不影响段落；1＝带文字的行内内容；0＝块（会把段落切开）
  function scan(el, out) {
    if (el.dataset && el.dataset.xbtw) return 2;
    const tag = el.tagName;
    if (NO_TEXT.has(tag)) return 2;
    const inl = INLINE.has(tag);
    if (el.matches(FOREIGN)) return 2;
    if (el.matches(SKIP_BLOCK)) return inl ? 1 : (el.matches('pre, nav, [role="navigation"], [role="menu"], [role="menubar"], [role="toolbar"], [contenteditable=""], [contenteditable="true"]') ? 0 : 2);
    if (el.matches(SKIP_ANY)) return inl ? 1 : 0;
    const flags = [];
    let all = true;
    let text = false;
    for (const c of el.children) { const f = scan(c, out); flags.push(f); if (f === 0) all = false; else if (f === 1) text = true; }
    if (all) {
      if (!text) for (const n of el.childNodes) if (n.nodeType === 3 && n.nodeValue.trim()) { text = true; break; }
      if (!text) return 2; // 整棵子树没有文字（比如图标的外层 div）：当作不存在
      if (inl) return 1;
      out.push({ el, nodes: null });
      return 0;
    }
    // 混合块：按子节点切出连续的行内段
    let run = [];
    let k = 0;
    const close = () => {
      const real = run.filter((n) => (n.nodeType === 1 ? n.__xbtwF === 1 : n.nodeValue.trim()));
      // 只有一个元素的段（比如单独一个链接、一个 span）：当成它自己的一段，译文放进它里面，它被藏起来时译文跟着藏
      if (real.length === 1 && real[0].nodeType === 1) out.push({ el: real[0], nodes: null });
      else if (real.length) out.push({ el, nodes: run });
      run = [];
    };
    for (const n of el.childNodes) {
      if (n.nodeType === 3) run.push(n);
      else if (n.nodeType === 1) { const f = flags[k++]; if (f) { n.__xbtwF = f; run.push(n); } else close(); }
    }
    close();
    return 0;
  }

  // ---------------- 抽正文（链接换成 <a0>…</a0>） ----------------
  function extract(nodes) {
    const links = [];
    let s = '';
    const walk = (n) => {
      if (n.nodeType === 3) { s += n.nodeValue; return; }
      if (n.nodeType !== 1) return;
      if ((n.dataset && n.dataset.xbtw) || n.matches(FOREIGN) || n.matches('[aria-hidden="true"], [hidden]')) return;
      const tag = n.tagName;
      if (tag === 'BR') { s += '\u0001'; return; }
      if (NO_TEXT.has(tag)) return;
      // 读屏专用文字（sr-only，「(opens in a new window)」这类）：1 像素见方，屏幕上看不到，不送翻
      if (n.offsetWidth <= 1 && n.offsetHeight <= 1 && n.getClientRects().length) return;
      if (tag === 'A' && n.textContent.trim() && !n.querySelector('a')) {
        const i = links.length;
        links.push(n);
        s += `<a${i}>`;
        n.childNodes.forEach(walk);
        s += `</a${i}>`;
        return;
      }
      n.childNodes.forEach(walk);
    };
    nodes.forEach(walk);
    s = s.replace(/\s+/g, ' ').replace(/ ?\u0001 ?/g, '\n').trim();
    s = s.replace(/<a(\d+)>\s*<\/a\1>/g, ''); // 空链接
    return { text: s, links };
  }

  // 要不要翻成中文：中文为主的段落不动；纯数字、单个词不翻（按钮、标签、导航残片）
  const HAN = /[㐀-鿿豈-﫿]/g;
  const WORD = /[A-Za-zÀ-ɏ]{2,}/g;
  const OTHER = /[Ѐ-ӿ֐-ۿ฀-๿぀-ヿ가-힯]/g;
  const plain = (t) => t.replace(/<\/?a\d+>/g, '').replace(/https?:\/\/\S+/g, ' ');
  function wantZh(text) {
    const t = plain(text);
    const h = (t.match(HAN) || []).length;
    const w = (t.match(WORD) || []).length;
    const o = (t.match(OTHER) || []).length;
    if (h >= 2 && h >= w + o / 2) return false;
    return w >= 2 || o >= 3;
  }
  // 选中文字：中文为主翻成英文，其他翻成中文
  const isZh = (t) => { const p = plain(t); const h = (p.match(HAN) || []).length; return h >= 1 && h >= (p.match(WORD) || []).length; };

  // ---------------- 状态与样式 ----------------
  let active = false;
  let mode = 'bilingual'; // normal | bilingual | off
  const root = document.documentElement;
  function setMode(m) {
    mode = m;
    root.classList.toggle('xbtw-normal', m === 'normal');
    root.classList.toggle('xbtw-off', m === 'off');
    pill.update();
    if (m !== 'off') { units.forEach((u) => { if (u.seen && u.state === 'new') enqueue(u); }); scheduleFlush(); }
  }

  const CSS = `
[data-xbtw="tr"]{display:block!important;margin:.3em 0 0!important;white-space:pre-line!important;min-width:0!important;max-width:100%!important;overflow-wrap:anywhere;}
[data-xbtw="tr"].xbtw-pending{opacity:.55;}
[data-xbtw="tr"] a{color:inherit;text-decoration:underline;text-underline-offset:2px;}
html.xbtw-off [data-xbtw="tr"]{display:none!important;}
html.xbtw-normal .xbtw-done{font-size:0!important;line-height:0!important;}
html.xbtw-normal .xbtw-done>:not([data-xbtw]){display:none!important;}
html.xbtw-normal .xbtw-done>[data-xbtw="tr"]{margin:0!important;font-size:var(--xbtw-fs)!important;line-height:var(--xbtw-lh)!important;}
html.xbtw-normal li.xbtw-done::marker{font-size:var(--xbtw-fs);}
html.xbtw-normal .xbtw-run-hide{display:none!important;}
`;
  function injectStyle() {
    if (document.getElementById('xbtw-style')) return;
    const st = document.createElement('style');
    st.id = 'xbtw-style';
    st.dataset.xbtw = 'style';
    st.textContent = CSS;
    (document.head || root).append(st);
  }

  // ---------------- 渲染 ----------------
  function build(tr, links) {
    const frag = document.createDocumentFragment();
    const text = (s) => { s = s.replace(/<\s*\/?\s*a\s*\d+\s*>/gi, ''); if (s) frag.append(s); };
    const re = /<a(\d+)>([\s\S]*?)<\/a\1>/g;
    let last = 0;
    let m;
    while ((m = re.exec(tr))) {
      text(tr.slice(last, m.index));
      const a = links[+m[1]];
      if (a && a.href) {
        const c = document.createElement('a');
        c.href = a.href;
        if (a.target) c.target = a.target;
        if (a.rel) c.rel = a.rel;
        c.className = a.className;
        c.textContent = m[2].replace(/<\s*\/?\s*a\s*\d+\s*>/gi, '');
        frag.append(c);
      } else text(m[2]);
      last = re.lastIndex;
    }
    text(tr.slice(last));
    return frag;
  }

  function render(u, tr, pending) {
    if (!u.out || !u.out.isConnected) {
      const o = document.createElement(u.nodes ? 'span' : 'font');
      o.dataset.xbtw = 'tr';
      o.setAttribute('translate', 'no');
      o.className = 'notranslate';
      if (u.nodes) {
        const last = u.nodes[u.nodes.length - 1];
        if (!last.isConnected || last.parentNode !== u.el) return;
        u.el.insertBefore(o, last.nextSibling);
      } else {
        // 只看中文模式要把原文字号压成 0，译文按原字号显示：先记下原来的字号和行高
        const cs = getComputedStyle(u.el);
        o.style.setProperty('--xbtw-fs', cs.fontSize);
        o.style.setProperty('--xbtw-lh', cs.lineHeight);
        u.el.append(o);
      }
      u.out = o;
    }
    u.out.textContent = '';
    u.out.append(build(tr, u.links));
    u.out.classList.toggle('xbtw-pending', !!pending);
    if (!pending) {
      if (u.nodes) u.nodes.forEach((n) => { if (n.nodeType === 1) n.classList.add('xbtw-run-hide'); });
      else u.el.classList.add('xbtw-done');
    }
  }

  function unrender(u) {
    if (u.out) { u.out.remove(); u.out = null; }
    if (u.nodes) u.nodes.forEach((n) => { if (n.nodeType === 1) n.classList.remove('xbtw-run-hide'); });
    else u.el.classList.remove('xbtw-done');
  }

  // ---------------- 发现段落 ----------------
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      (e.target.__xbtwUnits || []).forEach((u) => {
        // 读屏专用的隐藏文字（Skip to main content 这类 sr-only）、收起来的内容：屏幕上没面积，不翻
        const r = u.nodes ? runRect(u.nodes) : e.boundingClientRect;
        if (!r || r.width < 4 || r.height < 4) { u.state = 'tiny'; return; }
        u.seen = true;
        if (mode !== 'off') enqueue(u);
      });
    }
    scheduleFlush();
  }, { rootMargin: '900px 0px' });

  function runRect(nodes) {
    try {
      const rg = document.createRange();
      rg.setStartBefore(nodes[0]);
      rg.setEndAfter(nodes[nodes.length - 1]);
      return rg.getBoundingClientRect();
    } catch { return null; }
  }

  function discover() {
    if (!active || !document.body) return;
    const found = [];
    scan(document.body, found);
    for (const f of found) {
      const nodes = f.nodes || [...f.el.childNodes];
      const { text, links } = extract(nodes);
      if (text.length < 4 || !wantZh(text)) continue;
      // 按钮、导航链接里的短文字（Try ChatGPT、Log in、Learn more）不翻：意义不大，还会把按钮撑乱
      if ((plain(text).match(/\S+/g) || []).length <= 3 && (f.el.closest(BTN) || /^<a0>[\s\S]*<\/a0>$/.test(text))) continue;
      const map = f.nodes ? runUnit : leafUnit;
      const k = f.nodes ? f.nodes.find((n) => n.nodeType === 1 || n.nodeValue.trim()) : f.el;
      let u = map.get(k);
      if (u) {
        if (u.state === 'tiny') { u.state = 'new'; (f.el.__xbtwUnits = f.el.__xbtwUnits || []).push(u); io.observe(f.el); continue; }
        if (u.text === text) {
          // 页面重渲染把我们的译文节点弄丢了：用已有译文补回去，不再请求
          if (u.tr && (!u.out || !u.out.isConnected)) { u.out = null; render(u, u.tr); }
          continue;
        }
        unrender(u); // 原文变了：重新翻
        Object.assign(u, { nodes: f.nodes, text, links, key: 'web\u0001zh\u0001' + text, state: 'new', tr: '' });
      } else {
        // 页面重渲染换了节点、我们上次插的译文还挂着：先清掉，免得出现两份
        if (f.nodes) { const nx = f.nodes[f.nodes.length - 1].nextSibling; if (nx && nx.dataset && nx.dataset.xbtw === 'tr') nx.remove(); }
        else f.el.querySelectorAll(':scope > [data-xbtw="tr"]').forEach((n) => n.remove());
        u = { el: f.el, nodes: f.nodes, text, links, key: 'web\u0001zh\u0001' + text, state: 'new', tr: '', out: null, seen: false };
        map.set(k, u);
        units.push(u);
      }
      const hit = mem.get(u.key);
      if (hit !== undefined) { u.state = hit ? 'done' : 'same'; u.tr = hit; if (hit) render(u, hit); continue; }
      (f.el.__xbtwUnits = f.el.__xbtwUnits || []).push(u);
      io.observe(f.el);
    }
    pill.update();
  }

  let scanTimer = 0;
  const mo = new MutationObserver((recs) => {
    // 只是我们自己插入/改动译文节点引起的变化，不重扫
    const ours = (n) => n.nodeType === 1 && n.dataset && n.dataset.xbtw;
    const inOurs = (n) => { const p = n.nodeType === 1 ? n : n.parentElement; return p && p.closest && p.closest('[data-xbtw]'); };
    if (recs.every((r) => inOurs(r.target) || (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(ours)) || (r.type === 'attributes'))) return;
    // 节流不防抖：页面一直在变（计时器、跑马灯）时也要定期重扫，不能一直往后推
    if (!scanTimer) scanTimer = setTimeout(() => { scanTimer = 0; discover(); }, 500);
  });

  // ---------------- 请求队列 ----------------
  const MAX_INFLIGHT = 6;
  const MAX_ITEMS = 16;
  const MAX_CHARS = 3000;
  const mem = new Map(); // 本页内存缓存：key → 译文
  const queue = new Map(); // key → [unit...]
  const reqs = new Map();
  let reqSeq = 0;
  let inflight = 0;
  let flushTimer = 0;
  let port = null;
  let lastError = '';

  function enqueue(u) {
    if (u.state !== 'new') return;
    if (mem.has(u.key)) { u.tr = mem.get(u.key); u.state = u.tr ? 'done' : 'same'; if (u.tr) render(u, u.tr); return; }
    u.state = 'queued';
    const list = queue.get(u.key);
    if (list) list.push(u); else queue.set(u.key, [u]);
  }

  function getPort() {
    if (port) return port;
    port = chrome.runtime.connect({ name: 'xbt' });
    port.onMessage.addListener(onMsg);
    port.onDisconnect.addListener(() => {
      port = null;
      // 后台被回收：没回来的重新排队
      for (const b of reqs.values()) for (const it of b) if (!it.got) it.units.forEach((u) => { u.state = 'new'; enqueue(u); });
      reqs.clear();
      inflight = 0;
      scheduleFlush();
    });
    return port;
  }

  function scheduleFlush() { if (!flushTimer) flushTimer = setTimeout(flush, 30); }

  function flush() {
    flushTimer = 0;
    if (!active || mode === 'off') return;
    while (inflight < MAX_INFLIGHT && queue.size) {
      const batch = [];
      let chars = 0;
      for (const [key, us] of queue) {
        const live = us.filter((u) => u.el.isConnected);
        if (!live.length) { queue.delete(key); continue; }
        const len = live[0].text.length;
        if (batch.length && (batch.length >= MAX_ITEMS || chars + len > MAX_CHARS)) break;
        queue.delete(key);
        batch.push({ key, text: live[0].text, units: live, got: false });
        chars += len;
      }
      if (!batch.length) break;
      const req = ++reqSeq;
      reqs.set(req, batch);
      inflight++;
      try {
        getPort().postMessage({ type: 'batch', req, web: true, title: document.title.slice(0, 200), items: batch.map((b, i) => ({ id: i, key: b.key, to: 'zh', text: b.text })) });
      } catch (e) {
        reqs.delete(req);
        inflight--;
        if (!alive()) { pill.error('反转X刚更新过，刷新页面后再右键翻译'); return; }
        port = null;
        batch.forEach((b) => b.units.forEach((u) => { u.state = 'new'; enqueue(u); }));
        return scheduleFlush();
      }
    }
    pill.update();
  }

  function onMsg(m) {
    if (m.req && sel.req === m.req) return selMsg(m);
    const batch = reqs.get(m.req);
    if (!batch) return;
    if (m.type === 'partial' || m.type === 'item') {
      const b = batch[m.id];
      if (!b || b.got) return;
      if (m.type === 'item') {
        b.got = true;
        // 模型原样返回（人名、代码、作者栏这类没东西可译的）：不显示，免得原文旁边再重复一遍
        if (same(m.text, b.text)) { mem.set(b.key, ''); b.units.forEach((u) => { u.state = 'same'; if (u.out) unrender(u); }); return pill.update(); }
        mem.set(b.key, m.text);
        b.units.forEach((u) => { u.state = 'done'; u.tr = m.text; if (u.el.isConnected) render(u, m.text); });
      } else {
        const t = m.text.replace(/<\/?a?\d*$/, '');
        b.units.forEach((u) => { if (u.el.isConnected) render(u, t, true); });
      }
    } else if (m.type === 'done') {
      reqs.delete(m.req);
      inflight--;
      for (const b of batch) if (!b.got) b.units.forEach((u) => { u.state = 'failed'; if (u.out) unrender(u); });
      if (m.error) lastError = m.error;
      scheduleFlush();
    }
    pill.update();
  }

  const norm = (t) => plain(t).replace(/[\s\u2060\u200b]+/g, '').toLowerCase();
  const same = (a, b) => norm(a) === norm(b);
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };

  // ---------------- 右下角控制条 ----------------
  const pill = (() => {
    let host = null, sh = null;
    const ensure = () => {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.dataset.xbtw = 'pill';
      host.setAttribute('translate', 'no');
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;';
      sh = host.attachShadow({ mode: 'open' });
      sh.innerHTML = `<style>
        .p{display:flex;align-items:center;gap:6px;padding:5px 6px 5px 12px;border-radius:999px;background:#1A1A18;color:#fff;font:600 12px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);user-select:none}
        .n{color:#FFD23F;margin-right:2px;white-space:nowrap}
        .seg{display:flex;background:#33332F;border-radius:999px;padding:2px}
        .seg button{border:0;background:none;color:#BDB8AD;font:inherit;padding:5px 9px;border-radius:999px;cursor:pointer}
        .seg button[aria-pressed="true"]{background:#FFD23F;color:#1A1A18}
        .st{color:#BDB8AD;font-weight:400;min-width:0;white-space:nowrap}
        .st.err{color:#FF9B85}
        .x{border:0;background:none;color:#BDB8AD;font:inherit;font-size:15px;cursor:pointer;padding:2px 6px}
        .x:hover,.seg button:hover{color:#fff}
        .seg button[aria-pressed="true"]:hover{color:#1A1A18}
      </style><div class="p"><span class="n">反转X</span><div class="seg"><button data-m="normal" title="译文顶替原文">译文</button><button data-m="bilingual" title="原文在上、译文在下">双语</button><button data-m="off" title="看原文">原文</button></div><span class="st"></span><button class="x" title="关掉翻译，页面恢复原样">×</button></div>`;
      sh.querySelector('.seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.m); });
      sh.querySelector('.x').addEventListener('click', stop);
      (document.body || root).append(host);
    };
    let errText = '';
    return {
      update() {
        if (!active) return;
        ensure();
        sh.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === mode)));
        const st = sh.querySelector('.st');
        const busy = queue.size + [...reqs.values()].reduce((n, b) => n + b.filter((x) => !x.got).length, 0);
        const done = units.filter((u) => u.state === 'done').length;
        if (errText) { st.textContent = errText; st.className = 'st err'; return; }
        st.className = 'st';
        if (busy) st.textContent = `翻译中 ${busy}`;
        else if (!units.length) st.textContent = '这页没找到要翻的外文';
        else st.textContent = lastError ? '模型没连上，Google 顶上了' : `${done} 段`;
        st.title = lastError || '';
      },
      error(t) { errText = t; ensure(); this.update(); },
      remove() { if (host) host.remove(); host = null; },
    };
  })();

  function start(m) {
    if (!active) {
      active = true;
      injectStyle();
      discover();
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    setMode(m);
  }

  function stop() {
    active = false;
    mo.disconnect();
    io.disconnect();
    clearTimeout(scanTimer);
    scanTimer = 0;
    queue.clear();
    units.forEach((u) => { unrender(u); if (u.state !== 'done') u.state = 'new'; });
    units.length = 0;
    leafUnit = new WeakMap();
    runUnit = new WeakMap();
    root.classList.remove('xbtw-normal', 'xbtw-off');
    pill.remove();
  }

  // ---------------- 选中文字：气泡 ----------------
  const sel = { req: 0, host: null, sh: null, text: '' };
  function selClose() { if (sel.host) sel.host.remove(); sel.host = null; sel.req = 0; }
  function selShow(text, kind) {
    const body = sel.sh && sel.sh.querySelector('.b');
    if (!body) return;
    body.textContent = text;
    body.className = 'b' + (kind ? ' ' + kind : '');
  }
  function selection(text) {
    text = (text || String(window.getSelection() || '')).trim();
    if (!text) return;
    selClose();
    const r = window.getSelection().rangeCount ? window.getSelection().getRangeAt(0).getBoundingClientRect() : null;
    const host = document.createElement('div');
    host.dataset.xbtw = 'bubble';
    host.setAttribute('translate', 'no');
    host.style.cssText = 'all:initial;position:absolute;z-index:2147483647;';
    const W = Math.min(440, window.innerWidth - 24);
    const left = r && r.width ? Math.max(12, Math.min(r.left, window.innerWidth - W - 12)) : (window.innerWidth - W) / 2;
    const top = r && r.height ? (r.bottom + 8 + 220 > window.innerHeight && r.top > 240 ? r.top - 8 : r.bottom + 8) : 80;
    const above = r && r.height && top < r.bottom;
    host.style.left = left + window.scrollX + 'px';
    host.style.top = top + window.scrollY + 'px';
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>
      .c{box-sizing:border-box;width:${W}px;max-height:50vh;overflow:auto;background:#fff;color:#1A1A18;border:1.5px solid #1A1A18;border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.18);padding:10px 12px 10px 14px;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;${above ? 'transform:translateY(-100%);' : ''}}
      .h{display:flex;justify-content:space-between;align-items:center;font:600 12px/1 -apple-system,"PingFang SC",sans-serif;color:#66625A;margin-bottom:6px}
      .h span{background:#FFD23F;color:#1A1A18;border-radius:5px;padding:3px 6px}
      .h button{border:0;background:none;color:#66625A;font:inherit;cursor:pointer;padding:2px 4px}
      .h button:hover{color:#1A1A18}
      .b{white-space:pre-wrap;word-break:break-word}
      .b.wait{color:#66625A}.b.err{color:#A1301A}
    </style><div class="c"><div class="h"><span>反转X</span><div><button class="cp">复制</button><button class="x">×</button></div></div><div class="b wait">翻译中…</div></div>`;
    sh.querySelector('.x').addEventListener('click', selClose);
    sh.querySelector('.cp').addEventListener('click', (e) => {
      const t = sh.querySelector('.b').textContent;
      navigator.clipboard.writeText(t).then(() => { e.target.textContent = '已复制'; }, () => {});
    });
    host.addEventListener('mousedown', (e) => e.stopPropagation());
    (document.body || root).append(host);
    sel.host = host;
    sel.sh = sh;
    sel.text = '';
    const to = isZh(text) ? 'en' : 'zh';
    const key = 'web\u0001' + to + '\u0001' + text.replace(/\s+/g, ' ');
    if (mem.has(key)) return selShow(mem.get(key));
    sel.req = 1e9 + (++reqSeq);
    sel.key = key;
    try {
      getPort().postMessage({ type: 'batch', req: sel.req, web: true, title: document.title.slice(0, 200), items: [{ id: 0, key, to, text: text.slice(0, 8000) }] });
    } catch {
      selShow(alive() ? '没连上反转X后台，再试一次' : '反转X刚更新过，刷新页面后再试', 'err');
    }
  }
  function selMsg(m) {
    if (m.type === 'partial') selShow(m.text);
    else if (m.type === 'item') { sel.text = m.text; mem.set(sel.key, m.text); selShow(m.text); }
    else if (m.type === 'done' && !sel.text) selShow(m.error || '没译出来', 'err');
  }
  document.addEventListener('mousedown', (e) => { if (sel.host && !e.composedPath().includes(sel.host)) selClose(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') selClose(); }, true);

  function toast(text) {
    const n = document.createElement('div');
    n.dataset.xbtw = 'toast';
    n.textContent = text;
    n.style.cssText = 'all:initial;position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;background:#1A1A18;color:#fff;padding:10px 16px;border-radius:12px;font:14px/1.45 -apple-system,"PingFang SC",sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.28);';
    (document.body || root).append(n);
    setTimeout(() => n.remove(), 3500);
  }

  window.__xbtw = {
    run(m, selText) {
      if (selText !== undefined && m === 'selection') return selection(selText);
      if (/(^|\.)(x|twitter)\.com$/.test(location.hostname)) return toast('X 上反转X已经在自动翻译帖子，不用右键翻译整页');
      start(m === 'normal' ? 'normal' : 'bilingual');
    },
  };
})();
