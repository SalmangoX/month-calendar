/* 月历 · 日历页：月（逐周滚动，固定 6 行）/ 周 / 年视图 + 当日预览 */
(() => {
  'use strict';
  const MC = window.MC, UI = MC.UI, $ = UI.$, esc = MC.esc;
  const Cal = (MC.Cal = {});

  const vp = $('#calViewport'), track = $('#calTrack'), body = $('#calBody'), preview = $('#preview');
  const BUF = 12; // 月视图上下各预渲染 12 周，快速甩动也不会滑到尽头
  const now0 = new Date();
  let view = ['year', 'month', 'week'].includes(MC.settings.view) ? MC.settings.view : 'month';
  document.body.classList.toggle('cal-m', view === 'month');   // 月视图铺到屏幕最顶上（styles.css），一打开就要对
  let anchor = MC.weekStartOf(new Date(now0.getFullYear(), now0.getMonth(), 1)); // 月视图最上面一行的周起始日
  let weekAnchor = MC.weekStartOf(now0);
  let year = now0.getFullYear();
  let selected = MC.todayStr();
  let previewOpen = false;
  // 月视图的日卡片浮在日历上、贴着选中的那一行（2026-11-24 用户定的）：pvMode = 'down'（从那一行下边往下展开）/ 'up'（在那一行上边往上展开）
  let pvMode = null, pvRow = 0, pvBase = null;   // pvBase：为了展开挪过一行时，挪之前的位置（收起时滑回去）
  let W = 0, H = 0, rowH = 0, maxChips = 2, withMore = 1, animating = false;
  let mvT = 0, mvY = null, moving = false;   // 月视图在动：星期条和虚线月框一起变淡（markMoving / endMoving）
  let focus = { y: now0.getFullYear(), m: now0.getMonth() };

  Cal.selected = () => selected;
  Cal.view = () => view;

  // ---------- 尺寸 ----------
  // 打开当天预览时，日历区域变矮：每一周还是原来的高度（不压扁），只是少显示几周，可以照常上下滚动
  let fullH = 0;
  let TOP = 0;      // 月视图顶部留白（styles.css 的 --cal-top，现在是 0：日历整页铺满）
  let coverTop = 0; // 顶部悬浮的月份胶囊 + 星期条挡住的高度（相对日历区顶部）
  let firstOpenDone = false;
  let probe = null;   // 量安全区顶部高度（env() 在 JS 里读不到数值）
  const safeTop = () => {
    if (!probe) {
      probe = document.createElement('div'); probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:var(--safe-t);visibility:hidden;pointer-events:none'; document.body.appendChild(probe);
      // 安全区变了（Mac App 在网页加载完后才把 --safe-t 改成 28px 给红黄绿按钮）：重新排，吸附线、胶囊和星期条跟着更新。
      // measKey 要清掉：视口大小没变，不清的话 measure() 直接沿用旧尺寸，吸附线不动
      try { let h0 = probe.offsetHeight; new ResizeObserver(() => { if (probe.offsetHeight !== h0) { h0 = probe.offsetHeight; measKey = ''; if (Cal.refresh) Cal.refresh(); } }).observe(probe); } catch (e) {}
    }
    return probe.offsetHeight;
  };
  // 性能：量尺寸要读布局（逼浏览器当场把整页排一遍），以前每次重画月视图（切换日历、勾选完成、改设置……）都量一遍，可尺寸几乎不变。
  // 视口大小由 ResizeObserver 记下（它在排版之后才通知，读它不逼排版）；视口、窗口、视图、卡片状态都没变就沿用上次量的
  let measKey = '', vpSize = '';
  try { new ResizeObserver(es => { const r = es[es.length - 1].contentRect; vpSize = Math.round(r.width) + 'x' + Math.round(r.height); }).observe(vp); } catch (e) { vpSize = null; }
  // 窗口尺寸也在 resize 时记下：安卓 WebView 里读 innerWidth / innerHeight 会逼浏览器当场把整页样式和排版算一遍
  // （切换日历刚改了 body 的属性，这一遍要几十毫秒，新内容放进来后还得再算一遍，等于白算）
  let winSize = innerWidth + 'x' + innerHeight;
  addEventListener('resize', () => { winSize = innerWidth + 'x' + innerHeight; });
  function measure() {
    document.body.classList.toggle('cal-m', view === 'month');
    document.body.classList.toggle('cal-w', view === 'week');   // 周视图：列的顶上让开悬浮的月份胶囊
    const pv = body.classList.contains('previewing') && !body.classList.contains('pv-float');   // 月视图的卡片浮在上面，日历不缩
    const key = vpSize == null ? '' : `${vpSize}|${winSize}|${view}|${pv}`;
    if (key && key === measKey && rowH) return;
    measKey = key;
    W = vp.clientWidth; H = vp.clientHeight;
    if (!pv || !fullH) fullH = pv ? H / 0.52 : H;
    // 月视图的日历区一直铺到屏幕最顶上（灵动岛、状态栏后面也画日历），行的位置往下让开安全区那一段，和以前一样
    const base = (parseFloat(getComputedStyle(vp).getPropertyValue('--cal-top')) || 0) + (view === 'month' ? safeTop() : 0);
    // 月份胶囊、星期条往下让了 --cal-drop：月视图的行也整体往下挪同样多，行高还按原来的算（格子大小不变）
    // 再加 --cal-shift（用户在效果图里调的整体上移，灵动岛那一段也露出日期）
    const rs = getComputedStyle(document.documentElement), px = k => parseFloat(rs.getPropertyValue(k)) || 0;
    TOP = base + (view === 'month' ? px('--cal-drop') + px('--cal-shift') : 0);
    const rowH0 = rowH;
    rowH = Math.max(0, (pv ? fullH : H) - base) / 6.5;
    // 行高变了（iPhone 刚打开时网页的尺寸 / 安全区在第一帧之后才定下来、转屏、改窗口大小）：滚动量按行数换算过去，
    // 行还落在原来那条格线上。不然吸附线（标题板底边）跟着新行高挪了、行还停在旧位置，第一行顶上的线被标题板盖住一截
    if (rowH0 && rowH && rowH !== rowH0) scrollY *= rowH / rowH0;
    // 【联动:顶部悬浮】见 CLAUDE.md「联动分组」
    // 吸附线 = 默认状态下本周那一行的顶边（月视图打开时当月第一行停在第二行的位置：TOP + rowH）。
    // 星期条的底边在吸附线上方 4px；月份胶囊的中线在最上面那行第一、第二条事件中间（格子大小、行的位置都不变）
    if (view === 'month' && !pv) {
      // 用布局位置（offsetTop）算，不受页面切换时缩放 / 位移动画的影响（Mac 上从今日页回来时量到一半会偏）
      const pc = $('#page-cal'); let y0 = 0;
      for (let e = vp; e && e !== pc; e = e.offsetParent) y0 += e.offsetTop;
      const snap = y0 + TOP + rowH;
      // 月份胶囊（高 36）的水平中线：最上面那一行（吸附线上面那行）里第一条和第二条事件中间（--ct 是第一条事件的顶，事件条高 --chip-h、间距 2）
      const wr = vp.querySelector('.wrow'), ct = (wr && parseFloat(getComputedStyle(wr).getPropertyValue('--ct'))) || 39;
      const wkY = Math.round(snap - 4 - 24), pillY = Math.round(snap - rowH + ct + px('--chip-h') + 1 - 18);
      // 【联动:底部悬浮控件】最下面那一行（露出一部分的那行）的顶边离屏幕底多远：行都落在整行的格线上，滚动时这条线的位置不变。
      // 安卓的原生时钟胶囊、logo 按它抬高，整个落在这条线上面、当月的虚线框里（iPhone 本来就在里面，不读它）
      { const k = Math.max(1, Math.floor((H - TOP - 1) / rowH)), line = pc.offsetTop + y0 + TOP + k * rowH;
        const fl = Math.max(0, Math.round(innerHeight - line)), R = document.documentElement;
        R.style.setProperty('--d2-floor', fl + 'px');
        // 网页 / 安卓的悬浮控件也按这条线抬：时钟胶囊（圆面比热区底边高 6）底边离线至少 4px，整个在当月虚线框里。
        // iPhone / Mac 的原生控件不抬（本来就在框里），网页这份也不动，今日页从它展开的位置才对得上
        if (!R.classList.contains('in-ios') && !R.classList.contains('in-mac')) {
          const d2 = $('#dock2'), d2b = d2 ? parseFloat(getComputedStyle(d2).bottom) || 0 : 0;
          R.style.setProperty('--d2-lift-base', Math.max(40, Math.round(fl + 4 - 6 - d2b)) + 'px');
        } }
      if (pc.style.getPropertyValue('--wk-y') !== wkY + 'px' || pc.style.getPropertyValue('--pill-y') !== pillY + 'px' || pc.style.getPropertyValue('--snap-y') !== Math.round(snap) + 'px') {
        pc.style.setProperty('--wk-y', wkY + 'px'); pc.style.setProperty('--pill-y', pillY + 'px');
        pc.style.setProperty('--snap-y', Math.round(snap) + 'px');   // 顶部标题板的底边就落在吸附线上
        requestAnimationFrame(() => { try { paintMood(); } catch (e) {} });   // 光心跟着星期条走
      }
    }
    { const wd = $('#weekdays'), r = wd && wd.getBoundingClientRect(); coverTop = r && r.height ? Math.max(TOP, r.bottom - vp.getBoundingClientRect().top) : TOP; }
    const head = 39 + 3; // 数字区 + 底部留白
    maxChips = Math.max(1, Math.floor((rowH - head + 2) / 17));
    withMore = Math.floor((rowH - head - 12 + 2) / 17);
    room = rowH - head; tw = (W - 4) / 7 - 8;
    document.documentElement.style.setProperty('--rowh', rowH + 'px');
    if (!firstOpenDone) { firstOpenDone = true; scrollY = -rowH; }   // 打开时当月第一行也在半行处
  }
  // 时间文字宽度：用 canvas 量，判断一行放不放得下
  let room = 0, tw = 0, mctx = null;
  const textW = t => {
    if (!mctx) { mctx = document.createElement('canvas').getContext('2d'); mctx.font = `500 9px ${getComputedStyle(document.body).fontFamily}`; }
    return mctx.measureText(t).width;
  };
  const rangeOf = e => MC.fmtRange(e.time, e.endTime);
  const oneLine = e => textW(rangeOf(e)) <= tw - 2;
  function setT(x, y) { track.style.transform = `translate3d(${x}px,${y}px,0)`; try { updateBack(); } catch (e) {} }
  // 今天不在屏幕上（滑到了别的周、月、年）：在加号上方显示「回到今天」
  let backShown = false, barPx = null;
  function barSpace() { // 底部导航栏挡住的高度（--bar-space 换算成像素）
    if (barPx == null) { const d = document.createElement('div'); d.style.cssText = 'position:absolute;visibility:hidden;height:var(--bar-space)'; document.body.appendChild(d); barPx = d.offsetHeight; d.remove(); }
    return barPx;
  }
  function updateBack() {
    const n = new Date();
    let away;
    if (document.body.dataset.kind === 'days') { if (backShown) { backShown = false; $('#calBack').hidden = true; } return; } // 纪念日历的日历页有自己的翻月，不要「回到今天」
    if (view === 'week') away = MC.ymd(weekAnchor) !== MC.ymd(MC.weekStartOf(n)) || Math.abs(pagePos) > W / 2;
    else if (view === 'year') away = true;   // 年视图里一直给返回键：点了回到今天所在的月视图
    else {
      const top = MC.addDays(anchor, 7 * Math.round(scrollY / (rowH || 1)));
      // 本周那一行要整行露在导航栏上面才算看得到：压在导航栏下面、只露一截也给返回
      const off = scrollY - Math.round(scrollY / (rowH || 1)) * rowH;
      const row = Math.round((MC.weekStartOf(n) - top) / (7 * 864e5)), rowTop = TOP + row * rowH - off;
      away = rowTop < coverTop - 4 ||   // 本周那一行被顶上的月份胶囊 / 星期条挡住（滑到了最上面一行）也算看不到
         rowTop + rowH > H - (body.classList.contains('previewing') ? 0 : barSpace()) + 2 || focus.y !== n.getFullYear() || focus.m !== n.getMonth(); // 看的是别的月份也算
    }
    if (selected !== MC.todayStr()) away = true;   // 选中的不是今天（今天就在屏幕上也算）：也给「回到今天」
    if (away === backShown) return;
    backShown = away; $('#calBack').hidden = !away;
  }
  $('#calBack').onclick = () => goToday();

  // ---------- 月视图 ----------
  let scrollY = 0; // 相对 anchor 的滚动量（像素，正数 = 往后的周）
  function computeFocus() {
    const counts = new Map();
    const top = MC.addDays(anchor, 7 * Math.round(scrollY / (rowH || 1)));
    for (let i = 0; i < 42; i++) {
      const d = MC.addDays(top, i), k = d.getFullYear() * 12 + d.getMonth();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    let best = null, bc = -1;
    for (const [k, c] of counts) if (c > bc) { bc = c; best = k; }
    focus = { y: Math.floor(best / 12), m: best % 12 };
  }
  // ---------- 跨天的全天事件：在一周里拉成一条不断的横条 ----------
  const spans = e => e.days > 1 && !e.time;
  // 给一周 7 天排位置：跨天事件先占上面的行（开始早、跨得长的在上），单天事件依次填进空位
  function layWeek(days) {
    const evsBy = days.map(ds => MC.eventsOn(ds));
    const multi = new Map();
    evsBy.forEach((evs, c) => evs.forEach(e => {
      if (!spans(e)) return;
      const m = multi.get(e.id);
      if (m) m.c1 = c; else multi.set(e.id, { e, c0: c, c1: c });
    }));
    const bars = [...multi.values()].sort((a, b) => (a.c0 - b.c0) || ((b.c1 - b.c0) - (a.c1 - a.c0)) || MC.cmp(a.e, b.e));
    const occ = days.map(() => []);
    for (const b of bars) {
      let s = 0;
      for (;;) { let free = true; for (let c = b.c0; c <= b.c1; c++) if (occ[c][s]) { free = false; break; } if (free) break; s++; }
      b.slot = s;
      for (let c = b.c0; c <= b.c1; c++) occ[c][s] = b;
    }
    evsBy.forEach((evs, c) => evs.forEach(e => {
      if (multi.has(e.id)) return;
      let s = 0; while (occ[c][s]) s++;
      occ[c][s] = { e };
    }));
    return { evsBy, bars, occ };
  }
  // 色条上的标题：连续的中文包进 .cj（只有中文小一号，英文、数字不变，2026-11-24 用户定的）；放不下时右端几像素淡出（fadeOverflow）。
  // 不再多包一层：每多一个 span，几百个色条每次重画都慢一截（安卓模拟器实测两层 span 慢约 10%）
  const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]+/g;
  const chipText = s => esc(s).replace(CJK, m => `<span class="cj">${m}</span>`);
  // 放不下的标题右端淡出（用户要的：被截断的地方别一刀切，带一点虚化）。
  // 不用 mask-image：几百个遮罩在安卓上每个都要单独开一层离屏画，滑动时慢帧更慢（2026-11-24 模拟器实测 90 分位多 25–35ms）。
  // 现在：画完、浏览器空闲时，只对放不下的色条找出截断处最后 FADE_W px 里的那一两个字，按离边多近把字色调透明（越靠边越淡）。
  // 只是普通文字换了个带透明度的颜色，不开新层，画起来和不淡出一样省；量和改都在空闲时分批做，不拖慢画月视图、滑动
  const FADE_W = 7, FADE_MIN = .45;   // 2026-11-25 用户嫌太淡、正常大小下看不见字：只淡最后 7px，最淡也留 45%
  // 分日历那种「淡底 + 同色字」的色条（.sub、子日历里的）本来对比就低，再淡到 45% 像糊掉了（2026-11-25 用户说）：只淡最后 5px、最淡留 72%
  const FADE_SUB_W = 5, FADE_SUB_MIN = .72;
  let fadeJob = 0;
  // 切换日历这类整页淡入时，空闲活（补画缓冲行、色条淡出）先停一停，等动画播完再做：不然它们改了 DOM，下一帧又要重算样式排版，淡入一路掉帧
  let holdTo = 0;
  Cal.hold = ms => { holdTo = Math.max(holdTo, performance.now() + ms); };
  const held = () => performance.now() < holdTo;
  const idle = window.requestIdleCallback ? (f => requestIdleCallback(f, { timeout: 600 })) : (f => setTimeout(() => f({ timeRemaining: () => 8 }), 120));
  const unidle = window.cancelIdleCallback ? cancelIdleCallback : clearTimeout;
  // 量：返回之后要做的改动（一批先全部量完再一起改，不来回触发排版）
  function fadeChip(ct, rg) {
    const soft = ct.classList.contains('sub') || !!document.body.dataset.cal, FW = soft ? FADE_SUB_W : FADE_W, FM = soft ? FADE_SUB_MIN : FADE_MIN;
    const edge = ct.getBoundingClientRect().right - (parseFloat(getComputedStyle(ct).paddingRight) || 0);   // 字被截断的位置：色条内容区的右边
    const chars = [], w = document.createTreeWalker(ct, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) for (let i = 0; i < n.length; i++) { const c = n.data.charCodeAt(i); if (c < 0xDC00 || c > 0xDFFF) chars.push([n, i, c >= 0xD800 && c < 0xDC00 ? 2 : 1]); }
    const box = k => { const [n, i, l] = chars[k]; rg.setStart(n, i); rg.setEnd(n, i + l); return rg.getBoundingClientRect(); };
    let lo = 0, hi = chars.length;   // 二分找第一个右边进入淡出区的字
    while (lo < hi) { const m = (lo + hi) >> 1; if (box(m).right > edge - FW) hi = m; else lo = m + 1; }
    const hits = [];
    for (let k = lo; k < chars.length; k++) {
      const b = box(k); if (b.left >= edge) break;
      const a = Math.min(1, FM + (1 - FM) * Math.max(0, (edge - (b.left + b.right) / 2) / FW));   // 字的中心离边越近越淡（最淡 FM）
      if (a < .98) hits.push([k, a]);
    }
    return () => {
      for (let j = hits.length - 1; j >= 0; j--) {   // 从后往前拆文字节点，前面的偏移不受影响
        const [k, a] = hits[j], [n, i, l] = chars[k];
        const mid = n.splitText(i); mid.splitText(l);
        const s = document.createElement('span'); s.className = 'fd'; s.style.setProperty('--fa', Math.round(a * 100) + '%');
        mid.replaceWith(s); s.appendChild(mid);
      }
    };
  }
  function fadeOverflow(root) {
    if (fadeJob) unidle(fadeJob);
    let list = null;
    const run = dl => {
      fadeJob = 0;
      if (!root.isConnected) return;
      if (held()) { fadeJob = idle(run); return; }
      if (!list) { const all = [...root.querySelectorAll('.chip:not(.gap)')], ov = all.map(s => s.scrollWidth > s.clientWidth + 1); list = all.filter((s, i) => ov[i]); }   // 先一次读完宽度（周视图的事件块会换行，不会算成放不下）
      const rg = document.createRange(), writes = [];
      while (list.length && dl.timeRemaining() > 3) writes.push(fadeChip(list.shift(), rg));   // 一次只做到这一帧空闲用完，剩下的下次空闲再做
      writes.forEach(f => f());
      if (list.length) fadeJob = idle(run);
    };
    fadeJob = idle(run);
  }
  // 分日历（记录日历、纪念日历）的事件在主日历里显示时，也用分日历那种「左边一根竖条 + 淡底 + 同色字」（.sub），和主日历自己的事件分开（用户定的）
  const subCls = e => (e.cal && !document.body.dataset.cal ? ' sub' : '');
  const chipHTML = (e, cls = '', style = '') =>
    `<div class="chip${cls}${subCls(e)}${MC.toneCls(e)}${MC.doneOf(e) ? ' done' : ''}" style="${MC.toneVars(e)}${style}">${chipText(e.title)}</div>`;
  // 一天的格子：跨天横条的位置留空，单天事件放在自己的行上
  // 放得下就全显示；放不下时留一行显示「+n」，空间太小则只显示一行
  // 有时间的事件：高度够就在色条下面加一行时间（先试完整时间段，不够就每个只占一行），
  // 再不够就在色条右端点一个小点，表示「这个事件有具体时间」
  function cellChips(occ, lim) {
    if (!occ.length) return '';
    const shown = Math.min(lim, occ.length);
    let hidden = 0;
    for (let s = lim; s < occ.length; s++) if (occ[s]) hidden++;
    const more = hidden && withMore >= 1;
    // 时间行会把下面的东西往下推，所以只给最后一条跨天横条下面的事件加（横条是按行号绝对定位的）
    let lastBar = -1;
    for (let s = 0; s < shown; s++) if (occ[s] && 'slot' in occ[s]) lastBar = s;
    const timed = [];
    for (let s = lastBar + 1; s < shown; s++) if (occ[s] && occ[s].e.time) timed.push(s);
    const base = 17 * shown - 2 + (more ? 14 : 0);
    let mode = '';
    if (timed.length && !hidden) {
      const full = timed.reduce((n, s) => n + 2 + (oneLine(occ[s].e) ? 11 : 22), 0);
      mode = base + full <= room ? 'full' : base + 13 * timed.length <= room ? 'short' : '';
    }
    let h = '';
    for (let s = 0; s < shown; s++) {
      const it = occ[s];
      if (!it || 'slot' in it) { h += '<div class="chip gap"></div>'; continue; } // 有 slot 的是跨天横条
      const e = it.e, tm = e.time && (!mode || s <= lastBar);
      h += chipHTML(e, tm ? ' tm' : '');
      if (e.time && mode && s > lastBar) {
        const one = mode === 'short' || oneLine(e);
        const t = mode === 'full' ? MC.fmtRange(e.time, e.endTime, '–\u200b') : oneLine(e) ? rangeOf(e) : MC.fmtTime(e.time);
        h += `<div class="ctime${one ? ' one' : ''}${MC.doneOf(e) ? ' done' : ''}">${esc(t)}</div>`;
      }
    }
    if (more) h += `<div class="more">+${hidden}</div>`;
    return h;
  }
  const limitOf = occ => (occ.length <= maxChips ? occ.length : Math.max(1, withMore));
  // 横条：在被「+n」挡住的日子断开，其余连成一整条；从上周延续过来 / 延续到下周的一端是平的
  function barsHTML(lay, days, lims) {
    let h = '';
    for (const b of lay.bars) {
      const e = b.e, first = e.date, last = MC.endDate(e);
      let c = b.c0;
      while (c <= b.c1) {
        if (b.slot >= lims[c]) { c++; continue; }
        let d = c;
        while (d + 1 <= b.c1 && b.slot < lims[d + 1]) d++;
        const openL = days[c] !== first, openR = days[d] !== last;
        h += chipHTML(e, ` mbar${openL ? ' ol' : ''}${openR ? ' or' : ''}`, `;--a:${c};--n:${d - c + 1};--s:${b.slot}`);
        c = d + 1;
      }
    }
    return h;
  }
  // 一行（一周）的 HTML；lite：只画日期、不画事件（看不见的缓冲行先这样，空闲时再补，见 renderMonth）
  function rowHTML(r, start, fk, t, lite) {
    let h = `<div class="wrow" style="height:${rowH}px"${lite ? ` data-lr="${r}"` : ''}>`;
    const days = [];
    for (let c = 0; c < 7; c++) days.push(MC.ymd(MC.addDays(start, r * 7 + c)));
    const lay = lite ? null : layWeek(days), lims = lay ? lay.occ.map(limitOf) : null;
    for (let c = 0; c < 7; c++) {
      const d = MC.addDays(start, r * 7 + c), ds = days[c];
      const cls = ['cell'];
      if (d.getFullYear() * 12 + d.getMonth() !== fk) cls.push('out');
      if (ds === t) cls.push('today');
      if (ds === selected) cls.push('sel');
      if (d.getDate() === 1) cls.push('first');
      h += `<div class="${cls.join(' ')}" data-date="${ds}">${d.getDate() === 1 ? `<span class="mlabel">${d.getMonth() + 1}月</span>` : ''}<div class="num">${d.getDate()}</div><div class="chips">${lay ? cellChips(lay.occ[c], lims[c]) : ''}</div></div>`;
    }
    return h + (lay ? barsHTML(lay, days, lims) : '') + '</div>';
  }
  // 性能：月视图上下各预先画了 BUF 周（共 30 行），屏幕上只看得见 7 行。以前每次重画（切换日历、勾选完成……）30 行都画全，
  // 切换日历时这一下正好卡在淡出和淡入之间（用户说「淡出 → 停一下 → 淡入」很明显）。现在只同步画看得见的那几行（上下各多 2 行），
  // 其余的行先只画日期，空闲时一行一行补上事件——往外滑好几行才看得到它们
  let fillGen = 0;
  function renderMonth() {
    computeFocus();
    const fk = focus.y * 12 + focus.m, t = MC.todayStr();
    const start = MC.addDays(anchor, -BUF * 7);
    const ctr = BUF + Math.round(scrollY / (rowH || 1)), lo = ctr - 2, hi = ctr + 8;   // 看得见的大约是 ctr 到 ctr + 6
    let h = '', lazy = 0;
    for (let r = 0; r < 6 + BUF * 2; r++) { const lite = r < lo || r > hi; if (lite) lazy++; h += rowHTML(r, start, fk, t, lite); }

    track.style.cssText = '';
    track.innerHTML = h + `<div class="mframe${moving ? ' moving' : ''}" aria-hidden="true"><div class="mf-in" id="mframePath"></div></div>`;
    fadeOverflow(track);
    setT(0, TOP - (BUF * rowH + scrollY));
    monthTitle();
    drawFrame();
    if (lazy) fillLazy(++fillGen, start);
  }
  function fillLazy(gen, start) {
    const idle = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 400 }) : setTimeout(() => f({ timeRemaining: () => 8 }), 60));
    const step = dl => {
      if (gen !== fillGen || view !== 'month') return;   // 又重画过了 / 换了视图：这一轮作废
      if (held()) { idle(step); return; }
      const rows = track.querySelectorAll('.wrow[data-lr]'); if (!rows.length) return;
      const fk = focus.y * 12 + focus.m, t = MC.todayStr();
      // 离看得见的地方近的先补
      const ctr = BUF + Math.round(scrollY / (rowH || 1));
      const list = [...rows].sort((a, b) => Math.abs(+a.dataset.lr - ctr) - Math.abs(+b.dataset.lr - ctr));
      let n = 0;
      for (const row of list) {
        if (n && dl.timeRemaining() < 4) break;
        row.insertAdjacentHTML('afterend', rowHTML(+row.dataset.lr, start, fk, t, false));
        row.remove(); n++;
      }
      fadeOverflow(track);
      if (track.querySelector('.wrow[data-lr]')) idle(step);
    };
    idle(step);
  }
  // 月份交替的地方：一根 Cadence logo 色（雾紫 → 丁香 → 暖沙）缓缓流动的细线，沿着交界呈阶梯形；两侧不画（用户定的：只留月份交替那一条）
  // 本月开头那条（和上个月的交界）、本月结尾那条（和下个月的交界）
  // 性能（安卓卡顿的主因之一）：以前是 SVG 描边 + SMIL 动画渐变（animateTransform），SMIL 每一帧都在主线程上重画整个当月那一块，
  // 页面静止时也一直在出帧（安卓模拟器上静止 5 秒出 140 帧）。现在每一段直线是一个小方块，里面一条渐变带用 CSS transform 动画平移，
  // 交给合成器播放：样子一样（1.6 宽、圆头圆角、整体 .95 不透明、渐变按横坐标 0–160 往返、7 秒平移 320），主线程不再每帧干活
  const MF_P = 320, MF_T = 7000;
  function drawFrame() {
    const box = document.getElementById('mframePath');
    if (!box || view !== 'month') return;
    const start = MC.addDays(anchor, -BUF * 7);
    const idx = d => Math.round((d - start) / 864e5);
    const a = idx(new Date(focus.y, focus.m, 1)), b = idx(new Date(focus.y, focus.m + 1, 0)) + 1;   // b：下个月 1 号
    const cw = (W - 4) / 7, X = c => 2 + c * cw, Y = r => r * rowH;
    // 第 k 天（从 start 数）之前的那条交界：这一行从它往右的顶边，加上一级台阶、下一行它左边的顶边
    const seam = k => {
      const r = Math.floor(k / 7), c = k % 7;
      if (c === 0) return [[X(0), Y(r)], [X(7), Y(r)]];
      return [[X(0), Y(r + 1)], [X(c), Y(r + 1)], [X(c), Y(r)], [X(7), Y(r)]];
    };
    const R = .8;   // 线宽 1.6 的一半：每段两头各伸出半个线宽、圆角，拼起来就是圆头圆角
    const delay = -(performance.now() % MF_T);   // 重画时接着原来的进度流动，不跳
    let h = '';
    for (const ps of [seam(a), seam(b)]) for (let i = 1; i < ps.length; i++) {
      const [x1, y1] = ps[i - 1], [x2, y2] = ps[i];
      const l = Math.min(x1, x2) - R, t = Math.min(y1, y2) - R, w = Math.abs(x2 - x1) + 2 * R, hh = Math.abs(y2 - y1) + 2 * R;
      if (w <= 2 * R && hh <= 2 * R) continue;
      const off = -MF_P - (((l % MF_P) + MF_P) % MF_P);   // 渐变带的起点对齐到全局横坐标的整周期（和 SVG 的 userSpaceOnUse 一样）
      h += `<b style="left:${l.toFixed(2)}px;top:${t.toFixed(2)}px;width:${w.toFixed(2)}px;height:${hh.toFixed(2)}px"><i style="left:${off.toFixed(2)}px;width:${(w + 2 * MF_P).toFixed(0)}px;animation-delay:${delay.toFixed(0)}ms"></i></b>`;
    }
    box.innerHTML = h;
    flowTick();
  }
  // 安卓 WebView 里合成器动画也不省：每一帧整个 App 的视图、WebView 和标题板的模糊都要重画一遍（iPhone / Mac 的系统在 App 外面合成，不受影响）。
  // 所以安卓上不用 CSS 动画，改成每秒挪 12 次（每次约 4px，这么慢的渐变看不出一格一格），静止时一秒 12 帧，不再是满帧；
  // 滚动中线是淡掉的、App 在后台、不在月视图时都不挪
  function flowTick() {
    const box = document.getElementById('mframePath');
    if (!box || !document.documentElement.classList.contains('in-android')) return;
    box.style.setProperty('--mf-x', ((performance.now() % MF_T) / MF_T * MF_P).toFixed(1) + 'px');
  }
  setInterval(() => {
    if (document.hidden || moving || view !== 'month' || document.body.dataset.page !== 'cal') return;
    // 侧拉菜单拉出来、或有面板 / 卡片开着时不挪：线被盖住了，可这时一帧很重（菜单、卡片、好几层模糊），每秒 12 次重画会让点按和滑动都卡（安卓实测：菜单开着静止时每帧 850ms）
    if (document.documentElement.classList.contains('ui-open') || document.querySelector('#calDrawer.vis')) return;
    flowTick();
  }, 83);
  // 统计某段日期里的事件：跨好几天的事件只算一个
  function tally(prefix) {
    const seen = new Set(); let total = 0, done = 0;
    for (const [k, arr] of MC.byDate) if (k.startsWith(prefix)) for (const e of arr) if (MC.isTask(e) && !seen.has(e.id)) { seen.add(e.id); total++; if (e.done) done++; }   // 纪念日、无需完成的不算
    return { total, done };
  }
  // 中文用汉字月份（十一月），其他语言写「11月」交给翻译换成当地的月份名
  const CN_M = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  const monthName = m => (MC.isZh ? CN_M[m] + '月' : `${m + 1}月`);
  // 眉题：年份 · 吸附线上那一周是第几周（ISO 周数，滚动时跟着变）；今天标签：今天几日 · 周几
  const isoWeek = d => { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7)); const w1 = new Date(t.getFullYear(), 0, 4); return { y: t.getFullYear(), w: 1 + Math.round(((t - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7) }; };
  const L = MC.lang ? MC.lang() : 'zh-Hans';
  const eyebrowText = (y, w) => L === 'en' ? `${y} · Week ${w}` : L === 'fr' ? `${y} · Semaine ${w}` : L === 'ja' ? `${y}　第${w}週` : L === 'zh-Hant' ? `${y}　第 ${w} 週` : `${y}　第 ${w} 周`;
  function todayText() {
    const n = new Date(), d = n.getDate(), wd = n.getDay();
    if (L === 'en') return `Today · ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd]} ${d}`;
    if (L === 'fr') return `Aujourd’hui · ${['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'][wd]} ${d}`;
    if (L === 'ja') return `今日 ${d}日 · ${'日月火水木金土'[wd]}曜`;
    return `今天 ${d} 日 · ${L === 'zh-Hant' ? '週' : '周'}${MC.WD[wd]}`;
  }
  let lastBrow = '';
  function paintEyebrow() {
    const el = $('#calEyebrow'); if (!el || view !== 'month') return;
    const wk = MC.addDays(anchor, 7 * (1 + Math.round(scrollY / (rowH || 1)))), iw = isoWeek(MC.addDays(wk, 3));   // 用这一行的周中那天算（一周从周日开始时也对）   // 吸附线上那一行（本周那一行的位置）
    const t = eyebrowText(focus.y, iw.w);
    if (t !== lastBrow) { lastBrow = t; el.textContent = t; }
    const td = $('#calToday'); if (td) { const x = todayText(); if (td.textContent !== x) td.textContent = x; }
  }
  function monthTitle() {
    const t1 = $('#calTitle'), t2 = $('#calSub');
    if (!t1) return;                      // 顶部抬头已移除
    t1.textContent = monthName(focus.m);
    paintEyebrow();
    if (t2) t2.textContent = String(focus.y);
  }
  // ---------- 物理滚动：弹簧动画，接住手指松开时的速度 ----------
  // 松手后的弹簧轨迹预先算好，交给系统合成器播放（可跑满 120Hz，不受脚本限帧影响）
  const SPRING_W = 0.02; // 固有频率（rad/ms），临界阻尼：不回弹、不拖沓（比以前快一点，吸附更干脆）
  let wa = null, raf = null;
  function stopAnim() {
    if (wa) {
      const { anim, valueAt, apply } = wa;
      const t = anim.currentTime == null ? 0 : anim.currentTime;
      wa = null;
      apply(valueAt(t));          // 停在动画当前的精确位置
      anim.cancel();
    }
    if (raf) cancelAnimationFrame(raf);
    raf = null; animating = false;
  }
  // h: { apply(v) 设置状态并写入 transform, css(v) 返回该值对应的 transform, tick(v) 动画中更新标题等轻量状态 }
  function spring(from, to, v0, h, onDone) {
    stopAnim();
    const x0 = from - to, w = SPRING_W;
    const valueAt = t => (t <= 0 ? from : to + (x0 + (v0 + w * x0) * t) * Math.exp(-w * t));
    let T = 0;
    while (T < 1500) { const x = valueAt(T) - to; if (Math.abs(x) < 0.3 && T > 40) break; T += 8; }
    if (Math.abs(x0) < 0.5 && Math.abs(v0) < 0.02) { h.apply(to); onDone && onDone(); return; }
    play(valueAt, T, to, h, onDone);
  }
  // 惯性滑行：起步速度和手指离开时一样，然后平滑减速，在 T 时刻速度正好减到 0、停在 to 上（三次方减速曲线，没有指数衰减那条拖很久的尾巴）。
  // 起步速度 = 3 × 距离 ÷ T，所以 T = 3 × tau（tau = 距离 ÷ 速度）：只要目标行离自然停下的地方不远，手感就和自然减速一样
  function glide(from, to, tau, h, onDone) {
    stopAnim();
    const d = to - from, T = 3 * tau;
    const valueAt = t => (t <= 0 ? from : t >= T ? to : to - d * Math.pow(1 - t / T, 3));
    play(valueAt, T, to, h, onDone);
  }
  function play(valueAt, T, to, h, onDone) {
    const frames = [];
    for (let t = 0; t < T; t += 12) frames.push({ transform: h.css(valueAt(t)) });
    frames.push({ transform: h.css(to) });
    animating = true;
    const anim = track.animate(frames, { duration: T, easing: 'linear', fill: 'forwards' });
    wa = { anim, valueAt, apply: h.apply };
    const t0 = performance.now();
    const loop = () => { if (!wa || wa.anim !== anim) return; h.tick && h.tick(valueAt(anim.currentTime ?? (performance.now() - t0))); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    anim.onfinish = () => {
      if (!wa || wa.anim !== anim) return;
      wa = null;
      if (raf) cancelAnimationFrame(raf); raf = null;
      h.apply(to); anim.cancel();
      animating = false;
      onDone && onDone();
    };
  }
  const monthCss = y => `translate3d(0,${TOP - (BUF * rowH + y)}px,0)`;
  const monthH = { apply: y => { scrollY = y; track.style.transform = monthCss(y); }, css: monthCss, tick: y => { scrollY = y; refreshFocus(); } };
  let lastFocusKey = '';
  function applyMonth() {
    setT(0, TOP - (BUF * rowH + scrollY));
    refreshFocus();
  }
  // 月视图在动（拖动、滚轮、惯性）：星期条和虚线月框一起挂 moving（星期条变浅、轻轻扩一点，月框淡下去）；
  // 停下的那一刻（弹簧结束 settle，或者手指 / 滚轮停住 140ms）两个一起收回，同一条曲线，月框和星期条同步出现（用户定的）
  // mvT / mvY / moving 在文件开头声明（renderMonth 一开始就要读 moving）
  function markMoving() {
    if (mvY === null || mvY === scrollY) { mvY = scrollY; return; } mvY = scrollY;   // 第一次只记下位置，不算在动
    const wd = $('#weekdays'); if (!wd || view !== 'month') return;
    if (!moving) { moving = true; document.querySelector('.mframe')?.classList.add('moving'); }   // 星期在标题板里，不再跟着变淡；虚线月框照旧
    clearTimeout(mvT); mvT = setTimeout(function idle() { if (animating) { mvT = setTimeout(idle, 80); return; } endMoving(); }, 140);
  }
  function endMoving() {
    clearTimeout(mvT); if (!moving) return; moving = false;
    requestAnimationFrame(() => {                       // 新画的月框先以淡的样子上屏，下一帧再和星期条一起收回
      $('#weekdays')?.classList.remove('moving'); document.querySelector('.mframe')?.classList.remove('moving');
    });
  }
  function refreshFocus() {
    markMoving();
    paintEyebrow();
    const before = focus.y * 12 + focus.m;
    computeFocus();
    try { updateBack(); } catch (e) {} // setT 时 focus 还是旧的月份：算完再看一次
    if (focus.y * 12 + focus.m !== before || lastFocusKey === '') { lastFocusKey = 'x'; monthTitle(); drawFrame(); if (view === 'month' && !moving && !animating) markOut(); }   // 滚动中不改几百个格子的灰色（会卡一下），停稳时 settle 再改
  }
  // 滚得太远时把 anchor 往前/后挪，画面不动，保证两侧始终有足够的预渲染行
  function recenter(margin = 4) {
    const k = Math.trunc(scrollY / rowH);
    if (Math.abs(k) < BUF - margin) return 0;
    anchor = MC.addDays(anchor, 7 * k);
    scrollY -= k * rowH;
    renderMonth();
    return k * rowH;
  }
  // 停稳了：不再整页重画（几十行、所有事件，安卓上很重；而且手指正好落下时会把手指下面的元素换掉，第二下就滑不动——用户发现的）。
  // 只有滚得离预先画好的范围太远时才补画；当月 / 别的月的灰色在 refreshFocus 里原地切换（markOut）
  function settle() {
    if (!recenter(3)) markOut();
    endMoving();                       // 虚线月框收回
  }
  // 当月以外的日子变灰：原地切 class，不重画
  let outKey = -1;
  function markOut(force) {
    const fk = focus.y * 12 + focus.m;
    if (!force && fk === outKey) return; outKey = fk;
    track.querySelectorAll('.cell[data-date]').forEach(c => { const d = c.dataset.date; c.classList.toggle('out', (+d.slice(0, 4)) * 12 + (+d.slice(5, 7)) - 1 !== fk); });
  }
  // 【月视图惯性和吸附】（2026-11-07 用户调过两次：短滑容易跳行、停下前滑太久太远）
  const GLIDE_TAU = 220;   // 自然减速能滑多远：速度 × 220ms
  // v：滚动速度（px/ms）；start：手指按下时的位置（没有就是滚轮 / 键盘，直接就近对齐）
  function snapMonth(v, start) {
    if (!rowH) return;   // 还没量出行高（页面没显示出来）：不算，免得除以 0 变成 NaN
    const shift = recenter(1);
    if (start != null) start -= shift;
    const cur = scrollY / rowH, speed = Math.abs(v);
    const proj = (scrollY + v * GLIDE_TAU) / rowH;     // 不吸附的话，按自然减速会停在第几行
    let n;
    if (start == null) n = Math.round(proj);
    else {
      // 以手指按下时那一行为准：几乎没动就留在原地；有意滑一下就正好走一行；要多走，估出来得接近两行（短甩只走一行，不跳行）
      const s0 = Math.round(start / rowH), travel = proj - s0;
      if (Math.abs(travel) < 0.45 && speed < 0.35) n = s0;
      else {
        const dir = Math.sign(travel) || Math.sign(v) || 1;
        n = s0 + dir * Math.max(1, Math.round(Math.abs(travel) - 0.45));   // 估出来不到两行（短甩）都只走一行
      }
    }
    // 月份磁吸：只在用力长甩（会滑过 3 行以上）时，落点旁边正好是某个月的第一周（含 1 号那一周）才吸过去；短滑一律不吸
    if (speed > 1.2 && Math.abs(n - cur) >= 3) {
      const mid = MC.addDays(anchor, 7 * n + 3);
      let best = null;
      for (const dm of [-1, 0, 1]) {
        const k = Math.round((MC.weekStartOf(new Date(mid.getFullYear(), mid.getMonth() + dm, 1)) - anchor) / (7 * 864e5));
        if ((v > 0 ? k > cur : k < cur) && (best === null || Math.abs(k - n) < Math.abs(best - n))) best = k;
      }
      // 吸到某个月时，这个月的第一行落在吸附线上（第二行），上面露出上个月的尾巴
      if (best !== null && Math.abs(best - 1 - n) <= 1) n = best - 1;
    }
    n = Math.max(-(BUF - 1), Math.min(BUF - 1, n));
    const to = n * rowH, dist = to - scrollY;
    // 有速度、而且目标就在滑出去的方向上：沿着手指的速度减速滑过去，正好停在那一行（不再一松手就被弹簧拽住）
    if (speed > 0.15 && dist * v > 0) {
      const tau = dist / v;
      if (tau >= 70 && tau <= 230) { glide(scrollY, to, tau, monthH, settle); return; }   // 滑行 0.2–0.7 秒就停稳
    }
    spring(scrollY, to, v, monthH, settle);   // 慢慢松手、往回拉的：弹簧就近对齐（约 0.3 秒，不回弹）
  }
  // 预览打开后，选中的那一周要在看得见的地方：在下面被挡住就往上滚到刚好露出来
  function revealSelected() {
    if (view !== 'month' || !selected) return;
    const top = MC.addDays(anchor, 7 * Math.round(scrollY / rowH));
    const row = Math.floor((MC.weekStartOf(MC.parse(selected)) - top) / (7 * 864e5));
    const shown = Math.max(1, Math.floor((H - TOP) / rowH));
    if (row >= shown) shiftRows(row - shown + 1);
    else if (row < 0) shiftRows(row);
  }
  // 新建事件的面板只盖住下半屏：那一周会被挡住（或不在屏幕上）时，滚到最上面一行
  Cal.revealWeek = (ds, limitY) => {
    if (view !== 'month' || !rowH) return;
    const top = MC.addDays(anchor, 7 * Math.round(scrollY / rowH));
    const off = scrollY - Math.round(scrollY / rowH) * rowH;
    const row = Math.round((MC.weekStartOf(MC.parse(ds)) - top) / (7 * 864e5));
    const y = vp.getBoundingClientRect().top + TOP + row * rowH - off;
    if (row >= 0 && y + rowH <= limitY) return;
    shiftRows(row);
  };
  function shiftRows(n) {
    recenter(1);
    const target = Math.max(-(BUF - 1), Math.min(BUF - 1, Math.round(scrollY / rowH) + n));
    spring(scrollY, target * rowH, 0, monthH, settle);
  }

  // ---------- 周视图 ----------
  function weekPanelHTML(ws, left) {
    const t = MC.todayStr();
    const days = []; for (let i = 0; i < 7; i++) days.push(MC.ymd(MC.addDays(ws, i)));
    // 跨天的全天事件放在每天最上面，拉成横条；下面再排当天的事件
    const lay = layWeek(days), lanes = lay.bars.reduce((m, b) => Math.max(m, b.slot + 1), 0);
    let h = `<div class="wpanel" style="left:${left}px;width:${W}px;--lanes:${lanes}">`;
    for (let i = 0; i < 7; i++) {
      const d = MC.addDays(ws, i), ds = days[i];
      const cls = ['wcol'];
      if (ds === t) cls.push('today');
      if (ds === selected) cls.push('sel');
      const chips = lay.evsBy[i].filter(e => !spans(e)).map(e =>
        `<div class="chip${subCls(e)}${MC.toneCls(e)}${MC.doneOf(e) ? ' done' : ''}" style="${MC.toneVars(e)}">${chipText(e.title)}${e.time ? `<small>${esc(MC.timeLabel(e))}</small>` : ''}</div>`).join('');
      h += `<div class="${cls.join(' ')}" data-date="${ds}"><div class="wwd">${MC.WD[d.getDay()]}</div><div class="wnum">${d.getDate()}</div>${lanes ? '<div class="wlanes"></div>' : ''}${chips}</div>`;
    }
    for (const b of lay.bars) {
      const e = b.e;
      h += chipHTML(e, ` wbar${days[b.c0] !== e.date ? ' ol' : ''}${days[b.c1] !== MC.endDate(e) ? ' or' : ''}`, `;--a:${b.c0};--n:${b.c1 - b.c0 + 1};--s:${b.slot}`);
    }
    return h + '</div>';
  }
  function renderWeek() {
    track.style.cssText = `position:relative;height:100%`;
    track.innerHTML = weekPanelHTML(MC.addDays(weekAnchor, -7), 0) + weekPanelHTML(weekAnchor, W) + weekPanelHTML(MC.addDays(weekAnchor, 7), 2 * W);
    fadeOverflow(track);
    setT(-W, 0);
    const mid = MC.addDays(weekAnchor, 3), end = MC.addDays(weekAnchor, 6);
    const w1 = $('#calTitle'), w2 = $('#calSub');
    if (w1) w1.textContent = `${mid.getMonth() + 1}月`;
    if (w2) w2.textContent = `${weekAnchor.getMonth() + 1}月${weekAnchor.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`;
  }

  // ---------- 年视图 ----------
  function yearPanelHTML(y, top) {
    const now = new Date(), t = MC.todayStr();
    let h = `<div class="ypanel" style="top:${top}px">`;
    for (let m = 0; m < 12; m++) {
      const first = new Date(y, m, 1);
      const off = (first.getDay() - MC.settings.weekStart + 7) % 7;
      let g = '';
      for (let i = 0; i < 42; i++) {
        const d = new Date(y, m, 1 - off + i), ds = MC.ymd(d);
        if (d.getMonth() !== m) { g += '<div class="md out"></div>'; continue; }
        const evs = MC.eventsOn(ds);
        let dot = '';
        if (evs.length) {
          const open = evs.filter(e => !MC.doneOf(e));
          const top = (open.length ? open : evs)[0];
          dot = `<i class="${open.length ? '' : 'faded'}" style="--c:${MC.evColor(top)}"></i>`;
        }
        g += `<div class="md${ds === t ? ' today' : ''}"><span>${d.getDate()}</span>${dot}</div>`;
      }
      const cur = y === now.getFullYear() && m === now.getMonth();
      h += `<div class="mini${cur ? ' cur' : ''}" data-y="${y}" data-m="${m}"><h4>${m + 1}月</h4><div class="mini-grid">${g}</div></div>`;
    }
    return h + '</div>';
  }
  function renderYear() {
    track.style.cssText = `position:relative;height:100%`;
    track.innerHTML = yearPanelHTML(year - 1, 0) + yearPanelHTML(year, H) + yearPanelHTML(year + 1, 2 * H);
    setT(0, -H);
    { const y1 = $('#calTitle'); if (y1) y1.textContent = `${year}年`; }
    const { total, done } = tally(`${year}-`);
    $('#calSub').textContent = total ? `完成 ${done}/${total}` : '全年';
  }

  // 周 / 年：三屏翻页（弹簧）
  let pagePos = 0;
  function setPage(p) { pagePos = p; if (view === 'week') setT(-W + p, 0); else setT(0, -H + p); }
  // 按当前位置 + 惯性预估落点：往回拉就回到原来那一周，往前过了约三分之一（或快速一甩）才翻页
  function pageTarget(pos, v, size) {
    const proj = pos + v * 230;
    if (proj <= -size * 0.35) return 1;
    if (proj >= size * 0.35) return -1;
    return 0;
  }
  function page(delta, v = 0) {
    const size = view === 'week' ? W : H;
    const css = p => view === 'week' ? `translate3d(${-W + p}px,0,0)` : `translate3d(0,${-H + p}px,0)`;
    spring(pagePos, -delta * size, v, { apply: setPage, css, tick: p => { pagePos = p; } }, () => {
      if (delta) { if (view === 'week') weekAnchor = MC.addDays(weekAnchor, 7 * delta); else year += delta; }
      pagePos = 0;
      track.style.transition = 'none';
      render();
    });
  }

  // ---------- 渲染入口 ----------
  function renderWeekdays() {
    const el = $('#weekdays');
    el.classList.toggle('hide', view !== 'month');   // 只在月视图悬浮显示；周视图每列自带星期
    let h = '';
    const today = new Date().getDay();
    for (let i = 0; i < 7; i++) { const d = (i + MC.settings.weekStart) % 7; h += `<div class="${d === 0 || d === 6 ? 'we' : ''}${d === today ? ' td' : ''}">${MC.WD[d]}</div>`; }   // 周末更淡，今天那一列更深
    el.innerHTML = h;
    paintMood();
  }
  // 星期颜色「情绪光谱」（设置里选，默认关）：每一天一团自己颜色的柔光，从星期条往上下两边散开（正好对着那一列），
  // 今天那一列最亮、照得更远，其他几天收淡；星期条上的字用同色系，今天的字更亮（不加小点：iPhone 上星期条的字由原生重画，网页的点会脱离星期条飘在日历上）
  function paintMood() {
    const el = $('#weekdays'), g = $('#wkGlow');
    const B = document.body;   // 这个文件里的 body 是日历区（#calBody），开关的类要加在页面的 <body> 上
    const on = MC.settings.weekTint === 'mood' && view === 'month' && B.dataset.kind !== 'days';
    B.classList.toggle('wk-mood', on);
    if (!g) return;
    if (!on) { g.innerHTML = ''; [...el.children].forEach(d => { d.style.color = ''; d.classList.remove('now'); }); return; }
    const dark = document.documentElement.dataset.theme === 'dark', today = new Date().getDay(), H = MC.WEEK_MOOD_HUE;
    const br = el.getBoundingClientRect(), gr = $('#page-cal').getBoundingClientRect();
    const up = Math.max(40, br.top + br.height / 2 - gr.top);   // 光心在星期条上，往上一直照到屏幕最顶上
    // 用户定的参数（和效果图一样）：今天的光 74%、其他几天 32%、往下照的范围是屏幕高度的 33%（今天再远 30%）
    const K_TODAY = .74, K_OTHER = .32, DOWN = .33 * (window.innerHeight || 800);
    let h = '';
    [...el.children].forEach((d, i) => {
      const wd = (i + MC.settings.weekStart) % 7, now = wd === today, k = now ? K_TODAY : K_OTHER;
      // 今天和其他几天要一眼分得出：今天的光更饱和、更亮、更宽，其他几天收淡收窄（只当底色）
      const col = dark ? (now ? MC.oklch(.74, .14, H[wd], .66 * k) : MC.oklch(.66, .09, H[wd], .5 * k))
        : (now ? MC.oklch(.76, .15, H[wd], .82 * k) : MC.oklch(.82, .1, H[wd], .8 * k));
      const w = (now ? 2.0 : 1.5) / 7 * 100, cx = (i + .5) / 7 * 100;
      const dn = now ? DOWN * 1.3 : DOWN, tot = up + dn;   // 往下照多远：今天更远
      h += `<i class="${now ? 'now' : ''}" style="left:${(cx - w / 2).toFixed(2)}%;width:${w.toFixed(2)}%;top:0;height:${tot}px;--cy:${(up / tot * 100).toFixed(1)}%;--c:${col}"></i>`;
      d.style.color = dark ? MC.oklch(now ? .9 : .78, now ? .12 : .07, H[wd], now ? 1 : .8) : MC.oklch(now ? .48 : .58, now ? .15 : .08, H[wd], now ? 1 : .85);
      d.classList.toggle('now', now);
    });
    g.innerHTML = h;
  }
  // 换深浅色时光的颜色、叠加方式也要换
  new MutationObserver(() => { try { paintMood(); } catch (e) {} }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function render() {
    if (!previewOpen || view !== 'month') pvMode = null;
    else if (!pvMode) pvMode = pvPlan(selected).mode;   // 别处直接打开卡片（没走 select）：按现在的行号定方向，不挪
    const fl = previewOpen && view === 'month' && !!pvMode;
    body.classList.toggle('previewing', previewOpen && view !== 'year');
    body.classList.toggle('pv-float', fl);
    body.classList.toggle('pv-up', fl && pvMode === 'up');
    renderWeekdays();
    measure();
    if (view === 'month') renderMonth();
    else if (view === 'week') renderWeek();
    else renderYear();
    if (previewOpen && view !== 'year') renderPreview();
    // 卡片开着时重画（比如在卡片里勾选完成）：同一天、同一个方向、日历没滚动，卡片位置就不变，不再量（量格子位置要逼整页排版）
    if (fl) { if (placedKey !== `${selected}|${pvMode}|${scrollY}|${rowH}`) placeCard(); } else { preview.style.top = ''; preview.style.bottom = ''; preview.style.maxHeight = ''; placedKey = ''; }
  }
  // ---------- 月视图的日卡片：按选中那一行在屏幕上的第几行决定往哪边展开（用户定的） ----------
  // 行号按吸附线下面看得见的行数：第 1–5 行 + 只露一半的第 6 行（吸附线上面、压在标题板下的那一行不算）。
  // 第 1、2 行：不动，卡片从那一行下边往下展开；第 3 行：先挪到第 2 行再往下展开；
  // 第 4、5 行：不动，卡片在那一行上边往上展开；第 6 行：先挪到第 5 行再往上展开
  const visRow = ds => {   // 选中那一周现在是看得见的第几行（0 起；吸附线下面第一行是 0）
    const top = MC.addDays(anchor, 7 * Math.round(scrollY / rowH));
    return Math.round((MC.weekStartOf(MC.parse(ds)) - top) / (7 * 864e5)) - 1;
  };
  function pvPlan(ds) {
    const v = visRow(ds);
    if (v <= 1) return { mode: 'down', shift: v < 0 ? v - 1 : 0 };   // 第 1、2 行（压在标题板下的也挪到第 2 行）
    if (v === 2) return { mode: 'down', shift: 1 };                    // 第 3 行 → 第 2 行
    if (v <= 4) return { mode: 'up', shift: 0 };                       // 第 4、5 行
    return { mode: 'up', shift: v - 4 };                               // 第 6 行（和更下面看不见的）→ 第 5 行
  }
  // 卡片的位置（相对日历区 #calBody）：往下的从那一行下边到底栏上面，往上的从吸附线（标题板底边）到那一行上边
  // shift：日历还要再挪几行（卡片和日历同时动，卡片直接放在那一行挪完以后的位置）
  let placedKey = '';   // 上次量卡片位置时的 天 | 方向 | 滚动位置 | 行高（render 用它判断要不要再量）
  function placeCard(shift = 0) {
    // 直接量选中那一格的实际位置（推算会差几像素，卡片压到那一行上）
    const cell = track.querySelector(`.cell[data-date="${selected}"]`); if (!cell) return;
    placedKey = shift ? '' : `${selected}|${pvMode}|${scrollY}|${rowH}`;
    const b = body.getBoundingClientRect(), r = cell.getBoundingClientRect(), gap = 6, v = visRow(selected) - shift;
    const top = r.top - shift * rowH, bottom = r.bottom - shift * rowH;
    pvRow = v;
    if (pvMode === 'up') {
      // 往上展开：卡片贴在那一行上面，高度跟着内容走（事件紧接在标题下面，中间不空一大块，用户定的），最高到吸附线（标题板底边），再多就在卡片里滚
      const snapY = top - v * rowH;   // 吸附线：看得见的第一行的顶
      preview.style.top = 'auto';
      preview.style.bottom = Math.max(0, b.bottom - top + gap) + 'px';
      preview.style.maxHeight = Math.max(120, top - snapY - gap * 2) + 'px';
    } else {
      // 往下展开：卡片底边停在底栏（时间胶囊、logo，还有 logo 上方的「回到今天」）上面，不压它们，底栏也不再挪进卡片
      // （2026-11-25 用户定的：以前底栏挪进卡片底部，事件一多就被时间胶囊、logo 压住）。网页这份底栏在 App 里只是看不见、位置还在，可以量
      try { updateBack(); } catch (e) {}
      const lf = document.querySelector('#bubbleLogo .face') || document.getElementById('bubbleLogo'), lr = lf && lf.getBoundingClientRect();
      let ceil = b.bottom;
      if (lr && lr.height) {
        ceil = lr.top;
        if (backShown) ceil = Math.min(ceil, (lr.top + lr.bottom) / 2 - 62 - 23);   // 「回到今天」：中心在 logo 中心上方 62，直径 46
      }
      preview.style.top = (bottom - b.top + gap) + 'px'; preview.style.maxHeight = '';
      preview.style.bottom = Math.max(0, b.bottom - ceil + 10) + 'px';
    }
    queueMore();   // 卡片高度变了：重新数还有几项没露出来
  }
  // 挪行：约 0.24 秒减速滑到位（以前用弹簧、停稳了卡片才出来，用户嫌慢、卡）
  const quickScroll = (to, done) => glide(scrollY, to, 80, monthH, done);
  // 月视图打开卡片：不重画整个月（几百个格子，安卓上会卡一下），只换选中标记、画卡片；要挪行时日历和卡片同时动
  function openFloat(ds) {
    stopAnim();
    const plan = pvPlan(ds);
    if (plan.shift) recenter(1);   // 先补够上下预画的行（画面不动），后面量位置才准
    selected = ds; pvMode = plan.mode; previewOpen = true;
    track.querySelectorAll('.sel').forEach(c => c.classList.remove('sel', 'pop'));
    track.querySelectorAll(`[data-date="${ds}"]`).forEach(c => c.classList.add('sel'));
    popGlass();
    resetCard();
    body.classList.add('previewing', 'pv-float');
    body.classList.toggle('pv-up', pvMode === 'up');
    renderPreview();
    placeCard(plan.shift);
    if (plan.shift) {
      pvBase = { y: scrollY, a: +anchor };
      const target = Math.max(-(BUF - 1), Math.min(BUF - 1, Math.round(scrollY / rowH) + plan.shift));
      quickScroll(target * rowH, settle);
    } else pvBase = null;
    try { updateBack(); } catch (e) {}
  }
  const resetCard = () => { preview.style.transition = ''; preview.style.transform = ''; preview.style.opacity = ''; };
  // 收起卡片（所有收起都走这里，拖动留下的位移、透明度一起清掉，不会剩一截）。
  // 为了展开挪过一行的：日历滑回挪之前的位置（今天原来在第 4 行，点第 3 行挪上去，收起后今天回到第 4 行）；restore = false 是手指在滑日历，不回
  function closePreview(restore = true) {
    if (!previewOpen) return;
    const fl = body.classList.contains('pv-float'), base = pvBase;
    pvBase = null; previewOpen = false; pvMode = null;
    resetCard();
    if (!fl) { render(); return; }
    body.classList.remove('previewing', 'pv-float', 'pv-up');
    preview.style.top = ''; preview.style.bottom = ''; preview.style.maxHeight = '';
    try { updateBack(); } catch (e) {}
    if (restore && base && view === 'month') {
      stopAnim();   // 展开时的挪行还没走完就收起：先停在当前位置，再滑回去（不然那段动画走完又停在挪过的位置）
      const k = Math.round((+anchor - base.a) / (7 * 864e5));   // 中间补画时 anchor 挪过几周，换算到现在的坐标
      const to = base.y - k * rowH;
      if (Math.abs(to - scrollY) > 1) quickScroll(to, settle);
    }
  }
  // 卡片开着时手指滑日历：卡片收起（卡片贴着那一行，日历一动就对不上了）。不重画，免得换掉手指下面的格子
  const dropFloat = () => { if (previewOpen && body.classList.contains('pv-float')) closePreview(false); };
  Cal.render = render;
  Cal.refresh = () => { if (!animating) render(); };

  // ---------- 当日预览 ----------
  function renderPreview() {
    const d = MC.parse(selected);
    const evs = MC.eventsOn(selected), tasks = evs.filter(MC.isTask);   // 纪念日、无需完成的不算「项」，也不算完成
    const done = tasks.filter(e => e.done).length;
    preview.innerHTML = `
      <div class="pv-head">
        <div><h3>${d.getMonth() + 1}月${d.getDate()}日 周${MC.WD[d.getDay()]}</h3>
        <p>${MC.relLabel(selected)}${tasks.length ? ` · ${tasks.length} 项，已完成 ${done}` : ''}</p></div>
        <button class="round glass" id="pvClose" aria-label="收起">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 9l6 6 6-6" stroke-width="2.4"/></svg>
        </button>
      </div>
      ${evs.length
        ? `<ul class="pv-list">${evs.map(e => UI.itemHTML(e)).join('')}</ul>`
        : `<div class="pv-empty">暂无安排<small>点右下角 ＋ 添加</small></div>`}`;
    $('#pvClose').onclick = () => closePreview();
    queueMore();
  }
  UI.bindList(preview);
  // 卡片里的事件放不下（往下展开的卡片停在底栏上面，往上展开的最高到标题板）：列表底部淡出 + 一颗「还有 n 项」小胶囊（用户选的），
  // 数的是还没露出来的事件；往下滚时跟着变少，滚到底就收起；点一下往下翻一屏
  let moreRaf = 0;
  function paintMore() {
    moreRaf = 0;
    const l = preview.querySelector('.pv-list');
    let m = preview.querySelector('.pv-more');
    const lb = l && l.getBoundingClientRect().bottom;
    const n = l && l.scrollHeight > l.clientHeight + 2 ? [...l.querySelectorAll(':scope > .item')].filter(it => { const r = it.getBoundingClientRect(); return (r.top + r.bottom) / 2 > lb - 4; }).length : 0;
    if (l) l.classList.toggle('more', n > 0);
    if (!n) { if (m) m.remove(); return; }
    if (!m) {
      m = document.createElement('button'); m.type = 'button'; m.className = 'pv-more';
      m.onclick = e => { e.stopPropagation(); l.scrollBy({ top: l.clientHeight * .8, behavior: 'smooth' }); };
      preview.appendChild(m);
    }
    const txt = MC.t(`还有 ${n} 项`);
    if (m.textContent !== txt) m.textContent = txt;
    m.style.bottom = Math.max(6, preview.getBoundingClientRect().bottom - lb + 6) + 'px';
  }
  const queueMore = () => { if (!moreRaf) moreRaf = requestAnimationFrame(paintMore); };
  preview.addEventListener('scroll', e => { if (e.target.classList && e.target.classList.contains('pv-list')) queueMore(); }, true);

  // 当天预览：整张卡片往下拉就收起（往上、往下展开的都一样，用户定的）；在事件列表上要列表已经在最顶上才算，点按不触发；往上拖有阻尼回弹
  (() => {
    const rubber = x => (1 - 1 / (x * .55 / 120 + 1)) * 120;
    let x0 = 0, y0 = 0, d = 0, v = 0, last = 0, lastT = 0, state = 0, sc = null, swallow = false, k = 1;
    preview.addEventListener('touchstart', e => {
      if (e.touches.length > 1) { state = 0; return; }
      sc = e.target.closest('.pv-list');
      k = 1;   // 收起都是往下拉
      state = 1; d = 0; v = 0;
      x0 = e.touches[0].clientX; y0 = last = e.touches[0].clientY; lastT = performance.now();
    }, { passive: true });
    preview.addEventListener('touchmove', e => {
      if (!state) return;
      const x = e.touches[0].clientX, y = e.touches[0].clientY, now = performance.now();
      if (state === 1) {
        const dy = (y - y0) * k;
        if (Math.abs(dy) < 6 || Math.abs(dy) < Math.abs(x - x0)) return;
        const atEdge = !sc || (k > 0 ? sc.scrollTop <= 0 : sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1);
        if ((dy > 0 && atEdge) || (dy < 0 && !sc)) { state = 2; y0 = y; preview.style.transition = 'none'; }
        else { state = 0; return; }
      }
      v = (y - last) * k / Math.max(1, now - lastT); last = y; lastT = now;
      d = (y - y0) * k;
      preview.style.transform = `translateY(${k * (d >= 0 ? d : -rubber(-d))}px)`;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const end = () => {
      if (state !== 2) { state = 0; return; }
      state = 0;
      swallow = Math.abs(d) > 4; setTimeout(() => (swallow = false), 350);
      if (d > 90 || (d > 24 && v > .5)) {
        preview.style.transition = 'transform .22s cubic-bezier(.3,.7,.4,1), opacity .22s';
        preview.style.transform = `translateY(${Math.min(preview.offsetHeight, 220)}px)`; preview.style.opacity = '0';
        setTimeout(() => closePreview(), 220);
      } else {
        preview.style.transition = 'transform .45s cubic-bezier(.25,1.5,.45,1)';
        preview.style.transform = '';
        setTimeout(() => { preview.style.transition = ''; }, 450);
      }
    };
    preview.addEventListener('touchend', end);
    preview.addEventListener('touchcancel', end);
    preview.addEventListener('click', e => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  })();

  // 只在点选的那一下播放玻璃盖落下的动画（滚动、刷新时重新渲染不播）
  const popGlass = () => track.querySelectorAll('.sel').forEach(c => { c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); });
  function select(ds) {
    if (ds === selected && previewOpen) { closePreview(); return; }
    // 某一天的卡片开着：只有同一周的能直接换过去（用户定的）；点别的周就是关掉卡片
    if (previewOpen && +MC.weekStartOf(MC.parse(ds)) !== +MC.weekStartOf(MC.parse(selected))) { closePreview(); return; }
    if (!previewOpen && view === 'month') { openFloat(ds); return; }
    selected = ds;
    if (!previewOpen) { previewOpen = true; pvMode = null; render(); popGlass(); revealSelected(); return; }
    track.querySelectorAll('.sel').forEach(c => c.classList.remove('sel', 'pop'));
    track.querySelectorAll(`[data-date="${ds}"]`).forEach(c => c.classList.add('sel'));
    popGlass();
    renderPreview();
    try { updateBack(); } catch (e) {}
    if (body.classList.contains('pv-float')) placeCard();   // 换到今天 / 别的日子：「回到今天」出现或消失，卡片底边跟着让
  }
  Cal.select = ds => { selected = ds; };

  // ---------- 视图切换（菜单或双指缩放） ----------
  const LEVELS = ['year', 'month', 'week'];
  const zoomEl = $('#calZoom');
  function resetZoomStyle() { zoomEl.style.transition = 'none'; zoomEl.style.transform = ''; zoomEl.style.opacity = ''; }
  function playZoom(dir) {
    zoomEl.classList.remove('zoom-in', 'zoom-out');
    void zoomEl.offsetWidth;
    zoomEl.classList.add(dir === 'in' ? 'zoom-in' : 'zoom-out');
  }
  zoomEl.addEventListener('animationend', () => zoomEl.classList.remove('zoom-in', 'zoom-out'));
  // target：{ y, m }（年视图里的某个月）或 { date }（月 / 周视图里的某一天）
  function setView(v, target) {
    if (v === view) { resetZoomStyle(); return; }
    const dir = LEVELS.indexOf(v) > LEVELS.indexOf(view) ? 'in' : 'out';
    const sd = MC.parse((target && target.date) || selected);
    if (v === 'month') {
      let ref;
      if (view === 'year') ref = target && target.m != null ? new Date(target.y, target.m, 1) : new Date(year, sd.getFullYear() === year ? sd.getMonth() : 0, 1);
      else { const mid = MC.addDays(weekAnchor, 3); ref = new Date(mid.getFullYear(), mid.getMonth(), 1); }
      anchor = MC.weekStartOf(ref); scrollY = -rowH;
    }
    if (v === 'week') weekAnchor = MC.weekStartOf(target && target.date ? MC.parse(target.date) : sd);
    if (v === 'year') year = view === 'month' ? focus.y : MC.addDays(weekAnchor, 3).getFullYear();
    stopAnim(); pagePos = 0;
    view = v;
    MC.settings.view = v; MC.saveSettings();
    resetZoomStyle();
    render();
    playZoom(dir);
  }
  Cal.setView = setView;
  Cal.realign = () => {
    stopAnim(); scrollY = 0; pagePos = 0;
    anchor = MC.weekStartOf(new Date(focus.y, focus.m, 1));
    weekAnchor = MC.weekStartOf(MC.parse(selected));
    render();
  };
  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const mini = el.closest('.mini');
    if (mini) return { y: Number(mini.dataset.y), m: Number(mini.dataset.m) };
    const c = el.closest('[data-date]');
    return c ? { date: c.dataset.date } : null;
  }
  function zoomStep(dir, target) {
    const i = LEVELS.indexOf(view) + (dir === 'in' ? 1 : -1);
    if (i < 0 || i >= LEVELS.length) { zoomEl.style.transition = 'transform .3s var(--ease-spring), opacity .2s'; zoomEl.style.transform = ''; zoomEl.style.opacity = ''; return; }
    setView(LEVELS[i], target);
  }

  function goToday() {
    const n = new Date(), from = view;
    selected = MC.todayStr();
    stopAnim(); scrollY = -rowH; pagePos = 0;
    anchor = MC.weekStartOf(new Date(n.getFullYear(), n.getMonth(), 1));
    weekAnchor = MC.weekStartOf(n);
    year = n.getFullYear();
    // 不管现在是年 / 周 / 日视图，都回到今天所在的月视图
    if (from !== 'month') { view = 'month'; MC.settings.view = 'month'; MC.saveSettings(); resetZoomStyle(); }
    render();
    if (from !== 'month') playZoom(LEVELS.indexOf('month') > LEVELS.indexOf(from) ? 'in' : 'out');
  }
  Cal.goToday = goToday;
  { const td = $('#calToday'); if (td) td.addEventListener('click', e => { e.stopPropagation(); goToday(); }); }

  // ---------- 手势 ----------
  let sx = 0, sy = 0, dx = 0, dy = 0, tracking = false, dragging = false, suppress = false, base = 0, caught = false;
  let samples = [];
  let pinch = null;
  const tdist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const velocity = () => { // 只看松手前 100ms 的速度
    const now = performance.now();
    const rec = samples.filter(p => now - p[0] < 100);
    if (rec.length < 2) return 0;
    const a = rec[0], b = rec[rec.length - 1];
    const v = (b[1] - a[1]) / Math.max(8, b[0] - a[0]);
    return Math.max(-6, Math.min(6, v));
  };
  vp.addEventListener('touchstart', e => {
    // 后面的移动 / 松手也直接挂在按下的那个元素上：滚到太远补画时它会被换掉，换掉后事件就不再冒泡到 vp，手势会断
    { const tg = e.target; if (tg && tg !== vp && !tg.__mcHook) { tg.__mcHook = 1; tg.addEventListener('touchmove', onMove, { passive: false }); tg.addEventListener('touchend', end); tg.addEventListener('touchcancel', onCancel); } }
    if (e.touches.length === 2) {
      // 注意：这里不能重画（settle / render 会换掉手指下面的元素，之后的 touchmove 就传不到日历，捏合失效）；
      // 先只停住动画，等手指抬起、确定没有切换视图时再对齐
      stopAnim();
      tracking = false; dragging = false;
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const r = vp.getBoundingClientRect();
      pinch = { d0: tdist(e.touches), s: 1, target: targetAt(cx, cy) };
      zoomEl.style.transition = 'none';
      zoomEl.style.transformOrigin = `${cx - r.left}px ${cy - r.top}px`;
      return;
    }
    if (e.touches.length > 1 || pinch) return;
    // 从屏幕最底部（Home 横条区域）开始的滑动属于系统手势，日历不响应
    if (e.touches[0].clientY > window.innerHeight - 44) { tracking = false; return; }
    caught = animating;            // 滚动中按住 = 停下，不算点击
    stopAnim();
    tracking = true; dragging = false; dx = dy = 0;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    base = view === 'month' ? scrollY : pagePos;
    samples = [[performance.now(), view === 'week' ? sx : sy]];
  }, { passive: true });
  const onMove = e => {
    if (e.__mcCal) return; e.__mcCal = 1;   // 同一个事件既挂在按下的元素上、又冒泡到 vp：只处理一次
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      pinch.s = Math.max(.55, Math.min(1.7, tdist(e.touches) / pinch.d0));
      zoomEl.style.transform = `scale(${pinch.s})`;
      zoomEl.style.opacity = String(1 - Math.min(.45, Math.abs(pinch.s - 1) * .9));
      return;
    }
    if (!tracking) return;
    const x = e.touches[0].clientX, y = e.touches[0].clientY;
    dx = x - sx; dy = y - sy;
    const horiz = view === 'week';
    samples.push([performance.now(), horiz ? x : y]);
    if (samples.length > 12) samples.shift();
    if (!dragging) {
      const main = horiz ? dx : dy, cross = horiz ? dy : dx;
      if ((Math.abs(main) > 6 && Math.abs(main) > Math.abs(cross)) || caught) { dragging = true; track.style.transition = 'none'; if (view === 'month') dropFloat(); }
      else return;
    }
    e.preventDefault();
    if (view === 'month') {
      scrollY = base - dy;
      const shift = recenter(4);
      if (shift) base -= shift;
      applyMonth();
    } else {
      const size = horiz ? W : H, d = horiz ? dx : dy;
      setPage(Math.max(-size, Math.min(size, base + d)));
    }
  };
  vp.addEventListener('touchmove', onMove, { passive: false });
  const end = e => {
    if (e && e.__mcCalEnd) return; if (e) e.__mcCalEnd = 1;
    if (pinch) {
      if (e && e.touches && e.touches.length >= 2) return;
      const { s: sc, target } = pinch;
      pinch = null;
      suppress = true; setTimeout(() => (suppress = false), 120);
      if (sc < .82) zoomStep('out', target);
      else if (sc > 1.22) zoomStep('in', target);
      else {
        zoomEl.style.transition = 'transform .3s var(--ease-spring), opacity .2s'; zoomEl.style.transform = ''; zoomEl.style.opacity = '';
        if (view === 'month') snapMonth(0); else page(pageTarget(pagePos, 0, view === 'week' ? W : H)); // 没切换视图：回到整周 / 整页
      }
      return;
    }
    if (!tracking) return;
    tracking = false;
    if (!dragging) {
      if (caught && view === 'month') { suppress = true; setTimeout(() => (suppress = false), 80); snapMonth(0); }
      else if (caught) { suppress = true; setTimeout(() => (suppress = false), 80); page(pageTarget(pagePos, 0, view === 'week' ? W : H)); }
      return;
    }
    suppress = true; setTimeout(() => (suppress = false), 80);
    const v = velocity(); // 手指速度（px/ms）
    if (view === 'month') snapMonth(-v, base);   // base：手指按下时的位置（滚动中途 recenter 过的已经跟着改了）
    else {
      const size = view === 'week' ? W : H;
      page(pageTarget(pagePos, v, size), v);
    }
  };
  // 触控板捏合（Mac 上的 Safari 和节律 App 发的是 gesture 事件，不是触摸）：和手指捏合一样，缩小 / 放大切换年 / 月 / 周
  const finePtr = !matchMedia('(pointer: coarse)').matches;
  let gz = null;
  vp.addEventListener('gesturestart', e => {
    e.preventDefault();
    if (!finePtr || pinch) return;
    gz = { s: 1, target: targetAt(e.clientX, e.clientY) }; // 上一次切换的动画还没完也照样接住，松手时再判断
    zoomEl.style.transition = 'none';
  });
  vp.addEventListener('gesturechange', e => {
    e.preventDefault();
    if (!gz) return;
    gz.s = Math.max(.55, Math.min(1.7, e.scale));
    zoomEl.style.transform = `scale(${gz.s})`;
    zoomEl.style.opacity = String(1 - Math.min(.45, Math.abs(gz.s - 1) * .9));
  });
  // 保险：万一没收到捏合结束（比如手势中途切走了窗口），鼠标一按下就复原，不会一直当成在捏合
  vp.addEventListener('pointerdown', () => {
    if (!gz) return;
    gz = null;
    zoomEl.style.transition = 'transform .3s var(--ease-spring), opacity .2s'; zoomEl.style.transform = ''; zoomEl.style.opacity = '';
  }, true);
  vp.addEventListener('gestureend', e => {
    e.preventDefault();
    if (!gz) return;
    const { s: sc, target } = gz;
    gz = null;
    suppress = true; setTimeout(() => (suppress = false), 120);
    if (animating) { zoomEl.style.transform = ''; zoomEl.style.opacity = ''; }
    else if (sc < .86) zoomStep('out', target); // 触控板捏合幅度比手指小，阈值放宽一点
    else if (sc > 1.16) zoomStep('in', target);
    else { zoomEl.style.transition = 'transform .3s var(--ease-spring), opacity .2s'; zoomEl.style.transform = ''; zoomEl.style.opacity = ''; }
  });
  vp.addEventListener('touchend', end);
  // 触摸被系统取消（比如上滑回到桌面）：回到按下前的位置，不按惯性滚动
  const onCancel = e => {
    if (e && e.__mcCalC) return; if (e) e.__mcCalC = 1;
    if (pinch) { pinch = null; resetZoomStyle(); return; }
    if (!tracking) return;
    tracking = false;
    if (!dragging) return;
    dragging = false;
    if (view === 'month') {
      const back = Math.round(base / rowH) * rowH;
      spring(scrollY, back, 0, monthH, settle);
    } else page(0);
  };
  vp.addEventListener('touchcancel', onCancel);

  // 触控板 / 鼠标滚轮：月视图跟手滚动，停下后对齐整行
  let wAcc = 0, wLock = false, wTimer = null;
  let zAcc = 0, zLock = false, hAcc = 0, hTimer = null;
  vp.addEventListener('wheel', e => {
    e.preventDefault();
    if (gz) return;
    // 触控板双指往右轻扫：拉出侧栏（月 / 年视图；周视图左右滑是翻周）
    if (!e.ctrlKey && view !== 'week' && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
      hAcc += e.webkitDirectionInvertedFromDevice ? e.deltaX : -e.deltaX; // 统一成：手指往右为负
      clearTimeout(hTimer); hTimer = setTimeout(() => (hAcc = 0), 200);
      if (hAcc < -60 && MC.Drawer && !MC.Drawer.isOpen()) { hAcc = 0; MC.Drawer.open(); }
      return;
    }
    if (e.ctrlKey) { // 触控板双指缩放（Chrome 等浏览器）
      if (zLock) return;
      zAcc += e.deltaY;
      if (Math.abs(zAcc) > 24) {
        zLock = true; setTimeout(() => (zLock = false), 600);
        zoomStep(zAcc > 0 ? 'out' : 'in', targetAt(e.clientX, e.clientY));
        zAcc = 0;
      }
      return;
    }
    if (view === 'month') {
      stopAnim(); dropFloat();   // 滚日历：浮着的日卡片收起
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rowH * 6 : 1;
      scrollY += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
      recenter(4);
      applyMonth();
      clearTimeout(wTimer);
      wTimer = setTimeout(() => snapMonth(0), 120);
      return;
    }
    if (animating || wLock) return;
    wAcc += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(wAcc) < 50) return;
    const dir = wAcc > 0 ? 1 : -1;
    wAcc = 0; wLock = true;
    setTimeout(() => (wLock = false), 480);
    page(dir);
  }, { passive: false });

  document.addEventListener('keydown', e => {
    if (!$('#page-cal').classList.contains('active') || UI.anyOpen() || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowRight') { e.preventDefault(); view === 'month' ? shiftRows(1) : page(1); }
    if (k === 'ArrowUp' || k === 'ArrowLeft') { e.preventDefault(); view === 'month' ? shiftRows(-1) : page(-1); }
  });

  // 长按某一天（电脑上右键）：直接在这一天新建事件
  UI.longPress(vp, '[data-date]', cell => {
    if (pinch || dragging || animating) return;
    const ds = cell.dataset.date;
    selected = ds;
    track.querySelectorAll('.sel').forEach(c => c.classList.remove('sel', 'pop'));
    track.querySelectorAll(`[data-date="${ds}"]`).forEach(c => c.classList.add('sel'));
    if (previewOpen) renderPreview();
    try { updateBack(); } catch (e) {}
    MC.Editor.openNew(ds, MC.activeCal(), true);
  });

  vp.addEventListener('click', e => {
    if (suppress || animating) return;
    const mini = e.target.closest('.mini');
    if (mini) {
      setView('month', { y: Number(mini.dataset.y), m: Number(mini.dataset.m) });
      return;
    }
    const cell = e.target.closest('[data-date]');
    if (cell) select(cell.dataset.date);
  });
  // 卡片开着时，点卡片和那一周的格子以外的地方（标题板、空白……）都是关掉卡片
  $('#page-cal').addEventListener('click', e => {
    // 点的东西已经不在页面上（卡片里勾选完成后整张卡片重画，被点的勾选框被换掉了）也不算点外面
    if (!previewOpen || !e.target.isConnected || e.target.closest('#preview, [data-date], .mini')) return;
    closePreview();
  });

  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if ($('#page-cal').classList.contains('active')) render(); }, 120); });
})();
