/* 月历 · 数据层：本地存储、合并、加密令牌、GitHub Gist 同步 */
(() => {
  'use strict';
  const MC = (window.MC = {});
  MC.VERSION = '0.22.0';
  // Mac App 打不开 GitHub、改从国内镜像加载时，镜像上是未盖版本号的源文件，真正的版本号由 App 告诉网页
  if (window.__mcMirrorVersion) MC.VERSION = window.__mcMirrorVersion;
  // 显示用：只显示版本号，「1.4.0-b80」→「1.4.0」（后面的构建号只用来刷新缓存，不显示）
  MC.versionText = (v = MC.VERSION) => String(v).replace(/-b\d+$/, '');

  const DATA_KEY = 'mcal.data.v1';
  const SET_KEY = 'mcal.settings.v1';
  const GIST_FILE = 'mcal-calendar.json';
  const PROFILE_KEYS = ['name', 'avatar', 'clock', 'lang'];
  const GIST_DESC = '节律 App 数据（请勿手动修改）';

  // ---------- 优先级 ----------
  MC.PRI = [
    { v: 3, name: '高', full: '高优先级', quad: '重要且紧急', roman: 'Ⅰ', color: 'var(--p3)' },
    { v: 2, name: '中', full: '中优先级', quad: '重要不紧急', roman: 'Ⅱ', color: 'var(--p2)' },
    { v: 1, name: '低', full: '低优先级', quad: '不重要但紧急', roman: 'Ⅲ', color: 'var(--p1)' },
    { v: 0, name: '无', full: '无优先级', quad: '不重要不紧急', roman: 'Ⅳ', color: 'var(--p0)' },
  ];
  // 选优先级时从左到右（菜单里从上到下）都是 无 → 低 → 中 → 高；四象限还是按 Ⅰ–Ⅳ 用 MC.PRI
  MC.PRI_ASC = [...MC.PRI].reverse();
  MC.priOf = v => MC.PRI.find(p => p.v === v) || MC.PRI[3];

  // ---------- 颜色：浅色用 styles.css 里的 --p*；深色调用下面的 darkTone 按 OKLCH 统一算（和记录日历的自定义颜色同一规则） ----------
  // 不是把浅色压暗（那样会发灰发棕，像氧化了），而是保持彩度、暖色适当提亮
  // 【联动:优先级颜色】见 CLAUDE.md「联动分组」
  MC.PAL = {
    light: { 3: '#D53D37', 2: '#E48E50', 1: '#4687DB', 0: '#A3A1AD' },   // 和 styles.css 的 --p3…--p0 一致（色彩心理学：低 天蓝 → 中 杏橙 → 高 朱红）
  };
  // 任意颜色（记录日历自定义的颜色）按同一规则生成深色调：OKLCH 明度 0.45（橙黄一带提到约 0.6），彩度最多 0.15，文字是带同色的柔白
  const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), gam = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  function toOklch(hex) {
    const n = parseInt(hex.slice(1), 16), r = lin((n >> 16) / 255), g = lin(((n >> 8) & 255) / 255), b = lin((n & 255) / 255);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
  }
  function fromOklch(L, C, H) { // 超出屏幕色域时降低彩度
    for (let c = C; c >= 0; c -= 0.005) {
      const A = c * Math.cos(H * Math.PI / 180), B = c * Math.sin(H * Math.PI / 180);
      const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
      const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
      if (rgb.every(v => v >= -1e-4 && v <= 1.0001)) return '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, gam(v))) * 255).toString(16).padStart(2, '0')).join('');
    }
    return '#808080';
  }
  const toneCache = new Map();
  // 【联动:深色调】见 CLAUDE.md「联动分组」
  MC.darkTone = hex => {
    if (toneCache.has(hex)) return toneCache.get(hex);
    const [, c, h] = toOklch(hex), warm = c < 0.03 ? 0 : Math.max(0, Math.min(1, (1 - Math.abs(h - 75) / 50) * 1.6));
    const t = c < 0.03 ? [fromOklch(0.36, c * 0.5, h), fromOklch(0.935, c * 0.3, h)]
      : [fromOklch(0.45 + 0.15 * warm, Math.min(c, 0.15), h), fromOklch(0.935, Math.min(0.035, c * 0.25), h)];
    toneCache.set(hex, t);
    return t;
  };
  // 新建记录日历的默认颜色：在可选颜色里挑和主日历（四个优先级色、主色）以及已有记录日历最不像的一个（OKLab 距离最大）
  MC.suggestCalColor = (used = []) => {
    const lab = h => { const [L, C, H] = toOklch(h); return [L, C * Math.cos(H * Math.PI / 180), C * Math.sin(H * Math.PI / 180)]; };
    const dist = (a, b) => { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 100; };
    const main = [...Object.values(MC.PAL.light), '#4F80C4'];      // 四个优先级色 + 主色（固定值，不随深浅色变）
    const free = MC.CAL_COLORS.filter(c => !used.includes(c));
    const pool = free.length ? free : MC.CAL_COLORS;
    // 先排除离主日历颜色太近的（ΔE < 11），再在剩下的里挑离主日历和已有记录日历都最远的
    const ok = pool.filter(c => Math.min(...main.map(m => dist(c, m))) >= 11);
    let best = (ok.length ? ok : pool)[0], score = -1;
    for (const c of ok.length ? ok : pool) {
      const d = Math.min(...[...main, ...used].map(m => dist(c, m)));
      if (d > score) { score = d; best = c; }
    }
    return best;
  };
  // 色条上要写的颜色变量：--c 浅色用；--cf / --ci 深色用
  // 优先级色条的渐变（用户定的）：低在右端带一点中级的颜色，中在两端分别带低级、高级，高在左端带一点中级；无优先级、日历颜色不渐变。
  // 色标（[位置 %, 颜色]）：2026-11-24 起不提亮、过渡集中在最末端；橙 ↔ 红色相顺着走，蓝 ↔ 橙在 OKLab 里直接混合（不经过紫色）（见 CLAUDE.md「优先级色条是渐变」）；以前是「提亮过渡」：端点往相邻那档走 65%、纯色占 75%、过渡处提亮 9、保持鲜艳 90%（OKLab 里算好的固定值），iPhone / Mac 小组件（Colors.swift 的 Pal.GRAD）、安卓（chip_p*.xml）、网页小组件都用同一组
  // 【联动:优先级色条】见 CLAUDE.md「联动分组」
  const GRAD = {
    light: { 1: [[0, '#4687DB'], [75, '#4687DB'], [81.25, '#678CC8'], [87.5, '#8F90AC'], [93.75, '#B99187'], [100, '#E48E50']], 2: [[0, '#6E8DC4'], [3.12, '#9691A6'], [6.25, '#B79288'], [9.38, '#D2906A'], [12.5, '#E48E50'], [87.5, '#E48E50'], [90.62, '#E38449'], [93.75, '#E17640'], [96.88, '#DE6539'], [100, '#DA5036']], 3: [[0, '#DF693A'], [6.25, '#DB5536'], [12.5, '#D84736'], [18.75, '#D63F37'], [25, '#D53D37'], [100, '#D53D37']] },
    dark: { 1: [[0, '#0C53A3'], [75, '#0C53A3'], [81.25, '#395B94'], [87.5, '#62637D'], [93.75, '#8C675D'], [100, '#B86624']], 2: [[0, '#405C91'], [3.12, '#696479'], [6.25, '#8A675F'], [9.38, '#A56742'], [12.5, '#B86624'], [87.5, '#B86624'], [90.62, '#B55E22'], [93.75, '#B05320'], [96.88, '#A94520'], [100, '#A13622']], 3: [[0, '#AB4820'], [6.25, '#A33A22'], [12.5, '#9E3024'], [18.75, '#9B2B25'], [25, '#9A2925'], [100, '#9A2925']] },
  };
  // soft：已完成 / 淡色的色条，每个色标按 --done-mix 变透明（和原来的淡色同样深浅，只是带上同一组渐变）
  MC.priGrad = (v, dark, soft) => { const g = GRAD[dark ? 'dark' : 'light'][v]; return g ? 'linear-gradient(90deg,' + g.map(([p, c]) => (soft ? `color-mix(in srgb,${c} var(--done-mix),transparent)` : c) + ' ' + p + '%').join(',') + ')' : ''; };
  // 月 / 周视图的色条用：两端的过渡顺着圆角弯过去（2026-11-24 用户定的：直的一刀切太硬）。
  // 每一条等色线都是色条那一头的圆弧往里平移：把色条横着切成 1px 高的细条，每条按圆角在这个高度往里缩了多少（indent），
  // 左端的色标往右挪、右端的色标往左挪这么多，中间纯色不动；色标的颜色、位置比例和原来一样
  const CHIP_R = 6.5, CHIP_H = 15;   // 和 styles.css 的 .chip border-radius、--chip-h 一样，改的时候一起改
  const CHIP_ROWS = (() => {
    const rows = [];
    for (let y = 0; y < CHIP_H; y++) {
      const yc = y + .5, dy = Math.max(0, CHIP_R - yc, yc - (CHIP_H - CHIP_R));
      const ind = +(CHIP_R - Math.sqrt(Math.max(0, CHIP_R * CHIP_R - dy * dy))).toFixed(2);
      const last = rows[rows.length - 1];
      if (last && last.ind === ind) last.h++; else rows.push({ y, h: 1, ind });
    }
    return rows;
  })();
  MC.chipGrad = (v, dark) => MC.chipGradOf(GRAD[dark ? 'dark' : 'light'][v]);
  MC.chipGradOf = g => {   // g：一组色标 [[位置 %, 颜色]…]
    if (!g) return '';
    const pure = g.find(([, c], k) => k > 0 && g[k - 1][1] === c), b = pure ? pure[0] : 100, a = pure ? g[g.indexOf(pure) - 1][0] : 0;
    const lin = ind => 'linear-gradient(90deg,' + g.map(([p, c]) => {
      const sh = p <= a && a < 100 ? ind : p >= b && b > 0 ? -ind : 0;   // 左端过渡往右挪、右端过渡往左挪
      return `${c} ${sh ? `calc(${p}% ${sh > 0 ? '+' : '-'} ${Math.abs(sh)}px)` : p + '%'}`;
    }).join(',') + ')';
    // 细条之间各多盖 .5px、最底下再铺一整层不挪的，细条接缝处（色条落在半像素上时）不露白线
    return CHIP_ROWS.filter(r => r.ind).map(({ y, h, ind }) => `${lin(ind)} 0 ${y - (y ? .25 : 0)}px / 100% ${h + .5}px no-repeat`).concat(lin(0)).join(',');
  };
  // 性能：顺着圆角的渐变一档 8 层、很长。
  // ① 2b75223 把整串写进每个色条的 style：月视图 4 MB 样式要解析，重画慢一倍多；
  // ② 279fa91 改成 :root 上的变量 + 色条上 var() 引用：var() 每次重算样式都要把那串渐变重新解析一遍（几百个色条 = 几百遍），
  //    打开日卡片、切换日历时重算一次 85ms（安卓模拟器）。
  // 现在：渐变写成固定的样式规则，色条只挂一个 class（pg1–3，MC.toneCls），解析一次就好；
  // 规则用 :where() 保持和 styles.css 里原来那几条（.chip / 深色 / 已完成 / ::before）同样的优先级，分日历、.chip.sub 等更具体的规则照样优先
  const gradSheet = document.createElement('style'); gradSheet.id = 'mcChipGrad';
  gradSheet.textContent = [1, 2, 3].map(v => {
    const L = MC.chipGrad(v, false), K = MC.chipGrad(v, true);
    return `.chip:where(.pg${v}){background:${L}}:root[data-theme="dark"] .chip:where(.pg${v}):not(.done){background:${K}}`
      + `.chip.done:where(.pg${v}){background:transparent}.chip.done:where(.pg${v})::before{background:${L}}`;
  }).join('');
  (document.head || document.documentElement).appendChild(gradSheet);
  MC.toneCls = e => { const m = /^var\(--p(\d)\)$/.exec(MC.evColor(e)); return m && GRAD.light[m[1]] ? ' pg' + m[1] : ''; };
  MC.toneVars = e => {
    const c = MC.evColor(e), m = /^var\(--p(\d)\)$/.exec(c);
    const [f, i] = MC.darkTone(m ? MC.PAL.light[m[1]] : c);
    return `--c:${c};--cf:${f};--ci:${i}`;   // 优先级渐变由 class 给（MC.toneCls）
  };

  // ---------- 工具 ----------
  const pad = (MC.pad = n => String(n).padStart(2, '0'));
  const ymd = (MC.ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  const parse = (MC.parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); });
  MC.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  MC.esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  MC.todayStr = () => ymd(new Date());
  MC.addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  MC.weekStartOf = d => MC.addDays(d, -((d.getDay() - MC.settings.weekStart + 7) % 7));
  MC.WD = ['日', '一', '二', '三', '四', '五', '六'];
  MC.dayDiff = ds => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((parse(ds) - t) / 864e5); };
  MC.relLabel = ds => {
    const n = MC.dayDiff(ds);
    return n === 0 ? '今天' : n === 1 ? '明天' : n === 2 ? '后天' : n === -1 ? '昨天' : n > 0 ? `${n} 天后` : `${-n} 天前`;
  };
  MC.dateLabel = ds => { const d = parse(ds); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  MC.REPEATS = [
    { v: 'none', label: '不重复' }, { v: 'day', label: '每天' }, { v: 'week', label: '每周' },
    { v: '2week', label: '每两周' }, { v: 'month', label: '每月' }, { v: 'year', label: '每年' },
  ];
  MC.repeatLabel = v => (MC.REPEATS.find(r => r.v === v) || MC.REPEATS[0]).label;
  MC.defaultUntil = (ds, mode) => {
    const d = parse(ds);
    const add = { day: [0, 1], week: [0, 3], '2week': [0, 6], month: [1, 0], year: [5, 0] }[mode] || [0, 3];
    return ymd(new Date(d.getFullYear() + add[0], d.getMonth() + add[1], d.getDate()));
  };
  MC.repeatDates = (start, mode, until) => {
    if (!mode || mode === 'none' || !until || until < start) return [start];
    const s = parse(start), end = parse(until), out = [];
    for (let i = 0; i < 400; i++) {
      let d;
      if (mode === 'day') d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i);
      else if (mode === 'week') d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i * 7);
      else if (mode === '2week') d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i * 14);
      else if (mode === 'month') { d = new Date(s.getFullYear(), s.getMonth() + i, s.getDate()); if (d.getDate() !== s.getDate()) continue; }
      else { d = new Date(s.getFullYear() + i, s.getMonth(), s.getDate()); if (d.getMonth() !== s.getMonth()) continue; }
      if (d > end) break;
      out.push(ymd(d));
    }
    return out;
  };
  // 提醒：带时间的事件以开始时间为准，全天事件以当天 9:00 为准；数值为提前的分钟数
  // 星期的情绪光谱（按 getDay：周日 … 周六）的色相，同一明度、同一彩度的一段「暮光」色弧，两头接着品牌渐变的天蓝和金、logo 的雾紫：
  // 周日 天蓝·平静休息、周一 雾紫·安静收心、周二 丁香·进入状态、周三 玫瑰·一周过半、周四 蜜桃·轻松起来、周五 杏·期待周末、周六 金·最开心
  MC.WEEK_MOOD_HUE = [238, 288, 320, 352, 25, 55, 85];
  // OKLCH → rgba（超出屏幕色域就降彩度）
  MC.oklch = (L, C, H, A = 1) => {
    for (let c = C; c >= 0; c -= .005) {
      const h = H * Math.PI / 180, a = c * Math.cos(h), b = c * Math.sin(h);
      const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
      const rgb = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
      if (rgb.every(v => v >= -1e-4 && v <= 1.0001) || c < .006) {
        const f = v => { v = Math.max(0, Math.min(1, v)); return Math.round((v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055) * 255); };
        return `rgba(${f(rgb[0])},${f(rgb[1])},${f(rgb[2])},${A})`;
      }
    }
  };
  MC.remindOptions = hasTime => hasTime
    ? [{ v: null, label: '无' }, { v: 0, label: '准时' }, { v: 5, label: '提前 5 分钟' }, { v: 15, label: '提前 15 分钟' },
       { v: 30, label: '提前 30 分钟' }, { v: 60, label: '提前 1 小时' }, { v: 720, label: '提前 12 小时' }, { v: 1440, label: '提前 1 天' }]
    : [{ v: null, label: '无' }, { v: 0, label: `当天 ${MC.fmtTime('09:00')}` }, { v: 1440, label: `提前 1 天 ${MC.fmtTime('09:00')}` },
       { v: 2880, label: `提前 2 天 ${MC.fmtTime('09:00')}` }, { v: 10080, label: `提前 1 周 ${MC.fmtTime('09:00')}` }];
  MC.remindLabel = (v, hasTime) => {
    if (v === null || v === undefined) return '无';
    const o = MC.remindOptions(hasTime).find(x => x.v === v);
    return o ? o.label : `提前 ${v} 分钟`;
  };
  // 多个提醒（【联动:提醒】【联动:同步数据】）：remind 是第一个（老版本只认它），remindMore 是另外加的几个；两个合起来、去重、从早到晚
  MC.remindsOf = e => {
    const l = [e.remind, ...(Array.isArray(e.remindMore) ? e.remindMore : [])].filter(v => v !== null && v !== undefined && v !== '').map(Number).filter(n => Number.isFinite(n) && n >= 0);
    return [...new Set(l)].sort((a, b) => a - b).slice(0, 6);
  };
  MC.withReminds = l => { l = MC.remindsOf({ remindMore: l }); return { remind: l.length ? l[0] : null, remindMore: l.slice(1) }; };
  MC.remindsLabel = (l, hasTime) => {
    l = MC.remindsOf({ remindMore: l });
    if (!l.length) return MC.remindLabel(null, hasTime);
    return l.length > 2 ? `${MC.remindLabel(l[0], hasTime)} 等 ${l.length} 个` : l.map(v => MC.remindLabel(v, hasTime)).join('、');
  };
  // 课程提醒的所有提前量（分钟，去重、从小到大）【联动:提醒】
  MC.leadsOf = cr => [...new Set([cr && cr.lead, ...((cr && Array.isArray(cr.leadMore)) ? cr.leadMore : [])].filter(v => v !== null && v !== undefined && v !== '').map(Number).filter(n => Number.isFinite(n) && n >= 0 && n <= 180))].sort((a, b) => a - b).slice(0, 6);
  // 每个提醒的触发时间（毫秒）
  // 到点要响的：事件自己的提醒 + 所在子日历的统一提醒（cal.remindDef，对日历里每个事件都生效，不写进事件，改日历设置就跟着变）
  MC.effReminds = e => { const c = e.cal && MC.cal(e.cal), d = c && c.remindDef; return d && d.length ? MC.remindsOf({ remindMore: [...MC.remindsOf(e), ...d] }) : MC.remindsOf(e); };
  MC.fireTimes = e => {
    const l = MC.effReminds(e); if (!l.length) return [];
    const [y, m, d] = e.date.split('-').map(Number);
    const [h, mi] = (e.time || '09:00').split(':').map(Number);
    const t0 = new Date(y, m - 1, d, h, mi).getTime();
    return l.map(v => t0 - v * 60000);
  };
  MC.fireTime = e => { const l = MC.fireTimes(e); return l.length ? l[l.length - 1] : null; };
  MC.endDate = e => (e.days > 1 ? ymd(MC.addDays(parse(e.date), e.days - 1)) : e.date);
  // ---------- 12 / 24 小时制 ----------
  // 默认按设备所在地区（比如加拿大、美国用 12 小时制，中国大陆、欧洲大部分用 24 小时制），设置里可以改
  MC.region12 = (() => {
    let v = null;
    return () => {
      if (v !== null) return v;
      try {
        const lang = (navigator.languages && navigator.languages[0]) || navigator.language || 'zh-CN';
        const region = new Intl.Locale(lang).maximize().region;
        const loc = region ? new Intl.Locale('und-' + region).maximize().toString() : lang;
        const o = new Intl.DateTimeFormat(loc, { hour: 'numeric' }).resolvedOptions();
        v = o.hourCycle ? /h1[12]/.test(o.hourCycle) : !!o.hour12;
      } catch (e) {
        try { v = !!new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12; } catch (e2) { v = false; }
      }
      return v;
    };
  })();
  // 12 / 24 小时制存在同步数据里（profile.clock），小组件和其他设备都按同一个设置显示；旧版只存在本机设置里
  MC.clockPref = () => (MC.data && MC.data.profile && MC.data.profile.clock) || MC.settings.clock || 'auto';
  MC.use12 = () => { const c = MC.clockPref(); return c === '12' ? true : c === '24' ? false : MC.region12(); };
  const half = h => (h < 12 ? '上午' : '下午');
  // '14:30' → '下午2:30'（12 小时制）或 '14:30'；noHalf：省略上午 / 下午
  // 中文：「下午2:30」；英文 / 法文：「2:30 PM」（noHalf：省略上午 / 下午或 AM / PM）
  const zh = () => MC.isZh !== false;
  MC.fmtTime = (t, noHalf) => {
    if (!t || !MC.use12()) return t || '';
    const [h, m] = t.split(':').map(Number), hm = (h % 12 || 12) + ':' + pad(m);
    if (noHalf) return hm;
    return zh() ? half(h) + hm : `${hm} ${h < 12 ? 'AM' : 'PM'}`;
  };
  MC.fmtRange = (a, b, sep = '–') => {
    if (!b) return MC.fmtTime(a);
    if (!MC.use12()) return `${a}${sep}${b}`;
    const same = half(+a.slice(0, 2)) === half(+b.slice(0, 2));
    return zh() ? `${MC.fmtTime(a)}${sep}${MC.fmtTime(b, same)}` : `${MC.fmtTime(a, same)}${sep}${MC.fmtTime(b)}`;
  };
  // 课表时间轴、时间滚轮上的「上午 9」/「9 AM」
  MC.hourLabel = (h, small) => (zh() ? (small ? `<small>${half(h)}</small>${h % 12 || 12}` : `${half(h)} ${h % 12 || 12}`) : (small ? `${h % 12 || 12}<small> ${h < 12 ? 'AM' : 'PM'}</small>` : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`));
  MC.timeLabel = e => e.time ? MC.fmtRange(e.time, e.endTime) : '';

  // ---------- 数据 ----------
  function blank() { return { version: 3, updatedAt: 0, events: [], deleted: {}, profile: { name: '', avatar: '', clock: '', lang: '', updatedAt: 0 }, daily: { on: false, time: '13:00', tz: '', updatedAt: 0 }, courseRemind: { on: false, lead: 10, tz: '', updatedAt: 0 }, courses: [], coursesAt: 0, cals: [], days: [], books: [], album: { gist: '', owner: '' } }; }
  function normSegs(o) {
    const out = {};
    if (o && typeof o === 'object') for (const k of Object.keys(o).sort()) { const v = Number(o[k]); if (/^\d{2}:\d{2}$/.test(k) && v >= 1 && v <= 4) out[k] = v; }
    return out;
  }
  // 事件时间段按半小时切成小段（从开始时间起，最后一段可以不满半小时；跨午夜也行，最多 48 段）
  MC.segBlocks = (time, endTime) => {
    if (!/^\d{2}:\d{2}$/.test(time || '') || !/^\d{2}:\d{2}$/.test(endTime || '')) return [];
    const m = t => +t.slice(0, 2) * 60 + +t.slice(3, 5), hm = x => `${pad(Math.floor((x % 1440) / 60))}:${pad(x % 60)}`;
    const a = m(time); let b = m(endTime); if (b <= a) b += 1440;
    const out = [];
    for (let x = a; x < b && out.length < 48; x += 30) out.push({ k: hm(x), a: x, b: Math.min(x + 30, b), end: hm(Math.min(x + 30, b)) });
    return out;
  };
  // 某一段实际的等级：自己单独选过的用自己的，没选的跟着整条事件的等级
  MC.segVal = (e, k) => (e.segs && e.segs[k]) || e.rate || 0;
  // 只保留当前时间段里的分段评价
  MC.pruneSegs = (segs, time, endTime) => { const ks = new Set(MC.segBlocks(time, endTime).map(x => x.k)), out = {}; for (const k in segs || {}) if (ks.has(k) && segs[k]) out[k] = segs[k]; return out; };
  function normEvent(e) {
    const t = Date.now();
    return {
      id: e.id || MC.uid(), date: e.date, title: String(e.title || '').slice(0, 200),
      priority: [0, 1, 2, 3].includes(Number(e.priority)) ? Number(e.priority) : (Number(e.priority) === 4 && (MC.fixPri = true), 0), // 4 = 已取消的绿色优先级，改为无
      rate: [1, 2, 3, 4].includes(Number(e.rate)) ? Number(e.rate) : 0,
      segs: normSegs(e.segs), // 分段评价：事件时间段里每半小时一段，{ '10:00': 1–4, '10:30': … }（键是这一段的开始时间） // 记录日历的等级（1–4，0 = 未评级）；只在开了「等级评分」的记录日历里使用
      done: !!e.done, note: String(e.note || ''),
      noDone: !!e.noDone, // 无需完成：只负责提醒，不用勾完成、不算逾期、不进完成计数和每日未完成提醒（同步字段；所在子日历的 cal.noDone 也算，见 MC.isTask）【联动:同步数据】
      time: /^\d{2}:\d{2}$/.test(e.time || '') ? e.time : '',
      endTime: /^\d{2}:\d{2}$/.test(e.endTime || '') && e.time ? e.endTime : '',
      ...MC.withReminds([e.remind, ...(Array.isArray(e.remindMore) ? e.remindMore : [])]),
      days: /^\d{2}:\d{2}$/.test(e.time || '') ? 1 : Math.max(1, Math.min(60, parseInt(e.days, 10) || 1)),
      series: e.series || '',
      cal: typeof e.cal === 'string' ? e.cal.slice(0, 40) : '', // 所属日历：'' = 主日历，其余为特殊记录日历的 id
      rep: e.rep && e.rep.freq ? { freq: e.rep.freq, forever: !!e.rep.forever } : null,
      createdAt: e.createdAt || t, updatedAt: e.updatedAt || e.createdAt || t,
    };
  }
  MC.normalize = d => {
    const out = blank();
    out.updatedAt = d.updatedAt || 0;
    out.deleted = d.deleted || {};
    out.events = (d.events || []).filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date || '')).map(normEvent);
    if (d.profile) {
      out.profile = { name: d.profile.name || '', avatar: d.profile.avatar || '', clock: ['auto', '12', '24'].includes(d.profile.clock) ? d.profile.clock : '', lang: ['auto', 'zh-Hans', 'zh-Hant', 'en', 'fr', 'ja'].includes(d.profile.lang) ? d.profile.lang : '', updatedAt: d.profile.updatedAt || 0 };
      const at = d.profile.at; // 每一项各自的修改时间（见 MC.setProfile）
      if (at && typeof at === 'object') out.profile.at = Object.fromEntries(PROFILE_KEYS.map(k => [k, +at[k] || 0]));
    }
    if (Array.isArray(d.courses)) out.courses = d.courses.filter(c => c && c.code && c.day >= 1 && c.day <= 7 && /^\d{2}:\d{2}$/.test(c.start) && /^\d{2}:\d{2}$/.test(c.end))
      .map(c => ({ id: c.id || MC.uid(), code: String(c.code).slice(0, 40), type: c.type || '', day: Number(c.day), start: c.start, end: c.end, room: c.room || '',
        from: /^\d{4}-\d{2}-\d{2}$/.test(c.from || '') ? c.from : '', to: /^\d{4}-\d{2}-\d{2}$/.test(c.to || '') ? c.to : '', every: c.every === 2 ? 2 : 1 }));
    out.coursesAt = d.coursesAt || 0;
    if (Array.isArray(d.cals)) out.cals = d.cals.filter(c => c && c.id && typeof c.id === 'string').map(normCal);
    if (Array.isArray(d.days)) out.days = d.days.filter(x => x && x.id && /^\d{4}-\d{2}-\d{2}$/.test(x.date || '')).map(normDay);
    if (Array.isArray(d.books)) out.books = d.books.filter(x => x && x.id).map(normBook);
    if (d.album && d.album.gist) out.album = { gist: String(d.album.gist), owner: String(d.album.owner || '') };
    if (d.daily) out.daily = { on: !!d.daily.on, time: /^\d{2}:\d{2}$/.test(d.daily.time || '') ? d.daily.time : '13:00', tz: d.daily.tz || '', updatedAt: d.daily.updatedAt || 0 };
    // 课程提醒：每节课开始前 lead 分钟提醒（0 = 开始时），按 tz 所在时区算（和每日提醒一样）
    if (d.courseRemind) { const r = d.courseRemind, n = Number(r.lead); out.courseRemind = { on: !!r.on, lead: Number.isFinite(n) ? Math.max(0, Math.min(180, Math.round(n))) : 10, leadMore: MC.leadsOf({ lead: null, leadMore: r.leadMore }), tz: r.tz || '', updatedAt: r.updatedAt || 0 }; }   // leadMore：另外加的几个提前量（可以多选，lead 是第一个，老版本只认它）
    return out;
  };
  // ---------- 特殊记录日历 ----------
  // 记录日历可选的 14 种颜色：12 个色相（OKLCH 明度 0.60、彩度 0.11，跳过会发橄榄色的黄绿一带）+ 两种中性灰，
  // 和整套配色同一个体系；浅色时白字都清楚，深色时用 MC.darkTone 生成同色的深色调
  // 子日历可选的颜色（2026-11-24 换过：以前一律暗、灰，和优先级色不在一个图层）：明度、彩度和优先级色同一档（OKLCH 明度 .6–.74、彩度 .11–.15），色相一圈均匀排开，最后一个是石板灰
  MC.CAL_COLORS = ['#D8625C', '#DA7646', '#D98F3F', '#CDA53A', '#87A54D', '#50A064', '#29A288', '#009FAC', '#2095C5', '#4780D2', '#736BC9', '#9D66B5', '#C66295', '#6B7583'];
  MC.MAIN_CAL = { id: '', name: '主日历', color: 'var(--accent)' };
  MC.RATE_DEFAULT = ['超高', '高', '中', '低'];   // 第 1–4 级的默认名称。1 级 = 红 = 等级最高（比如「超忙」），4 级 = 绿 = 等级最低（比如「轻松」）
  // 【联动:记录等级】见 CLAUDE.md「联动分组」
  MC.RATE_ORDER = [4, 3, 2, 1];   // 界面上从左到右的顺序：默认（无）和最低在左，最高在右
  MC.normRateLabels = a => MC.RATE_DEFAULT.map((d, i) => (Array.isArray(a) && typeof a[i] === 'string' && a[i].trim() ? a[i].trim().slice(0, 8) : d));
  const HM = /^\d{2}:\d{2}$/;
  function normPresets(a) {
    if (!Array.isArray(a)) return [];
    const seen = new Set();
    return a.filter(p => p && String(p.name || '').trim() && !seen.has(String(p.name).trim()) && seen.add(String(p.name).trim())).slice(0, 40)
      .map(p => ({ id: String(p.id || MC.uid()).slice(0, 40), name: String(p.name).trim().slice(0, 60), time: HM.test(p.time || '') ? p.time : '', endTime: HM.test(p.endTime || '') && HM.test(p.time || '') ? p.endTime : '' }));
  }
  function normCal(c) {
    const t = Date.now();
    return { id: String(c.id).slice(0, 40), name: String(c.name || '记录').slice(0, 24), color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : MC.CAL_COLORS[0],
      icon: /^[a-z]{2,12}$/.test(c.icon || '') ? c.icon : '', // 纪念日历自己的图标（js/days.js 的 ICONS 里的名字），空 = 心形【联动:同步数据】
      showInMain: !!c.showInMain, // 事件也显示在主日历里（纪念日历：每个日子出现的那天显示在主日历）
      notify: !!c.notify,         // 这个日历的事件到点提醒
      noDone: c.kind !== 'days' && !!c.noDone, // 整个日历的事件都「无需完成」：只提醒，不用勾完成、不算逾期（「⋯」菜单里的开关）【联动:同步数据】
      remindDef: c.kind === 'days' ? [] : MC.remindsOf({ remindMore: c.remindDef }), // 记录日历的统一提醒（提前几分钟，可以几个）：新加的事件默认带上【联动:提醒】
      rateOn: c.kind !== 'days' && !!c.rateOn, // 记录日历：不按优先级，改用 4 个等级给事件评级并统计
      rateLabels: MC.normRateLabels(c.rateLabels), // 4 个等级的名称（可自定义，整个日历通用），从低到高
      presets: normPresets(c.presets), // 常用事件：存好名称，添加时一点就填上（time / endTime 记住上次用的时段）
      ...(Number.isFinite(Number(c.order)) && c.order !== null && c.order !== '' ? { order: Number(c.order) } : {}),   // 侧拉菜单里的顺序（长按拖动排过才有；没有按创建时间）【联动:同步数据】
      // 合集（「⋯」→「并入…」，2026-11-25 用户定的：不再把事件转过去再删掉，可以随时拆开）：under = 挂在哪个日历下面（日历 id，主日历是 '@main'），
      // 打开那个日历时它的事件一起显示；事件本身不动。underWas = 并入主日历之前「在主日历显示」开没开，拆开时还原【联动:同步数据】
      ...(c.kind !== 'days' && c.under ? { under: String(c.under).slice(0, 40) } : {}),
      ...(c.kind !== 'days' && c.under === '@main' ? { underWas: !!c.underWas } : {}),
      kind: c.kind === 'days' ? 'days' : '', // 'days' = 纪念日历（倒数日 / 纪念日），其余为记录日历
      createdAt: c.createdAt || t, updatedAt: c.updatedAt || c.createdAt || t };
  }
  // ---------- 纪念日历：日子、分类 ----------
  // 日子：date 目标日 / 起始日；time 精确到分钟（选填）；rep 每周 / 每月 / 每年重复；book 分类；icon 图标（内置名或一个表情）；
  // cover 主题图片；hl 高亮颜色；pin 置顶；unit 显示单位；from1 起始日算第 1 天；notes 小纸条；photos 相册（图片本身存在单独的 Gist，见 days.js）
  const DAY_UNITS = ['d', 'w', 'm', 'y'];
  // 1.2.0 的线条图标名 → 彩色表情（之后只存表情）
  MC.DAY_LEGACY_ICONS = { heart: '❤️', ring: '💍', cake: '🎂', gift: '🎁', people: '👫', smile: '😊', home: '🏡', star: '⭐️', plane: '✈️', train: '🚄', car: '🚗', bag: '🧳',
    mountain: '🏔️', sea: '🏖️', pin: '📍', cap: '🎓', book: '📚', paper: '📝', case: '💼', clock: '⏰', flag: '🚩', music: '🎵', mic: '🎤', film: '🎬', game: '🎮',
    camera: '📷', gym: '🏋️', plant: '🌱', coffee: '☕️', paw: '🐾', cat: '🐱', dog: '🐶', lantern: '🏮', tree: '🎄', moon: '🌕', spark: '🎆' };
  function normDay(x) {
    const t = Date.now();
    return {
      id: String(x.id).slice(0, 40), cal: String(x.cal || '').slice(0, 40), title: String(x.title || '').slice(0, 120),
      date: x.date, time: /^\d{2}:\d{2}$/.test(x.time || '') ? x.time : '',
      rep: ['week', 'month', 'year'].includes(x.rep) ? x.rep : '',
      book: String(x.book || '').slice(0, 40), icon: String(x.icon || '').slice(0, 24), // 图标名（旧版存过表情，days.js 会换回对应图标）
      cover: /^(p[a-z0-9]{4,40}|c:#[0-9a-fA-F]{6}|g:[a-z]{2,12})$/.test(x.cover || '') ? x.cover : '', // 主题图片：照片 id、g:内置背景（js/days.js 的 SCENES）或旧的 c:#颜色
      cat: String(x.cat || '').slice(0, 16), sub: String(x.sub || '').slice(0, 40), // 大类、细分（细分是内置的 cat.xxx 或自定义细分 book 的 id）
      hl: /^#[0-9a-fA-F]{6}$/.test(x.hl || '') ? x.hl : '', pin: !!x.pin,
      hide: !!x.hide,   // 隐藏：纪念日那一页不列出来，只在总览里显示【联动:同步数据】
      unit: DAY_UNITS.includes(x.unit) ? x.unit : 'd', from1: !!x.from1,
      // 提醒：提前几天（0 = 当天），每个在 remindAt 这个钟点提醒；重复的日子每次都会提醒
      reminds: [...new Set((Array.isArray(x.reminds) ? x.reminds : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, b) => a - b).slice(0, 6),
      remindH: [...new Set((Array.isArray(x.remindH) ? x.remindH : []).map(Number).filter(n => n === 1 || n === 12))].sort((a, b) => a - b), // 提前几小时（按这个日子的精确时间，没设就按当天 0 点）
      remindAt: /^\d{2}:\d{2}$/.test(x.remindAt || '') ? x.remindAt : '09:00', remindTz: String(x.remindTz || '').slice(0, 60), // 按设提醒时所在的时区算（后台推送用）
      notes: (Array.isArray(x.notes) ? x.notes : []).filter(n => n && n.id).slice(0, 300)
        .map(n => ({ id: String(n.id).slice(0, 40), text: String(n.text || '').slice(0, 2000), at: Number(n.at) || t })),
      photos: (Array.isArray(x.photos) ? x.photos : []).filter(p => p && p.id).slice(0, 300)
        .map(p => ({ id: String(p.id).slice(0, 40), at: Number(p.at) || t, w: Number(p.w) || 0, h: Number(p.h) || 0,
          ...(p.like ? { like: true } : {}),   // 喜欢
          // 纪念相机拍的：base 是加了滤镜、还没放卡片的原图（不在相册里列出来），其余是卡片的样式、字体、位置、大小——在相册里还能改文字效果
          ...(p.cam && p.cam.base ? { cam: { base: String(p.cam.base).slice(0, 40), style: String(p.cam.style || 'clear').slice(0, 10), font: String(p.cam.font || 'sans').slice(0, 10),
            x: Number(p.cam.x) || .5, y: Number(p.cam.y) || .62, s: Number(p.cam.s) || 1, cw: Number(p.cam.cw) || 0, ch: Number(p.cam.ch) || 0 } } : {}) })),
      createdAt: x.createdAt || t, updatedAt: x.updatedAt || x.createdAt || t,
    };
  }
  function normBook(b) {
    const t = Date.now();
    return { id: String(b.id).slice(0, 40), cal: String(b.cal || '').slice(0, 40), name: String(b.name || '').slice(0, 24), cat: String(b.cat || 'other').slice(0, 16), // 自定义细分属于哪个大类
      createdAt: b.createdAt || t, updatedAt: b.updatedAt || b.createdAt || t };
  }
  MC.normDay = normDay;
  function loadData() {
    try { const d = JSON.parse(localStorage.getItem(DATA_KEY)); if (d && Array.isArray(d.events)) return MC.normalize(d); } catch (e) {}
    return blank();
  }
  MC.data = loadData();
  MC.newEvent = fields => normEvent({ ...fields, id: MC.uid(), createdAt: Date.now(), updatedAt: Date.now() });
  MC.makeEvent = fields => normEvent({ ...fields, createdAt: Date.now(), updatedAt: Date.now() }); // 保留传入的 id
  // 「一直重复」的事件：提前生成一段时间的副本，快用完时自动续上（id 固定，多台设备不会重复生成）
  MC.HORIZON = { day: 400, week: 730, '2week': 730, month: 1825, year: 7300 };
  MC.extendSeries = () => {
    const last = new Map();
    for (const e of MC.data.events) if (e.series && e.rep && e.rep.forever) { const g = last.get(e.series); if (!g || e.date > g.date) last.set(e.series, e); }
    const have = new Set(MC.data.events.map(e => e.id)), add = [], today = new Date();
    for (const [sid, e] of last) {
      const h = MC.HORIZON[e.rep.freq] || 730;
      if (e.date >= ymd(MC.addDays(today, h / 2))) continue;
      for (const ds of MC.repeatDates(e.date, e.rep.freq, ymd(MC.addDays(today, h))).slice(1)) {
        const id = `${sid}-${ds}`;
        if (have.has(id) || MC.data.deleted[id]) continue;
        add.push(MC.makeEvent({ id, cal: e.cal, date: ds, title: e.title, note: e.note, priority: e.priority, days: e.days, time: e.time, endTime: e.endTime, remind: e.remind, remindMore: e.remindMore || [], series: sid, rep: e.rep, done: false, noDone: !!e.noDone }));
      }
    }
    if (add.length) MC.addEvents(add);
  };

  MC.settings = Object.assign(
    { theme: 'auto', weekStart: 0, view: 'month', tab3: 'sched', activeCal: '', clock: 'auto', gistId: '', lastSync: 0, vault: null, tokenPlain: '', quadShowDone: false, notify: false, vapidPrivate: '', deviceId: '', account: '' },
    JSON.parse(localStorage.getItem(SET_KEY) || '{}')
  );
  // 从 0.1 版迁移：旧版本明文保存在 token 字段
  if (MC.settings.token && !MC.settings.vault && !MC.settings.tokenPlain) MC.settings.tokenPlain = MC.settings.token;
  delete MC.settings.token;

  // 性能：整份数据序列化写进 localStorage（1800 个事件约 400KB，安卓模拟器一次约 20ms），以前卡在每次点按的那一帧里。
  // 现在挪到点按之后：0.25 秒内的多次改动只写一次；App 切到后台、页面关闭 / 刷新时立刻写（pagehide / visibilitychange），不丢
  let saveT = 0;
  const writeData = () => { clearTimeout(saveT); saveT = 0; localStorage.setItem(DATA_KEY, JSON.stringify(MC.data)); };
  MC.saveData = () => { if (!saveT) saveT = setTimeout(writeData, 250); };
  MC.flushData = () => { if (saveT) writeData(); };
  addEventListener('pagehide', () => MC.flushData());
  document.addEventListener('visibilitychange', () => { if (document.hidden) MC.flushData(); });
  MC.saveSettings = () => localStorage.setItem(SET_KEY, JSON.stringify(MC.settings));
  MC.saveSettings();

  const sortPri = e => (MC.rateOn(e.cal) ? 0 : e.priority); // 开了等级评分的记录日历不按优先级排序
  // 一天里先排主日历的事件，再排分日历的（分日历按侧拉菜单里的顺序 cal.order，同一个日历里再按下面的规则）；小组件三端一样（用户定的）
  // 【联动:同步数据】安卓 Data.ORDER、iPhone / Mac CalData.order 同一套
  const calRank = e => { if (!e.cal) return -Infinity; const c = MC.cal(e.cal); if (!c || c === MC.MAIN_CAL) return Infinity; return Number.isFinite(c.order) ? c.order : (c.createdAt || 0); }; // 和 MC.calKey 同一套；启动时 reindex 先于 calKey 定义，这里不能调用它
  const byCal = (a, b) => { if (a.cal === b.cal) return 0; const x = calRank(a), y = calRank(b); return x < y ? -1 : x > y ? 1 : (a.cal < b.cal ? -1 : 1); };
  const cmp = (a, b) => byCal(a, b) || (MC.doneOf(a) - MC.doneOf(b)) || (sortPri(b) - sortPri(a)) || ((a.time || '99') < (b.time || '99') ? -1 : (a.time || '99') > (b.time || '99') ? 1 : 0) || (a.createdAt - b.createdAt);
  MC.cmp = cmp;
  // 当前在日历页显示的是哪个日历（'' = 主日历）。每个日历的事件各自独立：
  // 日历页只显示当前日历；主日历还会带上打开了「在主日历显示」的记录日历；
  // 今日页、四象限、每日提醒只看主日历自己的事件。
  // 按 id 查日历：排序比较、画色条时每个事件都要查好几次，以前每次在数组里线性找。cals 数组换了或长度变了就重建（日历对象本身是引用，改字段不用重建）
  let calArr = null, calLen = -1, calMap = new Map();
  MC.cal = id => {
    if (!id) return MC.MAIN_CAL;
    const a = MC.data.cals;
    if (a !== calArr || a.length !== calLen) { calArr = a; calLen = a.length; calMap = new Map(a.map(c => [c.id, c])); }
    const c = calMap.get(id);
    return c && c.id === id ? c : (a.find(x => x.id === id) || null);
  };
  MC.activeCal = () => (MC.settings.activeCal && MC.cal(MC.settings.activeCal) ? MC.settings.activeCal : '');
  MC.setActiveCal = id => { MC.settings.activeCal = id || ''; MC.saveSettings(); MC.reindex(); if (MC.onCalChange) MC.onCalChange(); };
  MC.inCal = (e, id) => (e.cal || '') === (id || '');
  MC.mainEvents = () => MC.data.events.filter(e => !e.cal);
  // 记录日历的事件是否提醒：主日历永远提醒（由通知总开关控制），记录日历看自己的开关
  // 要不要勾完成：纪念日（只读）、标了「无需完成」的事件、整个子日历设为「无需完成」（cal.noDone）里的事件都不算任务——
  // 没有完成框、不算逾期、不进完成计数和每日未完成提醒、不画已完成的样子（以前勾过的 done 留着，改回需要完成时还在）【联动:提醒】
  MC.noDoneOf = e => !!e && (!!e.noDone || !!(e.cal && (MC.cal(e.cal) || {}).noDone));
  MC.isTask = e => !!e && !e.dv && !MC.noDoneOf(e);
  // 已逾期只看这个月的（1 号那天看过去一周的）：更早的不再一直挂着（2026-11-25 用户定的）【联动:提醒】
  MC.overdueFrom = () => { const t = new Date(); return ymd(t.getDate() === 1 ? MC.addDays(t, -7) : new Date(t.getFullYear(), t.getMonth(), 1)); };
  MC.isOverdue = e => { if (!MC.isTask(e) || e.done) return false; const end = MC.endDate(e); return end < MC.todayStr() && end >= MC.overdueFrom(); };
  MC.doneOf = e => !!e && !!e.done && MC.isTask(e);   // 显示用的「已完成」
  MC.notifies = e => !e.cal || !!(MC.cal(e.cal) || {}).notify;
  // 等级评分：开了之后这个记录日历里的事件不再按优先级排序 / 着色，改用 4 个等级（名称可自定义）
  MC.rateOn = id => { const c = id ? MC.cal(id) : null; return !!(c && c.kind !== 'days' && c.rateOn); };
  MC.rateLabels = id => MC.normRateLabels((MC.cal(id) || {}).rateLabels);
  MC.rateName = e => (e.rate ? MC.rateLabels(e.cal)[e.rate - 1] : '');
  // 事件颜色：记录日历里没设优先级的事件用日历颜色（开了等级评分的日历一律用日历颜色）
  MC.evColor = e => (e.cal && (MC.rateOn(e.cal) || !e.priority) && MC.cal(e.cal) ? MC.cal(e.cal).color : MC.priOf(e.priority).color);
  MC.byDate = new Map();    // 当前日历
  MC.mainByDate = new Map(); // 主日历自己的事件（待办）
  function indexOf(list) {
    const m = new Map();
    for (const e of list) {
      const n = e.days > 1 ? e.days : 1, d0 = parse(e.date);
      for (let k = 0; k < n; k++) { // 多天的全天事件出现在跨越的每一天
        const ds = k ? ymd(MC.addDays(d0, k)) : e.date;
        if (!m.has(ds)) m.set(ds, []);
        m.get(ds).push(e);
      }
    }
    for (const arr of m.values()) arr.sort(cmp);
    return m;
  }
  // 纪念日历设为「在主日历显示」：每个日子在前后一段时间里每次出现的那天，当成一条只读的事件放进主日历（id 以 dayv: 开头，dv 是日子的 id）
  // 出现日期的规则和 days.js 的 occurrence 一样：不重复 / 每周 / 每月 / 每年，月底按当月天数截【联动:在主日历显示】
  const DV_BACK = 400, DV_AHEAD = 800;
  function dayEvents(cals) {
    const out = [], t = new Date(), lo = MC.addDays(t, -DV_BACK), hi = MC.addDays(t, DV_AHEAD);
    const clampD = (y, m, d) => new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate()));
    for (const x of MC.data.days) {
      if (!cals.has(x.cal)) continue;
      const b = parse(x.date), add = d => { if (d >= lo && d <= hi && d >= b) out.push({ id: `dayv:${x.id}:${ymd(d)}`, dv: x.id, cal: x.cal, date: ymd(d), title: x.title || '（无标题）', time: x.time || '', endTime: '', days: 1, priority: 0, done: false, note: '', createdAt: x.createdAt || 0 }); };
      if (!x.rep) { add(b); continue; }
      if (x.rep === 'week') { let d = b < lo ? MC.addDays(b, Math.ceil((lo - b) / 6048e5) * 7) : b; for (; d <= hi; d = MC.addDays(d, 7)) add(d); continue; }
      for (let k = 0; ; k++) {
        const d = x.rep === 'month' ? clampD(b.getFullYear(), b.getMonth() + k, b.getDate()) : clampD(b.getFullYear() + k, b.getMonth(), b.getDate());
        if (d > hi) break; add(d);
      }
    }
    return out;
  }
  // 合集：挂在 host 下面的日历（host 为 '' = 主日历）。挂靠的日历已经删了的不算
  MC.UNDER_MAIN = '@main';
  MC.hostOf = c => { const u = c && c.kind !== 'days' && c.under; if (!u) return null; if (u === MC.UNDER_MAIN) return ''; const h = MC.cal(u); return h && h.id && !h.under && h.kind !== 'days' ? h.id : null; };
  MC.kidsOf = id => MC.data.cals.filter(c => MC.hostOf(c) === (id || ''));
  MC.reindex = () => {
    const act = MC.activeCal();
    const kids = act ? new Set(MC.kidsOf(act).map(c => c.id)) : null;   // 打开的是合集：挂在它下面的日历的事件一起显示
    const shown = new Set(MC.data.cals.filter(c => (c.showInMain || MC.hostOf(c) === '') && c.kind !== 'days').map(c => c.id));   // 并入主日历的也算
    const shownDays = new Set(MC.data.cals.filter(c => c.showInMain && c.kind === 'days').map(c => c.id));
    MC.inMainView = e => !e.cal || shown.has(e.cal) || shownDays.has(e.cal);   // 主日历看到的：主日历自己的 + 设为「在主日历显示」的记录日历和纪念日历
    MC.mainByDate = indexOf(MC.data.events.filter(e => !e.cal));
    const dv = shownDays.size ? dayEvents(shownDays) : [];
    MC.mainViewByDate = shown.size || dv.length ? indexOf(MC.data.events.filter(MC.inMainView).concat(dv)) : MC.mainByDate;
    MC.byDate = act ? indexOf(MC.data.events.filter(e => e.cal === act || (kids.size && kids.has(e.cal)))) : MC.mainViewByDate;
  };
  MC.reindex();
  MC.eventsOn = ds => MC.byDate.get(ds) || [];      // 当前日历
  MC.mainOn = ds => MC.mainByDate.get(ds) || [];    // 主日历自己的事件
  MC.mainViewOn = ds => MC.mainViewByDate.get(ds) || []; // 主日历看到的（含设为在主日历显示的记录日历）
  MC.countIn = id => (id && (MC.cal(id) || {}).kind === 'days'
    ? MC.data.days.filter(x => x.cal === id).length
    : MC.data.events.reduce((n, e) => n + (MC.inCal(e, id) ? 1 : 0), 0));

  MC.onChange = () => {};
  MC.dirty = false;
  MC.commit = () => {
    MC.dirty = true;
    MC.data.updatedAt = Date.now();
    MC.saveData(); MC.reindex();
    MC.onChange();
    MC.scheduleSync();
  };
  MC.addEvents = list => { MC.data.events.push(...list); MC.commit(); };
  MC.updateEvent = (ev, fields) => { Object.assign(ev, fields, { updatedAt: Date.now() }); MC.commit(); };
  MC.deleteEvent = ev => {
    MC.data.events = MC.data.events.filter(e => e.id !== ev.id);
    MC.data.deleted[ev.id] = Date.now();
    MC.commit();
  };
  // 撤销删除：放回原来的事件。updatedAt 要比删除时间新，其他设备同步时才会保留它
  MC.restoreEvents = list => {
    const t = Date.now() + 1, have = new Set(MC.data.events.map(e => e.id));
    for (const e of list) { delete MC.data.deleted[e.id]; if (!have.has(e.id)) MC.data.events.push({ ...e, updatedAt: t }); }
    MC.commit();
  };
  // 头像、昵称、时间格式、语言各记各的修改时间：合并时一项一项比，改语言不会把另一台设备上的头像和昵称冲掉
  MC.setProfile = fields => {
    const p = MC.data.profile, now = Date.now();
    p.at = p.at || Object.fromEntries(PROFILE_KEYS.map(k => [k, p.updatedAt || 0]));
    for (const k of Object.keys(fields)) if (PROFILE_KEYS.includes(k)) p.at[k] = now;
    Object.assign(p, fields, { updatedAt: now });
    MC.commit();
  };
  MC.setCourses = list => { MC.data.courses = list; MC.data.coursesAt = Date.now(); MC.commit(); };
  MC.addCal = (name, color, opts = {}) => {
    const c = normCal({ id: 'c' + MC.uid(), name, color, ...opts });
    MC.data.cals.push(c); MC.commit(); return c;
  };
  // 子日历的顺序：拖动排过的按 order，没排过的按创建时间（排在排过的后面）
  MC.calKey = c => (Number.isFinite(c.order) ? c.order : (c.createdAt || 0));
  MC.reorderCals = ids => {
    const t = Date.now();
    ids.forEach((id, i) => { const c = MC.cal(id); if (c) { c.order = i; c.updatedAt = t; } });
    MC.data.cals.forEach(c => { if (!Number.isFinite(c.order)) { c.order = 1000 + MC.data.cals.indexOf(c); c.updatedAt = t; } });   // 别的一组也补上顺序，混排时不乱
    MC.data.cals.sort((x, y) => MC.calKey(x) - MC.calKey(y));
    MC.commit(); if (MC.onCalChange) MC.onCalChange();
  };
  MC.updateCal = (c, fields) => { Object.assign(c, fields, { updatedAt: Date.now() }); MC.commit(); if (MC.onCalChange) MC.onCalChange(); };
  // 等级顺序填反了：名称倒过来，这个日历里已有的评级（含分段评价）也跟着换，意思不变
  MC.reverseRates = c => {
    const t = Date.now(), flip = v => (v ? 5 - v : 0);
    for (const e of MC.data.events) if (e.cal === c.id && (e.rate || (e.segs && Object.keys(e.segs).length))) {
      e.rate = flip(e.rate); const s = {}; for (const k in e.segs || {}) s[k] = flip(e.segs[k]); e.segs = s; e.updatedAt = t;
    }
    MC.updateCal(c, { rateLabels: [...MC.normRateLabels(c.rateLabels)].reverse() });
  };
  // 常用事件
  MC.addPreset = (c, name) => { name = String(name || '').trim().slice(0, 60); if (!name || (c.presets || []).some(p => p.name === name)) return null; const p = { id: MC.uid(), name, time: '', endTime: '' }; MC.updateCal(c, { presets: [...(c.presets || []), p] }); return p; };
  MC.removePreset = (c, id) => MC.updateCal(c, { presets: (c.presets || []).filter(p => p.id !== id) });
  MC.touchPreset = (calId, name, time, endTime) => { // 用常用事件添加时记住这次的时段，下次可以一键沿用
    const c = calId && MC.cal(calId), p = c && (c.presets || []).find(x => x.name === name);
    if (!p || !time || (p.time === time && p.endTime === (endTime || ''))) return;
    MC.updateCal(c, { presets: c.presets.map(x => (x === p ? { ...x, time, endTime: endTime || '' } : x)) });
  };
  MC.deleteCal = id => { // 连同里面的事件一起删除
    const t = Date.now();
    for (const e of MC.data.events) if (e.cal === id) MC.data.deleted[e.id] = t;
    MC.data.events = MC.data.events.filter(e => e.cal !== id);
    for (const x of MC.data.days) if (x.cal === id) MC.data.deleted['day:' + x.id] = t;
    for (const b of MC.data.books) if (b.cal === id) MC.data.deleted['book:' + b.id] = t;
    MC.data.days = MC.data.days.filter(x => x.cal !== id);
    MC.data.books = MC.data.books.filter(b => b.cal !== id);
    MC.data.cals = MC.data.cals.filter(c => c.id !== id);
    for (const c of MC.data.cals) if (c.under === id) { delete c.under; c.updatedAt = t; }   // 合集删了：挂在下面的日历变回独立的
    MC.data.deleted['cal:' + id] = t;
    if (MC.settings.activeCal === id) { MC.settings.activeCal = ''; MC.saveSettings(); }
    MC.commit();
  };
  MC.addDay = fields => { const x = normDay({ ...fields, id: 'd' + MC.uid(), createdAt: Date.now(), updatedAt: Date.now() }); MC.data.days.push(x); MC.commit(); return x; };
  MC.updateDay = (x, fields) => { Object.assign(x, fields, { updatedAt: Date.now() }); MC.commit(); };
  MC.deleteDay = x => { MC.data.days = MC.data.days.filter(y => y.id !== x.id); MC.data.deleted['day:' + x.id] = Date.now(); MC.commit(); };
  MC.addBook = (cal, name, cat = 'other') => { const b = normBook({ id: 'b' + MC.uid(), cal, name, cat }); MC.data.books.push(b); MC.commit(); return b; };
  MC.updateBook = (b, fields) => { Object.assign(b, fields, { updatedAt: Date.now() }); MC.commit(); };
  MC.deleteBook = b => { // 分类删掉后，里面的日子移到「未分类」
    const t = Date.now();
    MC.data.books = MC.data.books.filter(y => y.id !== b.id); MC.data.deleted['book:' + b.id] = t;
    for (const x of MC.data.days) if (x.book === b.id) Object.assign(x, { book: '', sub: '', updatedAt: t });
    MC.commit();
  };
  MC.setDaily = fields => { Object.assign(MC.data.daily, fields, { updatedAt: Date.now() }); MC.commit(); };
  MC.setCourseRemind = fields => { MC.data.courseRemind = { ...(MC.data.courseRemind || blank().courseRemind), ...fields, updatedAt: Date.now() }; MC.commit(); };
  MC.currentTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; } };

  // ---------- 合并 ----------
  // 【联动:同步数据】见 CLAUDE.md「联动分组」
  MC.merge = (a, b) => {
    const deleted = { ...(a.deleted || {}) };
    for (const [k, t] of Object.entries(b.deleted || {})) deleted[k] = Math.max(deleted[k] || 0, t);
    const map = new Map();
    for (const e of [...a.events, ...b.events]) {
      const old = map.get(e.id);
      if (!old || (e.updatedAt || 0) > (old.updatedAt || 0)) map.set(e.id, { ...e });
    }
    const events = [...map.values()].filter(e => !(deleted[e.id] && deleted[e.id] >= (e.updatedAt || 0)));
    const cutoff = Date.now() - 180 * 864e5;
    for (const k of Object.keys(deleted)) if (deleted[k] < cutoff) delete deleted[k];
    // 资料一项一项合并（旧数据没有分项时间，就用整份的修改时间）
    const pa = a.profile || {}, pb = b.profile || {};
    const pt = (p, k) => (p.at ? +p.at[k] || 0 : p.updatedAt || 0);
    const profile = { at: {}, updatedAt: Math.max(pa.updatedAt || 0, pb.updatedAt || 0) };
    for (const k of PROFILE_KEYS) {
      const ta = pt(pa, k), tb = pt(pb, k);
      profile[k] = (tb > ta ? pb[k] : pa[k]) || '';
      profile.at[k] = Math.max(ta, tb);
    }
    const da = a.daily || {}, db = b.daily || {};
    const daily = (db.updatedAt || 0) > (da.updatedAt || 0) ? { ...db } : { ...(a.daily || blank().daily) };
    const ra = a.courseRemind || {}, rb = b.courseRemind || {};
    const courseRemind = (rb.updatedAt || 0) > (ra.updatedAt || 0) ? { ...rb } : { ...(a.courseRemind || blank().courseRemind) };
    const newerCourses = (b.coursesAt || 0) > (a.coursesAt || 0) ? b : a;
    const cmap = new Map();
    for (const c of [...(a.cals || []), ...(b.cals || [])]) {
      const old = cmap.get(c.id);
      if (!old || (c.updatedAt || 0) > (old.updatedAt || 0)) cmap.set(c.id, { ...c });
    }
    const cals = [...cmap.values()].filter(c => !(deleted['cal:' + c.id] && deleted['cal:' + c.id] >= (c.updatedAt || 0)))
      .sort((x, y) => MC.calKey(x) - MC.calKey(y));
    const calIds = new Set(cals.map(c => c.id));
    const kept = events.filter(e => !e.cal || calIds.has(e.cal) || !deleted['cal:' + e.cal]); // 已删除的日历里不留事件
    const byNewest = (la, lb, pre) => {
      const m = new Map();
      for (const x of [...(la || []), ...(lb || [])]) { const o = m.get(x.id); if (!o || (x.updatedAt || 0) > (o.updatedAt || 0)) m.set(x.id, { ...x }); }
      return [...m.values()].filter(x => !(deleted[pre + x.id] && deleted[pre + x.id] >= (x.updatedAt || 0)) && (calIds.has(x.cal) || !deleted['cal:' + x.cal]))
        .sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
    };
    const days = byNewest(a.days, b.days, 'day:'), books = byNewest(a.books, b.books, 'book:');
    const album = (a.album && a.album.gist) ? { ...a.album } : (b.album && b.album.gist) ? { ...b.album } : { gist: '', owner: '' };
    return { version: 3, updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0), events: kept, deleted, profile, daily, courseRemind,
      courses: (newerCourses.courses || []).map(c => ({ ...c })), coursesAt: newerCourses.coursesAt || 0, cals, days, books, album };
  };
  MC.sameData = (a, b) => signature(a) === signature(b);
  function signature(d) {
    const ev = [...d.events].sort((x, y) => (x.id < y.id ? -1 : 1))
      .map(e => [e.id, e.cal || '', e.date, e.days, e.rep && e.rep.forever, e.title, e.priority, e.rate, JSON.stringify(e.segs || {}), e.done, !!e.noDone, e.note, e.time, e.endTime, e.remind, (e.remindMore || []).join(','), e.updatedAt]);
    const cs = [...(d.cals || [])].sort((x, y) => (x.id < y.id ? -1 : 1)).map(c => [c.id, c.name, c.color, !!c.showInMain, !!c.notify, !!c.noDone, c.kind || '', !!c.rateOn, (c.rateLabels || []).join('|'), JSON.stringify(c.presets || []), c.icon || '', c.under || '', c.updatedAt]);
    const ds = [...(d.days || []), ...(d.books || [])].map(x => x.id + ':' + (x.updatedAt || 0)).sort();
    return JSON.stringify([ev, Object.keys(d.deleted || {}).sort(), (d.profile || {}).updatedAt || 0, (d.daily || {}).updatedAt || 0, (d.courseRemind || {}).updatedAt || 0, d.coursesAt || 0, cs, ds, (d.album || {}).gist || '']);
  }

  // ---------- 加密保存令牌 ----------
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function deriveKey(pw, salt) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  MC.session = { token: MC.settings.tokenPlain || '' };
  MC.vault = {
    has: () => !!MC.settings.vault,
    connected: () => !!(MC.settings.vault || MC.settings.tokenPlain),
    locked: () => !!MC.settings.vault && !MC.session.token,
    async save(token, pw) {
      if (pw) {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const key = await deriveKey(pw, salt);
        const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
        MC.settings.vault = { salt: b64(salt), iv: b64(iv), ct: b64(ct) };
        MC.settings.tokenPlain = '';
      } else {
        MC.settings.vault = null;
        MC.settings.tokenPlain = token;
      }
      MC.session.token = token;
      MC.saveSettings();
    },
    async unlock(pw) {
      const v = MC.settings.vault;
      if (!v) return MC.settings.tokenPlain;
      try {
        const key = await deriveKey(pw, unb64(v.salt));
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, key, unb64(v.ct));
        MC.session.token = dec.decode(pt);
        return MC.session.token;
      } catch (e) { throw new Error('密码不正确'); }
    },
    lock() { if (MC.settings.vault) MC.session.token = ''; },
    disconnect() {
      MC.settings.vault = null; MC.settings.tokenPlain = ''; MC.settings.gistId = ''; MC.settings.lastSync = 0; MC.settings.dav = null; MC.settings.icloud = null;
      MC.session.token = ''; MC.saveSettings();
    },
  };

  // ---------- GitHub Gist ----------
  const gh = MC.gh = async function (path, opts = {}, token = MC.session.token) {
    const headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.body) headers['Content-Type'] = 'application/json';
    const r = await fetch('https://api.github.com' + path, { ...opts, headers, cache: 'no-store' });
    if (!r.ok) {
      throw new Error(r.status === 401 ? '令牌无效或已过期'
        : r.status === 403 ? '令牌没有勾选 gist 权限，或请求过于频繁'
        : r.status === 404 ? '找不到同步数据（Gist 已被删除，或令牌属于另一个账号）'
        : `GitHub 返回 ${r.status}`);
    }
    const t = await r.text();
    return t ? JSON.parse(t) : {};
  };
  MC.findGist = async (token = MC.session.token) => {
    for (let page = 1; page <= 5; page++) {
      const list = await gh(`/gists?per_page=100&page=${page}`, {}, token);
      const hit = list.find(g => g.files && g.files[GIST_FILE]);
      if (hit) return hit.id;
      if (list.length < 100) break;
    }
    return '';
  };
  // 带 ETag 的条件请求：云端没变化时只返回 304，又快又不占额度
  let etag = '', lastRemote = null;
  async function readGist(id) {
    const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + MC.session.token };
    if (etag && lastRemote) headers['If-None-Match'] = etag;
    const r = await fetch('https://api.github.com/gists/' + id, { headers, cache: 'no-store' });
    if (r.status === 304 && lastRemote) return { remote: lastRemote, unchanged: true };
    if (!r.ok) {
      throw new Error(r.status === 401 ? '令牌无效或已过期' : r.status === 404 ? '找不到同步数据（Gist 已被删除，或令牌属于另一个账号）' : r.status === 403 ? '令牌没有勾选 gist 权限，或请求过于频繁' : `GitHub 返回 ${r.status}`);
    }
    const g = await r.json();
    const f = g.files && g.files[GIST_FILE];
    if (!f) throw new Error('这个 Gist 里没有节律数据');
    const text = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content;
    etag = r.headers.get('ETag') || '';
    lastRemote = MC.normalize(JSON.parse(text));
    return { remote: lastRemote, unchanged: false };
  }
  // 以前的版本把资料整份按时间覆盖：一台新设备改了语言，会用空的头像和昵称冲掉其他设备上的。
  // 发现头像和昵称都是空的：往回翻一次 Gist 的历史版本，找到最近一个还有头像或昵称的版本，把它们找回来（每台设备只找一次）
  async function recoverProfile() {
    const p = MC.data.profile, id = MC.settings.gistId;
    if (p.name || p.avatar || !id || MC.settings.profileRecovered) return;
    MC.settings.profileRecovered = true; MC.saveSettings();
    const commits = await gh(`/gists/${id}/commits?per_page=60`);
    for (const c of commits.slice(1)) {
      const g = await gh(`/gists/${id}/${c.version}`);
      const f = g.files && g.files[GIST_FILE];
      if (!f) continue;
      let old;
      try { old = JSON.parse(f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content).profile; } catch (e) { continue; }
      if (old && (old.name || old.avatar)) {
        if (MC.data.profile.name || MC.data.profile.avatar) return; // 这期间自己改过了：不覆盖
        MC.setProfile({ name: old.name || '', avatar: old.avatar || '' });
        if (MC.onProfileRecovered) MC.onProfileRecovered();
        return;
      }
    }
  }
  async function writeGist(d) {
    const body = { files: { [GIST_FILE]: { content: JSON.stringify(d) } } };
    if (MC.settings.gistId) {
      await gh('/gists/' + MC.settings.gistId, { method: 'PATCH', body: JSON.stringify(body) });
    } else {
      const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ ...body, description: GIST_DESC, public: false }) });
      MC.settings.gistId = g.id; MC.saveSettings();
    }
  }

  // ---------- WebDAV：坚果云、Nextcloud、群晖等（国内也能用），和 Gist 二选一 ----------
  // 设置里存 { url, user }，密码和 GitHub 令牌存在同一个地方（MC.session.token，可加开屏密码）；
  // 数据放在 <服务器地址>/Cadence/cadence-calendar.json，合并规则和 Gist 完全一样
  const DAV_DIR = 'Cadence', DAV_FILE = 'cadence-calendar.json';
  MC.isDav = () => !!(MC.settings.dav && MC.settings.dav.url);
  const davBase = (dav = MC.settings.dav) => String(dav.url).trim().replace(/\/+$/, '') + '/' + DAV_DIR + '/';
  const davErr = s => s === 401 ? '账号或密码不对（坚果云要用「第三方应用密码」，不是登录密码）'
    : s === 403 ? '没有权限访问这个地址' : s === 404 ? '找不到这个地址，请检查服务器地址'
    : s === 507 ? '网盘空间不够了' : `WebDAV 服务器返回 ${s}`;
  // 请求：安卓 / Mac App 里交给原生端发（没有网页跨域限制，坚果云这类服务器也能连）；
  // iPhone 网页版只能直接请求，服务器要允许网页跨域（比如自己搭的 Nextcloud）
  MC.davReq = async (method, url, { body = null, headers = {}, dav = MC.settings.dav, pass = MC.session.token } = {}) => {
    const h = { Authorization: 'Basic ' + btoa(unescape(encodeURIComponent(`${dav.user}:${pass}`))), ...headers };
    if (MC.Native && MC.Native.has && MC.Native.has('http')) {
      const r = await MC.Native.ask('http', JSON.stringify({ method, url, headers: h, body }));
      if (!r) throw new Error('网络错误');
      if (r.error) throw new Error(r.error);
      return r;
    }
    let r;
    try { r = await fetch(url, { method, headers: h, body, cache: 'no-store' }); }
    catch (e) { throw new Error('连不上这个 WebDAV 服务器。iPhone 网页版只能连接允许网页直连的服务器（比如自己搭的 Nextcloud）；坚果云请在安卓或 Mac 的节律 App 里连接'); }
    return { status: r.status, etag: r.headers.get('ETag') || '', body: await r.text() };
  };
  let davTag = '', davLast = null;
  async function davRead() {
    const headers = davTag && davLast ? { 'If-None-Match': davTag } : {};
    const r = await MC.davReq('GET', davBase() + DAV_FILE, { headers });
    if (r.status === 304 && davLast) return { remote: davLast, unchanged: true };
    if (r.status === 404) return { remote: null, unchanged: false }; // 第一次：云端还没有数据
    if (r.status < 200 || r.status >= 300) throw new Error(davErr(r.status));
    davTag = r.etag || '';
    davLast = MC.normalize(JSON.parse(r.body));
    return { remote: davLast, unchanged: false };
  }
  async function davWrite(d) {
    const opts = { body: JSON.stringify(d), headers: { 'Content-Type': 'application/json' } };
    let r = await MC.davReq('PUT', davBase() + DAV_FILE, opts);
    if (r.status === 404 || r.status === 409) { // 文件夹还没建：建好再写一次
      const m = await MC.davReq('MKCOL', davBase());
      if (m.status >= 400 && m.status !== 405) throw new Error(davErr(m.status));
      r = await MC.davReq('PUT', davBase() + DAV_FILE, opts);
    }
    if (r.status < 200 || r.status >= 300) throw new Error(davErr(r.status));
    davLast = MC.normalize(d); davTag = ''; // 下次重新取一次新的 ETag
  }
  // 连接前检查：账号密码对不对、云端是不是已经有节律的数据（返回 true = 已有数据）
  MC.davCheck = async (dav, pass) => {
    const root = await MC.davReq('PROPFIND', String(dav.url).trim().replace(/\/+$/, '') + '/', { headers: { Depth: '0' }, dav, pass });
    if (root.status >= 400) throw new Error(davErr(root.status));
    const f = await MC.davReq('GET', davBase(dav) + DAV_FILE, { dav, pass });
    return f.status >= 200 && f.status < 300;
  };
  MC.davReset = () => { davTag = ''; davLast = null; icTag = ''; icLast = null; };

  // ---------- iCloud 云盘（只有 Mac App 有）：读写 iCloud 云盘文件夹里的同一个文件，由原生端负责 ----------
  // 没有密码：连接后在令牌的位置放一个占位的「icloud」，这样「已连接」「自动同步」这些判断照常工作
  MC.isICloud = () => !!MC.settings.icloud;
  let icTag = '', icLast = null;
  async function icRead() {
    const r = await MC.Native.ask('icloudRead', icLast ? icTag : '');
    if (!r || r.error) throw new Error((r && r.error) || '读取 iCloud 云盘失败');
    if (r.status === 202) return { skip: true };              // iCloud 还在下载：这次不写，免得冲掉另一台 Mac 的数据
    if (r.status === 304 && icLast) return { remote: icLast, unchanged: true };
    let remote = null;
    if (r.status !== 404) { icTag = r.etag || ''; icLast = remote = MC.normalize(JSON.parse(r.body)); }
    // iPhone 手动存回时，iOS 可能没替换、而是存成「cadence-calendar 2.json」：一起合并，写回主文件后 Mac 会删掉这些副本
    const copies = (r.copies || []).map(t => { try { return MC.normalize(JSON.parse(t)); } catch (e) { return null; } }).filter(Boolean);
    for (const c of copies) remote = remote ? MC.merge(remote, c) : c;
    return { remote, unchanged: false, force: copies.length > 0 };
  }
  async function icWrite(d) {
    const r = await MC.Native.ask('icloudWrite', JSON.stringify(d));
    if (!r || r.error) throw new Error((r && r.error) || '写入 iCloud 云盘失败');
    icLast = MC.normalize(d); icTag = r.etag || '';
  }
  // 连接时看一眼：选的文件夹里是不是已经有节律的数据（202 也当作有，宁可先合并）
  MC.icloudHasData = async () => { const r = await MC.Native.ask('icloudRead', ''); return !!r && (r.status === 200 || r.status === 202); };

  // ---------- iPhone 日历订阅（ICS） ----------
  const ICS_FILE = 'mcal-calendar.ics';
  MC.ICS_FILE = ICS_FILE;
  const icsEsc = t => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const icsDate = ds => ds.replace(/-/g, '');
  const dur = min => { const neg = min < 0; min = Math.abs(min); const h = Math.floor(min / 60), m = min % 60; return `${neg ? '-' : ''}PT${h ? h + 'H' : ''}${m || !h ? m + 'M' : ''}`; };
  const stampOf = ts => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  MC.buildICS = d => {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Month Calendar//CN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:节律提醒', 'X-PUBLISHED-TTL:PT15M', 'REFRESH-INTERVAL;VALUE=DURATION:PT15M'];
    const from = ymd(MC.addDays(new Date(), -2)), to = ymd(MC.addDays(new Date(), 400));
    const stamp = stampOf(Date.now());
    const alarm = (trigger, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(text), 'TRIGGER:' + trigger, 'END:VALARM'];
    for (const e of d.events) {
      const rl = MC.effReminds(e);
      if (MC.doneOf(e) || !rl.length || e.date < from || e.date > to) continue;
      L.push('BEGIN:VEVENT', `UID:${e.id}@mcal`, 'DTSTAMP:' + stamp, 'SUMMARY:' + icsEsc(e.title));
      if (e.note) L.push('DESCRIPTION:' + icsEsc(e.note));
      if (e.time) {
        const st = icsDate(e.date) + 'T' + e.time.replace(':', '') + '00';
        let en = e.endTime;
        if (!en) { const [h, m] = e.time.split(':').map(Number); const t = h * 60 + m + 30; en = t >= 1440 ? '23:59' : `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; }
        L.push('DTSTART:' + st, 'DTEND:' + icsDate(e.date) + 'T' + en.replace(':', '') + '00'); // 浮动时间 = 手机当前所在时区
        rl.forEach(v => L.push(...alarm(dur(-v), e.title)));
      } else {
        L.push('DTSTART;VALUE=DATE:' + icsDate(e.date), 'DTEND;VALUE=DATE:' + icsDate(ymd(MC.addDays(parse(e.date), 1))));
        rl.forEach(v => L.push(...alarm(dur(9 * 60 - v), e.title))); // 全天事件：以当天 9:00 为准
      }
      L.push('END:VEVENT');
    }
    const dl = d.daily || {};
    if (dl.on) {
      const day = ymd(MC.addDays(new Date(), -1));
      L.push('BEGIN:VEVENT', 'UID:daily@mcal', 'DTSTAMP:' + stamp, 'SUMMARY:查看今日未完成事件',
        'DTSTART:' + icsDate(day) + 'T' + dl.time.replace(':', '') + '00', 'DURATION:PT5M', 'RRULE:FREQ=DAILY',
        ...alarm('PT0M', '查看今日未完成事件'), 'END:VEVENT');
    }
    const t = MC.settings.icsTestAt;
    if (t && t > Date.now()) {
      const dt = new Date(t), st = icsDate(ymd(dt)) + 'T' + pad(dt.getHours()) + pad(dt.getMinutes()) + '00';
      L.push('BEGIN:VEVENT', `UID:test-${t}@mcal`, 'DTSTAMP:' + stamp, 'SUMMARY:节律订阅提醒测试', 'DTSTART:' + st, 'DURATION:PT5M',
        ...alarm('PT0M', '订阅成功，提醒可以正常弹出'), 'END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.join('\r\n') + '\r\n';
  };
  const hashStr = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h); };
  // iOS 日历订阅已停用：只把订阅文件清空一次，让已订阅的设备里那些条目消失，之后不再写入
  async function ensureICS() {
    if (!MC.settings.gistId || MC.settings.icsCleared) return;
    const empty = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Month Calendar//CN\r\nX-WR-CALNAME:月历提醒\r\nEND:VCALENDAR\r\n';
    await gh('/gists/' + MC.settings.gistId, { method: 'PATCH', body: JSON.stringify({ files: { [ICS_FILE]: { content: empty } } }) });
    MC.settings.icsCleared = true; MC.saveSettings();
  }
  MC.icsURL = () => MC.settings.account && MC.settings.gistId
    ? `https://gist.githubusercontent.com/${MC.settings.account}/${MC.settings.gistId}/raw/${ICS_FILE}` : '';
  MC.pushICS = async () => { MC.settings.icsHash = ''; await ensureICS(MC.data); };

  MC.syncState = { busy: false, error: '' };
  MC.onSyncStatus = () => {};
  let again = false, timer = null;
  MC.scheduleSync = () => {
    if (!MC.session.token) return;
    clearTimeout(timer);
    timer = setTimeout(() => MC.sync(), 500);
  };
  MC.sync = async () => {
    if (!MC.session.token) return false;
    if (MC.syncState.busy) { again = true; return false; }
    if (!navigator.onLine) { MC.syncState.error = '当前离线，联网后会自动同步'; MC.onSyncStatus(); return false; }
    MC.syncState.busy = true; MC.onSyncStatus();
    let ok = false;
    try {
      const ic = MC.isICloud(), dav = !ic && MC.isDav();
      if (!ic && !dav && !MC.settings.gistId) { MC.settings.gistId = await MC.findGist(); MC.saveSettings(); }
      let remote = null, force = false;
      if (ic || dav || MC.settings.gistId) {
        const res = ic ? await icRead() : dav ? await davRead() : await readGist(MC.settings.gistId);
        if (res.skip) { MC.syncState.error = '正在从 iCloud 下载数据，稍后自动同步'; return false; }
        remote = res.remote; force = !!res.force;
        if (res.unchanged && !MC.dirty) { // 两边都没变化，直接结束
          await ensureICS(MC.data);
          MC.settings.lastSync = Date.now(); MC.saveSettings(); MC.syncState.error = ''; ok = true;
          return ok;
        }
      }
      const merged = remote ? MC.merge(MC.data, remote) : MC.data;
      if (signature(merged) !== signature(MC.data)) {
        MC.data = merged; MC.saveData(); MC.reindex(); MC.onChange();
      }
      if (!remote || MC.fixPri || force || signature(merged) !== signature(remote)) {
        MC.fixPri = false;
        const out = { ...merged, updatedAt: Date.now() };
        MC.dirty = false;
        if (ic) await icWrite(out);
        else if (dav) await davWrite(out);
        else { await writeGist(out); lastRemote = MC.normalize(out); etag = ''; } // 下次重新取一次新的 ETag
      } else MC.dirty = false;
      await ensureICS(merged);
      MC.settings.lastSync = Date.now(); MC.saveSettings();
      MC.syncState.error = ''; ok = true;
      if (!ic && !dav) recoverProfile().catch(() => {});
    } catch (e) {
      MC.syncState.error = e.message || '同步失败';
    } finally {
      MC.syncState.busy = false; MC.onSyncStatus();
      if (again) { again = false; MC.sync(); }
    }
    return ok;
  };
})();
