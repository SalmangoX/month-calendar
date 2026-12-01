package io.github.salmangox.monthcalendar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Icon;
import android.os.Bundle;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.RelativeSizeSpan;
import android.text.style.StrikethroughSpan;
import android.text.style.StyleSpan;
import android.util.SizeF;
import android.widget.RemoteViews;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.time.temporal.IsoFields;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 三种桌面小组件的绘制。只用 RemoteViews 支持的控件和方法，深浅色跟随系统自动切换。 */
final class Widgets {
    static final String ACT_PREV = "io.github.salmangox.monthcalendar.PREV";
    static final String ACT_NEXT = "io.github.salmangox.monthcalendar.NEXT";
    static final String ACT_HOME = "io.github.salmangox.monthcalendar.HOME";
    private static final int WHITE = 0xFFFFFFFF;
    /** 不在本月的日期：半透明灰，浅色和深色背景上都合适 */
    private static final int DIM = 0x80888890;
    // 【联动:优先级色条】见 CLAUDE.md「联动分组」
    private static final int[] CHIP = {R.drawable.chip_p0, R.drawable.chip_p1, R.drawable.chip_p2, R.drawable.chip_p3};
    private static final int[] SOFT = {R.drawable.chip_p0_soft, R.drawable.chip_p1_soft, R.drawable.chip_p2_soft, R.drawable.chip_p3_soft};
    private static final int[] DOT = {R.drawable.dot_p0, R.drawable.dot_p1, R.drawable.dot_p2, R.drawable.dot_p3};
    private static final int[] BAR = {R.drawable.bar_p0, R.drawable.bar_p1, R.drawable.bar_p2, R.drawable.bar_p3};
    private static final int[] PCOL = {R.color.p0, R.color.p1, R.color.p2, R.color.p3};

    private Widgets() { }

    static void updateAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, MonthWidget.class))) m.updateAppWidget(id, month(c, id, m.getAppWidgetOptions(id)));
        for (int id : m.getAppWidgetIds(new ComponentName(c, TodayWidget.class))) updateList(c, m, id, today(c));
        for (int id : m.getAppWidgetIds(new ComponentName(c, SchedWidget.class))) m.updateAppWidget(id, sched(c, id, m.getAppWidgetOptions(id)));
        for (int id : m.getAppWidgetIds(new ComponentName(c, DaysWidget.class))) m.updateAppWidget(id, days(c, m.getAppWidgetOptions(id)));
    }

    static int count(Context c, Class<?> cls) {
        return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, cls)).length;
    }

    private static void updateList(Context c, AppWidgetManager m, int id, RemoteViews rv) {
        m.updateAppWidget(id, rv);
    }

    // ---------- 资源 id（42 个格子，按名字查一次后缓存） ----------
    private static int[] N, CELL, MORE, DOTS, WDAY, BARS, ROW, ST, SB, SV, STK, CNT;
    private static int[][] SE;
    private static int[][] EV, OD;

    private static synchronized void ids(Context c) {
        if (N != null) return;
        String pkg = c.getPackageName();
        android.content.res.Resources r = c.getResources();
        N = new int[42]; CELL = new int[42]; MORE = new int[42]; DOTS = new int[42]; WDAY = new int[7];
        ROW = new int[6];
        for (int k = 0; k < 6; k++) ROW[k] = r.getIdentifier("row" + k, "id", pkg);
        EV = new int[42][MAX_EV]; OD = new int[42][3]; STK = new int[42]; CNT = new int[42]; SE = new int[42][2];
        for (int i = 0; i < 42; i++) {
            N[i] = r.getIdentifier("n" + i, "id", pkg);
            CELL[i] = r.getIdentifier("c" + i, "id", pkg);
            MORE[i] = r.getIdentifier("m" + i, "id", pkg);
            DOTS[i] = r.getIdentifier("g" + i, "id", pkg);
            STK[i] = r.getIdentifier("k" + i, "id", pkg);
            CNT[i] = r.getIdentifier("q" + i, "id", pkg);
            SE[i][0] = r.getIdentifier("s" + i + "_0", "id", pkg);
            SE[i][1] = r.getIdentifier("s" + i + "_1", "id", pkg);
            for (int k = 0; k < 3; k++) OD[i][k] = r.getIdentifier("o" + i + "_" + k, "id", pkg);
            for (int k = 0; k < MAX_EV; k++) {
                EV[i][k] = r.getIdentifier("e" + i + "_" + k, "id", pkg);
            }
        }
        for (int k = 0; k < 7; k++) WDAY[k] = r.getIdentifier("wd" + k, "id", pkg);
        BARS = new int[6]; ST = new int[6]; SB = new int[6]; SV = new int[6];
        for (int k = 0; k < 6; k++) {
            BARS[k] = r.getIdentifier("b" + k, "id", pkg);
            ST[k] = r.getIdentifier("st" + k, "id", pkg);   // 月份交界线：这一行顶边、底边、交界列的竖线
            SB[k] = r.getIdentifier("sb" + k, "id", pkg);
            SV[k] = r.getIdentifier("sv" + k, "id", pkg);
        }
    }

    /**
     * 整月格子先全部恢复成布局里的默认样子（普通背景、正文色、色条 / 圆点 / 「+n」 / 横条 / 交界线都藏起来）。
     * 桌面更新小组件时会在原来那套格子上「补改」，不会重新建：只给今天设高亮、别的格子不改回去的话，
     * 昨天那一格的高亮会一直留着（换月后那一格换了数字，看起来就是两天同时被选中）。
     */
    private static void resetGrid(Context c, RemoteViews rv, int rows) {
        int G = android.view.View.GONE;
        for (int r = 0; r < 6; r++) {
            if (ROW[r] != 0) rv.setViewVisibility(ROW[r], r < rows ? android.view.View.VISIBLE : G);
            rv.setViewVisibility(BARS[r], G);
            if (ST[r] != 0) { rv.setViewVisibility(ST[r], G); rv.setViewVisibility(SB[r], G); rv.setViewVisibility(SV[r], G); }
        }
        for (int i = 0; i < rows * 7; i++) {
            int row = i / 7, col = i % 7;
            rv.setInt(CELL[i], "setBackgroundResource", row < 5 ? (col < 6 ? R.drawable.cell_rb : R.drawable.cell_b) : (col < 6 ? R.drawable.cell_r : R.drawable.cell_n));
            rv.setInt(N[i], "setBackgroundResource", 0);
            rv.setColorInt(N[i], "setTextColor", TEXT_L, TEXT_D);
            for (int k = 0; k < MAX_EV; k++) rv.setViewVisibility(EV[i][k], G);
            for (int k = 0; k < 3; k++) rv.setViewVisibility(OD[i][k], G);
            rv.setViewVisibility(DOTS[i], G);
            rv.setViewVisibility(MORE[i], G);
            rv.setViewVisibility(STK[i], G);
            rv.setViewVisibility(SE[i][0], G);
            rv.setViewVisibility(SE[i][1], G);
            rv.setViewVisibility(CNT[i], G);
        }
    }

    // ---------- 整月 ----------
    /** 这个小组件当前往前/往后翻了几个月；超过 30 分钟没动就回到本月 */
    static int offset(Context c, int id) {
        SharedPreferences p = Store.prefs(c);
        if (System.currentTimeMillis() - p.getLong("moffAt_" + id, 0) > 30 * 60_000L) return 0;
        return p.getInt("moff_" + id, 0);
    }

    static void setOffset(Context c, int id, int off) {
        Store.prefs(c).edit().putInt("moff_" + id, off).putLong("moffAt_" + id, System.currentTimeMillis()).apply();
    }

    static RemoteViews month(Context c, int id, Bundle opts) {
        ids(c);
        // 折叠屏的外屏和内屏、横竖屏尺寸不同：每种尺寸按格子高度决定每格显示几条事件
        List<SizeF> sizes = new ArrayList<>();
        if (opts != null) {
            @SuppressWarnings("deprecation")
            ArrayList<SizeF> s = opts.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (s != null) sizes.addAll(s);
        }
        if (sizes.isEmpty()) {
            int h = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
            int w = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
            return monthViews(c, id, capacity(h > 0 ? h : 300), w > 0 ? w : 320, h > 0 ? h : 300);
        }
        // 跨天横条要按实际宽度画，所以按「每格条数 + 宽度」分别生成
        Map<String, RemoteViews> byCap = new HashMap<>();
        Map<SizeF, RemoteViews> map = new HashMap<>();
        for (SizeF s : sizes) {
            int cap = capacity(s.getHeight());
            String key = cap + "x" + Math.round(s.getWidth()) + "x" + Math.round(s.getHeight());
            RemoteViews rv = byCap.get(key);
            if (rv == null) { rv = monthViews(c, id, cap, s.getWidth(), s.getHeight()); byCap.put(key, rv); }
            map.put(s, rv);
        }
        if (byCap.size() == 1) return byCap.values().iterator().next();
        return new RemoteViews(map);
    }

    /** 每格能放几条事件：≥1 显示色条；0 显示圆点；-1 只显示日期 */
    /** 每格最多几条色条（widget_month.xml 里每格 e0–e4 五个位置） */
    private static final int MAX_EV = 5;
    private static int capacity(float heightDp) { return capacity(heightDp, 6); }
    /** 按这个月实际几行算每格能放几条（以前一律按 6 行算：只有 5 行的月份每行其实高 20%，三星上明明放得下也被折叠） */
    private static int capacity(float heightDp, int rows) {
        float cell = (heightDp - 4 - 30 - 15 - 0.6f) / rows;   // 标题行 30dp（widget_month.xml 的 m_head）、星期行 15dp
        float room = cell - 1.5f - 17f;
        int cap = (int) Math.floor((room - 0.5f) / 14.5f);
        if (cap >= 1) return Math.min(cap, MAX_EV);
        return room >= 7 ? 0 : -1;
    }


    private static RemoteViews monthViews(Context c, int id, int cap, float widthDp, float heightDp) {
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_month);
        Data d = Store.data(c);
        int ws = Store.prefs(c).getInt("weekStart", 0) == 1 ? 1 : 0;
        int off = offset(c, id);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        YearMonth ym = YearMonth.from(today).plusMonths(off);
        LocalDate first = ym.atDay(1);
        int jsDay = first.getDayOfWeek().getValue() % 7; // 周日 = 0，与网页一致
        LocalDate start = first.minusDays((jsDay - ws + 7) % 7);

        monthHead(rv, I18n.monTitle(ym.getMonthValue()), ym, off == 0, today, ws);

        // 这个月实际需要几行：最后一整行都是下个月的话，整行去掉（列是等分的，隐藏一格会自动重排）
        int off0 = (jsDay - ws + 7) % 7;
        int rows = (int) Math.ceil((off0 + ym.lengthOfMonth()) / 7.0);
        resetGrid(c, rv, rows);   // 也管隐藏多余的行
        cap = capacity(heightDp, rows);   // 按实际行数重算
        // 格子里摆满色条后底下还剩多高（放「+n」用）：和 capacity() 同一套算法
        float cellH = (heightDp - 4 - 30 - 15 - 0.6f) / rows, spare = cellH - 1.5f - 17f - Math.max(cap, 0) * SLOT_DP - 3.5f;
        seams(c, rv, rows, off0, ym.lengthOfMonth(), widthDp);

        for (int i = 0; i < 42; i++) {
            if (i >= rows * 7) continue;
            LocalDate day = start.plusDays(i);
            boolean in = day.getMonthValue() == ym.getMonthValue();
            rv.setTextViewText(N[i], String.valueOf(day.getDayOfMonth()));
            if (day.equals(today)) {
                // 今天整格叠一层淡主色（边框样式按格子位置：前 5 行 / 前 6 列有右边或下边框）
                int row = i / 7, col = i % 7;
                rv.setInt(CELL[i], "setBackgroundResource", row < 5 ? (col < 6 ? R.drawable.cell_rb_today : R.drawable.cell_b_today) : (col < 6 ? R.drawable.cell_r_today : R.drawable.cell_n_today));
                rv.setInt(N[i], "setBackgroundResource", R.drawable.today_bg);
                rv.setTextColor(N[i], WHITE);
            } else if (!in) {
                rv.setTextColor(N[i], DIM);
            }
            List<Data.Event> evs = d.on(day);
            if (evs.isEmpty() || cap >= 1) continue; // 有色条时按周排位，见下面
            if (cap == 0) {
                int k = 0;
                for (Data.Event e : evs) {
                    if (e.done || k >= 3) continue;
                    rv.setViewVisibility(OD[i][k], android.view.View.VISIBLE);
                    rv.setImageViewResource(OD[i][k], DOT[e.priority]);
                    Integer dc = d.calColorOf(e);
                    if (dc != null) rv.setColorStateList(OD[i][k], "setImageTintList", ColorStateList.valueOf(dc), ColorStateList.valueOf(dc));
                    k++;
                }
                if (k > 0) rv.setViewVisibility(DOTS[i], android.view.View.VISIBLE);
            }
        }

        // 色条：按周排位。跨天的全天事件画成一整条横条（盖在格子上面，跨过格子之间的线），单天事件放进自己那一行
        if (cap >= 1) {
            for (int r = 0; r < 6; r++) {
                List<List<Data.Event>> evsBy = new ArrayList<>();
                for (int k = 0; k < 7; k++) evsBy.add(d.on(start.plusDays(r * 7 + k)));
                WeekLanes<Data.Event> lay = WeekLanes.lay(evsBy, e -> e.days > 1 && e.time.isEmpty(), Data.ORDER);
                int[] lim = new int[7];
                for (int k = 0; k < 7; k++) {
                    int i = r * 7 + k;
                    List<Object> o = lay.occ.get(k);
                    lim[k] = Math.min(o.size(), cap); // 「+n」放在日期右边，事件行全部留给事件
                    boolean in = start.plusDays(i).getMonthValue() == ym.getMonthValue();
                    int hidden = 0;
                    for (int s = lim[k]; s < o.size(); s++) if (o.get(s) != null) hidden++;
                    // 有时间的事件：格子里还有空行，就在色条下面那一行显示时间（和应用一致），否则色条右端点一个小点。
                    // 时间行会把下面的事件往下挤，所以只给最后一条跨天横条下面的事件加（横条按行号画在图上）
                    int lastBar = -1, nt = 0;
                    for (int s = 0; s < lim[k]; s++) if (WeekLanes.isBar(o.get(s))) lastBar = s;
                    for (int s = lastBar + 1; s < lim[k]; s++) {
                        Object it = o.get(s);
                        if (it != null && !WeekLanes.isBar(it) && !((Data.Event) it).time.isEmpty()) nt++;
                    }
                    boolean withTime = nt > 0 && hidden == 0 && lim[k] + nt <= cap;
                    int p = 0;
                    for (int s = 0; s < lim[k]; s++) {
                        Object it = o.get(s);
                        if (it == null || WeekLanes.isBar(it)) { rv.setViewVisibility(EV[i][p++], android.view.View.INVISIBLE); continue; } // 占位，让下面的事件和横条对齐
                        Data.Event e = (Data.Event) it;
                        boolean tl = withTime && s > lastBar && !e.time.isEmpty();
                        chip(c, rv, EV[i][p++], e, in, !e.time.isEmpty() && !tl);
                        if (tl) timeLine(c, rv, EV[i][p++], e, in, widthDp / 7f - 4.5f);
                    }
                    if (hidden > 0) {
                        // 放不下的事件：最后一条色条下面露出一两层更窄更淡的同色边（像一叠卡片，颜色是被藏起来的那几条），
                        // 格子底下还有地方就在右下角写淡淡的「+n」，没地方就写在日期右边（用户选的 C）
                        rv.setViewVisibility(STK[i], android.view.View.VISIBLE);
                        int e2 = 0;
                        for (int s = lim[k]; s < o.size() && e2 < 2; s++) {
                            Object it = o.get(s);
                            if (it == null) continue;
                            Data.Event he = WeekLanes.isBar(it) ? ((WeekLanes.Bar<Data.Event>) it).e : (Data.Event) it;
                            Integer hc = d.calColorOf(he);
                            int col = hc != null ? hc : c.getColor(PCOL[he.priority]);
                            int a = (e2 == 0 ? 0x8C : 0x4D) / (in ? 1 : 2);
                            rv.setViewVisibility(SE[i][e2], android.view.View.VISIBLE);
                            rv.setColorStateList(SE[i][e2], "setImageTintList", ColorStateList.valueOf(alpha(col, a)), ColorStateList.valueOf(alpha(col, a)));
                            e2++;
                        }
                        int cnt = spare >= 13f ? CNT[i] : MORE[i];
                        rv.setViewVisibility(cnt, android.view.View.VISIBLE);
                        rv.setTextViewText(cnt, "+" + hidden);
                    }
                }
                final LocalDate wk0 = start.plusDays(r * 7L);
                List<WeekLanes.Seg<Data.Event>> segs = lay.segments(lim,
                        (e, col) -> e.date.equals(wk0.plusDays(col)), (e, col) -> e.end().equals(wk0.plusDays(col)));
                if (segs.isEmpty()) continue;
                int lanes = 0;
                for (WeekLanes.Seg<Data.Event> g : segs) lanes = Math.max(lanes, g.slot + 1);
                // 浅色、深色各画一张，桌面切换深浅色时自动换（和格子里的色条一样跟着系统走）
                rv.setIcon(BARS[r], "setImageIcon",
                        Icon.createWithBitmap(barsBitmap(c, segs, widthDp, lanes, wk0, ym, false)),
                        Icon.createWithBitmap(barsBitmap(c, segs, widthDp, lanes, wk0, ym, true)));
                rv.setViewLayoutHeight(BARS[r], lanes * SLOT_DP - 1f, android.util.TypedValue.COMPLEX_UNIT_DIP);
                rv.setViewVisibility(BARS[r], android.view.View.VISIBLE);
            }
        }

        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "", 100 + id));
        rv.setOnClickPendingIntent(R.id.m_prev, action(c, id, ACT_PREV, 1));
        rv.setOnClickPendingIntent(R.id.m_next, action(c, id, ACT_NEXT, 2));
        rv.setOnClickPendingIntent(R.id.m_today, action(c, id, ACT_HOME, 3));
        return rv;
    }


    // ---------- 整月标题、星期、月份交界线（和 App 月视图一样）【联动:顶部悬浮】 ----------
    // 正文色 / 次要文字色（和 colors.xml 的 w_text / w_text2 一样；RemoteViews 按深浅色各给一个）
    private static final int TEXT_L = 0xFF171B20, TEXT_D = 0xFFEEEEF1, TEXT2_L = 0xFF747B83, TEXT2_D = 0xFF8C8E97;

    /**
     * 编辑式标题：大号粗体月份 + 同一条基线上的眉题（显示本月时「2026　第 48 周」，今天的 ISO 周数；翻到别的月份只写年份）；
     * 翻到别的月份时右边出现「本月」胶囊。星期一行：周末淡一点（透明度 .55），显示本月时今天那一列用正文色、加粗。
     */
    private static void monthHead(RemoteViews rv, String title, YearMonth ym, boolean cur, LocalDate today, int ws) {
        rv.setTextViewText(R.id.m_title, title);
        String y = String.valueOf(ym.getYear());
        rv.setTextViewText(R.id.m_year, cur ? I18n.t("{0}　第 {1} 周", y, today.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)) : y);
        rv.setTextViewText(R.id.m_today, I18n.t("本月"));
        rv.setViewVisibility(R.id.m_today, cur ? android.view.View.GONE : android.view.View.VISIBLE);
        int tdw = today.getDayOfWeek().getValue() % 7;   // 周日 = 0
        for (int k = 0; k < 7; k++) {
            int wd = (k + ws) % 7;
            String s = I18n.wdHead(wd);
            if (cur && wd == tdw) {
                SpannableString b = new SpannableString(s);
                b.setSpan(new StyleSpan(Typeface.BOLD), 0, b.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                rv.setTextViewText(WDAY[k], b);
                rv.setColorInt(WDAY[k], "setTextColor", TEXT_L, TEXT_D);
            } else {
                rv.setTextViewText(WDAY[k], s);
                int a = wd == 0 || wd == 6 ? 0x8C : 0xFF;   // 周末 55%
                rv.setColorInt(WDAY[k], "setTextColor", alpha(TEXT2_L, a), alpha(TEXT2_D, a));
            }
        }
    }

    /** Cadence logo 渐变（横向，0–160dp 从紫到杏、160–320dp 再回来；和网页 .mframe i 一样） */
    private static final int[] SEAM = {0xFF9E9AC8, 0xFFC7B3CF, 0xFFEBC7A6, 0xFFC7B3CF, 0xFF9E9AC8};
    private static final float[] SEAM_AT = {0f, .25f, .5f, .75f, 1f};
    private static final float SEAM_P = 320f, SEAM_W = 1.2f;
    private static final int SEAM_A = 0xF2;   // 透明度 .95

    /** 横坐标 x（dp）处的渐变色 */
    private static int seamColor(float x) {
        float t = (((x % SEAM_P) + SEAM_P) % SEAM_P) / (SEAM_P / 4f);
        int i = Math.min((int) t, 3);
        return mix(SEAM[i + 1], SEAM[i], t - i);
    }

    /**
     * 月份交界线（和 App 的 drawFrame 一样，阶梯形，只画一条线、不框整个月；小组件里不做流动动画）：
     * 第一行左边有上个月的日子时，线沿上个月那几格的底边走到交界列，竖着上到这一行的顶，再沿本月那几格的顶边走到最右；
     * 最后一行右边有下个月的日子时同理。整行都是同一个月的不画。
     * 每行有三块：顶边一条（st）、底边一条（sb）——按小组件宽度画成渐变细线图，fitXY 铺满整行宽；交界列一根竖线（sv）。
     */
    private static void seams(Context c, RemoteViews rv, int rows, int off0, int len, float widthDp) {
        if (ST == null || ST[0] == 0) return;
        if (off0 > 0) seamRow(c, rv, 0, off0, widthDp);
        int e = off0 + len - (rows - 1) * 7;   // 最后一行里本月有几天
        if (e > 0 && e < 7) seamRow(c, rv, rows - 1, e, widthDp);
    }

    /** 第 r 行：前 col 格底边、第 col 列左边竖线、col 往右的顶边 */
    private static void seamRow(Context c, RemoteViews rv, int r, int col, float widthDp) {
        float x = col * widthDp / 7f, half = SEAM_W / 2f;
        rv.setImageViewBitmap(SB[r], seamStrip(c, widthDp, 1f, x + half));
        rv.setViewVisibility(SB[r], android.view.View.VISIBLE);
        rv.setImageViewBitmap(ST[r], seamStrip(c, widthDp, x - half, widthDp - 1f));
        rv.setViewVisibility(ST[r], android.view.View.VISIBLE);
        rv.setViewLayoutMargin(SV[r], RemoteViews.MARGIN_LEFT, x - half, android.util.TypedValue.COMPLEX_UNIT_DIP);
        rv.setInt(SV[r], "setBackgroundColor", alpha(seamColor(x), SEAM_A));
        rv.setViewVisibility(SV[r], android.view.View.VISIBLE);
    }

    /** 一条和小组件同宽、1.2dp 高的透明图，只在 x0–x1 之间画圆头的渐变线 */
    private static Bitmap seamStrip(Context c, float widthDp, float x0, float x1) {
        float sc = Math.min(2.5f, c.getResources().getDisplayMetrics().density);
        int W = Math.max(1, Math.round(widthDp * sc)), H = Math.max(1, Math.round(SEAM_W * sc));
        Bitmap bm = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bm);
        cv.scale(sc, sc);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setShader(new android.graphics.LinearGradient(0, 0, SEAM_P, 0, SEAM, SEAM_AT, android.graphics.Shader.TileMode.REPEAT));
        p.setAlpha(SEAM_A);
        float h = H / sc;
        cv.drawRoundRect(new RectF(Math.max(0, x0), 0, Math.min(widthDp, x1), h), h / 2f, h / 2f, p);
        return bm;
    }

    /** 深色模式的色条：专门设计的深色调和文字色（与应用 MC.PAL.dark 一致），下标 = 优先级 */
    private static final int[] DARK_FILL = {0xFF383B3F, 0xFF255593, 0xFFBB6800, 0xFFAC312C};
    private static final int[] DARK_INK = {0xFFE8E9EB, 0xFFDDEBFD, 0xFFFCE5D3, 0xFFFFE2DE};

    private static int alpha(int col, int a) { return (col & 0x00FFFFFF) | (a << 24); }
    /** 按比例混两个颜色（k 是 a 的比例，和网页 color-mix 一样） */
    private static int mix(int a, int b, float k) {
        int r = Math.round(((a >> 16) & 255) * k + ((b >> 16) & 255) * (1 - k)), g = Math.round(((a >> 8) & 255) * k + ((b >> 8) & 255) * (1 - k)), bl = Math.round((a & 255) * k + (b & 255) * (1 - k));
        return 0xFF000000 | (r << 16) | (g << 8) | bl;
    }

    /** 中文小一号：色条上的中文按 0.947 倍（9.5 → 9，和网页 .chip .cj 一样），英文、数字不变【联动:优先级色条】 */
    static final float CJK_K = 0.947f;
    static boolean isCjk(char ch) { return (ch >= 0x2E80 && ch <= 0x9FFF) || (ch >= 0xF900 && ch <= 0xFAFF) || (ch >= 0x3000 && ch <= 0x303F) || (ch >= 0xFF00 && ch <= 0xFFEF); }
    private static CharSequence chipText(String title, boolean strike) {
        SpannableString s = new SpannableString(title);
        for (int i = 0; i < title.length();) {
            if (!isCjk(title.charAt(i))) { i++; continue; }
            int j = i; while (j < title.length() && isCjk(title.charAt(j))) j++;
            s.setSpan(new RelativeSizeSpan(CJK_K), i, j, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            i = j;
        }
        if (strike) s.setSpan(new StrikethroughSpan(), 0, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return s;
    }
    /** 分日历事件的字色（左竖条样式）：浅色 72% 事件色 + 深字，深色 50% 事件色 + 白（和网页 .chip.sub 一样）；已完成 / 别的月份用淡灰 */
    private static int subInk(int col, boolean dark, boolean soft) { return soft ? (dark ? 0xFF6E7178 : 0xFFA4A6AD) : dark ? mix(col, 0xFFFFFFFF, .5f) : mix(col, 0xFF16141D, .72f); }

    /** 格子里一行的高度：色条 13.5dp + 上间距 1dp（与 widget_month.xml 一致） */
    private static final float SLOT_DP = 14.5f;

    /**
     * 一周的跨天横条画成一张透明图：和格子里的色条同样的颜色、圆角、字号；
     * 延续到上一周 / 下一周的一端是平的。图片宽度 = 小组件宽度，7 等分对应 7 个格子。
     */
    private static Bitmap barsBitmap(Context c, List<WeekLanes.Seg<Data.Event>> segs, float widthDp, int lanes, LocalDate wk0, YearMonth ym, boolean dark) {
        // 最多按 2.5 倍画：折叠屏内屏很宽、又有好几种尺寸，太大的图会超过小组件的内存上限
        float sc = Math.min(2.5f, c.getResources().getDisplayMetrics().density);
        int W = Math.max(1, Math.round(widthDp * sc)), H = Math.max(1, Math.round((lanes * SLOT_DP - 1f) * sc));
        Bitmap bm = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bm);
        cv.scale(sc, sc);
        float cw = widthDp / 7f, h = 13.5f, rad = 5.5f;   // 圆角约为高度的 0.41（和 App 色条 15px 高 6.5 圆角、chip_p*.xml 一样）【联动:优先级色条】
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setTextSize(9f);
        // 字重和格子里的色条一致：浅色 700、深色 500
        text.setTypeface(Typeface.create(Typeface.DEFAULT, dark ? 500 : 700, false));
        Paint.FontMetrics fm = text.getFontMetrics();
        for (WeekLanes.Seg<Data.Event> g : segs) {
            Data.Event e = g.e;
            boolean out = true; // 整段都不在本月：和格子里的色条一样变淡
            for (int k = g.a; k <= g.b; k++) if (wk0.plusDays(k).getMonthValue() == ym.getMonthValue()) { out = false; break; }
            boolean softy = e.done || out;
            float x0 = g.a * cw + (g.openL ? 0 : 1), x1 = (g.b + 1) * cw - (g.openR ? 0 : 1), y = g.slot * SLOT_DP;
            Integer cc = Data.CUR != null ? Data.CUR.calColorOf(e) : null;
            int col = cc != null ? cc : c.getColor(PCOL[e.priority]);
            int[] dk = cc != null ? CourseColors.darkTone(cc) : new int[]{DARK_FILL[e.priority], DARK_INK[e.priority]};
            boolean sub = !e.cal.isEmpty();   // 分日历的事件：左边一根竖条 + 淡底 + 同色字（和格子里的 sub_chip 一样）
            android.graphics.Path path = barPath(x0, y, x1 - x0, h, rad, g.openL, g.openR);
            int ink;
            if (sub) {
                fill.setColor(alpha(col, softy ? 0x12 : 0x33));
                cv.drawPath(path, fill);
                if (!g.openL) { cv.save(); cv.clipPath(path); fill.setColor(softy ? alpha(col, 0x59) : col); cv.drawRect(x0, y, x0 + 3, y + h, fill); cv.restore(); }
                ink = subInk(col, dark, softy);
            } else {
                // 颜色和格子里的色条一样：浅色实色 + 白字；深色用专门的深色调 + 柔白字；已完成 / 不在本月用淡色（与 p*_soft 相同的透明度）
                fill.setColor(softy ? alpha(col, dark ? 0x4D : 0x40) : dark ? dk[0] : col);
                cv.drawPath(path, fill);
                ink = softy ? col : dark ? dk[1] : WHITE;
            }
            text.setStrikeThruText(e.done);
            float tx = x0 + (sub && !g.openL ? 5f : 2.5f), right = x1 - 1f, ty = y + h / 2f - (fm.ascent + fm.descent) / 2f;
            // 放不下的字在右端 6dp 里渐隐，不一刀切（和网页、格子里的色条一样）
            text.setShader(new android.graphics.LinearGradient(right - 7f, 0, right, 0, ink, alpha(ink, Math.round(((ink >>> 24) & 255) * .45f)), android.graphics.Shader.TileMode.CLAMP));   // 最淡留 45%（和 App 一样）
            cv.save();
            cv.clipRect(x0 + 1.5f, y, right, y + h);
            String title = e.title.isEmpty() ? I18n.t("（无标题）") : e.title;
            for (int i = 0; i < title.length() && tx < right;) {   // 中文小一号：一段一段画
                boolean cj = isCjk(title.charAt(i)); int j = i;
                while (j < title.length() && isCjk(title.charAt(j)) == cj) j++;
                text.setTextSize(cj ? 9f * CJK_K : 9f);
                String run = title.substring(i, j);
                cv.drawText(run, tx, ty, text);
                tx += text.measureText(run);
                i = j;
            }
            text.setShader(null); text.setTextSize(9f);
            cv.restore();
        }
        return bm;
    }

    /** 只在没有延续的一端做圆角 */
    private static android.graphics.Path barPath(float x, float y, float w, float h, float r, boolean openL, boolean openR) {
        float rl = openL ? 0 : r, rr = openR ? 0 : r;
        android.graphics.Path p = new android.graphics.Path();
        p.addRoundRect(new RectF(x, y, x + w, y + h), new float[]{rl, rl, rr, rr, rr, rr, rl, rl}, android.graphics.Path.Direction.CW);
        return p;
    }

    /** 色条下面的时间行：用下一个事件位，去掉底色，灰色小字；放不下完整时间段就只写开始时间 */
    private static void timeLine(Context c, RemoteViews rv, int vid, Data.Event e, boolean inMonth, float availDp) {
        boolean h12 = Data.h12(c);
        String t = e.endTime.isEmpty() ? Data.fmt(e.time, h12, false) : Data.range(e.time, e.endTime, h12);
        Paint p = new Paint();
        p.setTextSize(8f);
        p.setTypeface(Typeface.create(Typeface.DEFAULT, 700, false));
        if (p.measureText(t) > availDp) t = Data.fmt(e.time, h12, false);
        rv.setViewVisibility(vid, android.view.View.VISIBLE);
        rv.setTextViewText(vid, t);
        rv.setTextViewTextSize(vid, android.util.TypedValue.COMPLEX_UNIT_DIP, 8f);
        rv.setInt(vid, "setBackgroundResource", 0);
        int a = e.done || !inMonth ? 0x80 : 0xFF;
        rv.setColorInt(vid, "setTextColor", alpha(0xFF747B83, a), alpha(0xFF8C8E97, a));
    }

    private static void chip(Context c, RemoteViews rv, int vid, Data.Event e, boolean inMonth) { chip(c, rv, vid, e, inMonth, false); }

    /** tm：有具体时间但放不下时间行 → 色条右端一个小点（和应用一致） */
    private static void chip(Context c, RemoteViews rv, int vid, Data.Event e, boolean inMonth, boolean tm) {
        String title = e.title.isEmpty() ? I18n.t("（无标题）") : e.title;
        rv.setViewVisibility(vid, android.view.View.VISIBLE);
        // 放不下的字直接截断（用户定的：不加省略号、不淡出，色条右边也不再点「有时间」的小点）
        Integer cc = Data.CUR != null ? Data.CUR.calColorOf(e) : null;
        boolean sub = !e.cal.isEmpty();
        if (sub) {   // 分日历的事件在主日历里：左边一根竖条 + 淡底 + 同色字（和网页 .chip.sub 一样，用户定的）
            int col = cc != null ? cc : c.getColor(PCOL[e.priority]);
            boolean soft = e.done || !inMonth;
            rv.setTextViewText(vid, chipText(title, e.done));
            rv.setInt(vid, "setBackgroundResource", R.drawable.sub_chip);
            rv.setColorStateList(vid, "setBackgroundTintList", ColorStateList.valueOf(soft ? alpha(col, 0x59) : col), ColorStateList.valueOf(soft ? alpha(col, 0x59) : col));
            rv.setColorInt(vid, "setTextColor", subInk(col, false, soft), subInk(col, true, soft));
            float d = c.getResources().getDisplayMetrics().density;
            rv.setViewPadding(vid, Math.round(5 * d), 0, Math.round(1 * d), 0);   // 字让开竖条
            return;
        }
        if (cc != null) { // 记录日历的颜色：和应用一致，深色用同一套算法生成的深色调
            int[] dk = CourseColors.darkTone(cc);
            rv.setInt(vid, "setBackgroundResource", R.drawable.cal_chip);
            if (e.done || !inMonth) {
                rv.setTextViewText(vid, chipText(title, e.done));
                rv.setColorStateList(vid, "setBackgroundTintList", ColorStateList.valueOf(alpha(cc, 0x40)), ColorStateList.valueOf(alpha(cc, 0x4D)));
                rv.setTextColor(vid, cc);
            } else {
                rv.setTextViewText(vid, chipText(title, e.done));
                rv.setColorStateList(vid, "setBackgroundTintList", ColorStateList.valueOf(cc), ColorStateList.valueOf(dk[0]));
                rv.setColorInt(vid, "setTextColor", WHITE, dk[1]);
            }
            return;
        }
        if (e.done || !inMonth) {
            int ink = c.getColor(PCOL[e.priority]);
            rv.setTextViewText(vid, chipText(title, e.done));
            rv.setInt(vid, "setBackgroundResource", SOFT[e.priority]);
            rv.setTextColor(vid, ink);
        } else {
            rv.setTextViewText(vid, chipText(title, e.done));
            rv.setInt(vid, "setBackgroundResource", CHIP[e.priority]); // 底色：深色时是 52% 透明（values-night）
            // 字色：浅色白字；深色是带 20% 事件色的柔白，和应用一致。桌面切换深浅色时自动跟着变
            rv.setColorInt(vid, "setTextColor", WHITE, DARK_INK[e.priority]);
        }
    }


    private static PendingIntent action(Context c, int id, String act, int k) {
        Intent i = new Intent(c, MonthWidget.class).setAction(act).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getBroadcast(c, id * 8 + k, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------- 今日 ----------
    static String dayLabel(LocalDate d, LocalDate today) {
        long n = ChronoUnit.DAYS.between(today, d);
        String md = I18n.zh() ? d.getMonthValue() + "月" + d.getDayOfMonth() + "日 " + I18n.wk(d.getDayOfWeek().getValue() % 7) : I18n.wk(d.getDayOfWeek().getValue() % 7) + ", " + I18n.md(d.getMonthValue(), d.getDayOfMonth());
        if (n == 0) return I18n.t("今天 · {0}", md);
        if (n == 1) return I18n.t("明天 · {0}", md);
        if (n == 2) return I18n.t("后天 · {0}", md);
        return md;
    }

    private static String rel(LocalDate d, LocalDate today) {
        long n = ChronoUnit.DAYS.between(today, d);
        return n == 0 ? I18n.t("今天") : n == 1 ? I18n.t("明天") : n == -1 ? I18n.t("昨天") : n > 0 ? I18n.t("{0} 天后", n) : I18n.t("{0} 天前", -n);
    }

    static RemoteViews today(Context c) {
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_list);
        Data d = Store.data(c);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        rv.setTextViewText(R.id.l_title, I18n.t("今天"));
        rv.setTextViewText(R.id.l_sub, I18n.zh() ? today.getMonthValue() + "月" + today.getDayOfMonth() + "日 " + I18n.wk(today.getDayOfWeek().getValue() % 7) : I18n.wk(today.getDayOfWeek().getValue() % 7) + ", " + I18n.md(today.getMonthValue(), today.getDayOfMonth()));

        RemoteViews.RemoteCollectionItems.Builder b = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(false).setViewTypeCount(2);
        int n = 0;
        long key = 0;
        // 已逾期：这个月里（1 号那天看过去一周）结束、还没完成的；无需完成的不算（Data.overdueFrom）
        List<Data.Event> over = new ArrayList<>();
        for (Data.Event e : d.events) {
            if (e.done || e.noDone || (!e.cal.isEmpty() && !d.shownCals.contains(e.cal))) continue; // 记录日历：设为在主日历显示的才算
            LocalDate end = e.end();
            if (end.isBefore(today) && !end.isBefore(Data.overdueFrom(today))) over.add(e);
        }
        over.sort((x, y) -> y.date.compareTo(x.date));
        if (!over.isEmpty()) {
            b.addItem(key++, header(c, I18n.t("已逾期"), c.getColor(R.color.red)));
            for (Data.Event e : over) {
                if (n++ >= 10) break;
                b.addItem(key++, eventRow(c, e, rel(e.date, today)));
            }
        }
        List<Data.Event> todays = d.on(today);
        if (!todays.isEmpty()) {
            if (!over.isEmpty()) b.addItem(key++, header(c, I18n.t("今天"), 0));
            for (Data.Event e : todays) b.addItem(key++, eventRow(c, e, null));
        }
        int later = 0;
        for (int k = 1; k <= 7; k++) {
            LocalDate day = today.plusDays(k);
            List<Data.Event> evs = new ArrayList<>();
            for (Data.Event e : d.on(day)) if (!e.done && !e.date.isBefore(day)) evs.add(e); // 多天事件只在第一天列出
            if (evs.isEmpty()) continue;
            b.addItem(key++, header(c, dayLabel(day, today), 0));
            for (Data.Event e : evs) { b.addItem(key++, eventRow(c, e, null)); later++; }
        }
        boolean empty = over.isEmpty() && todays.isEmpty() && later == 0;
        rv.setViewVisibility(R.id.l_empty, empty ? android.view.View.VISIBLE : android.view.View.GONE);
        rv.setViewVisibility(R.id.l_list, empty ? android.view.View.GONE : android.view.View.VISIBLE);
        if (empty) rv.setTextViewText(R.id.l_empty, Store.hasData(c) ? I18n.t("今天没有事件\n接下来一周也很空闲") : I18n.t("打开节律 App\n同步一次后这里会显示事件"));
        rv.setRemoteAdapter(R.id.l_list, b.build());
        rv.setPendingIntentTemplate(R.id.l_list, template(c, 201));
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#today", 202));
        rv.setOnClickPendingIntent(R.id.l_empty, Engine.openApp(c, "#today", 203));
        return rv;
    }

    private static RemoteViews header(Context c, String text, int color) {
        RemoteViews h = new RemoteViews(c.getPackageName(), R.layout.item_header);
        h.setTextViewText(R.id.it_head, text);
        if (color != 0) h.setTextColor(R.id.it_head, color);
        return h;
    }

    private static RemoteViews eventRow(Context c, Data.Event e, String prefix) {
        RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.item_event);
        String title = e.title.isEmpty() ? I18n.t("（无标题）") : e.title;
        if (e.done) {
            SpannableString s = new SpannableString(title);
            s.setSpan(new StrikethroughSpan(), 0, s.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            r.setTextViewText(R.id.it_title, s);
            r.setInt(R.id.it_bar, "setBackgroundResource", SOFT[e.priority]);
        } else {
            r.setTextViewText(R.id.it_title, title);
            r.setInt(R.id.it_bar, "setBackgroundResource", BAR[e.priority]);
        }
        Integer bc = Data.CUR != null ? Data.CUR.calColorOf(e) : null;
        // 列表的行也会被拿来重用：没有日历色时要把上一条留下的着色清掉
        r.setColorStateList(R.id.it_bar, "setBackgroundTintList", bc != null ? ColorStateList.valueOf(bc) : null);
        String t = e.timeLabel(Data.h12(c));
        String sub = (prefix != null ? prefix + " · " : "") + (t.isEmpty() ? I18n.t("全天") : t);
        if (e.days > 1) sub += " · " + I18n.t("{0} 天", e.days);
        if (!e.note.isEmpty()) sub += " · " + e.note.replace('\n', ' ');
        r.setTextViewText(R.id.it_sub, sub);
        r.setOnClickFillInIntent(R.id.it_root, new Intent().putExtra(MainActivity.EXTRA_HASH, "#today"));
        return r;
    }

    private static PendingIntent template(Context c, int req) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    }

    // ---------- 课表：按小组件大小切换（2×2 单日 / 4×2 横向本周 / 4×4 整月） ----------
    private static final int DAY = 0, WEEK = 1, MONTH = 2;
    // 按形状判断，不用固定高度：三星 One UI（尤其 Fold 的内外屏）每格的高度差别很大
    // 窄（约 2 格宽）= 单日；明显横向的长条 = 本周；接近方形或更高 = 整月
    private static int schedKind(float wDp, float hDp) {
        if (wDp < 250) return DAY;
        if (hDp <= 0 || wDp / hDp >= 1.3f) return WEEK;
        return MONTH;
    }
    static RemoteViews sched(Context c, int id, Bundle opts) {
        List<SizeF> sizes = new ArrayList<>();
        if (opts != null) {
            @SuppressWarnings("deprecation")
            ArrayList<SizeF> s = opts.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (s != null) sizes.addAll(s);
        }
        if (sizes.isEmpty()) {
            int w = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
            int h = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
            int kind = schedKind(w > 0 ? w : 160, h > 0 ? h : 160);
            return kind == MONTH ? schedGrid(c, w > 0 ? w : 320, h > 0 ? h : 320) : schedOf(c, id, kind, h > 0 ? h : 300);
        }
        Map<String, RemoteViews> byKind = new HashMap<>();
        Map<SizeF, RemoteViews> map = new HashMap<>();
        for (SizeF s : sizes) {
            int kind = schedKind(s.getWidth(), s.getHeight());
            String key = kind == MONTH ? "g" + Math.round(s.getWidth()) + "x" + Math.round(s.getHeight()) : String.valueOf(kind);
            RemoteViews rv = byKind.get(key);
            if (rv == null) { rv = kind == MONTH ? schedGrid(c, s.getWidth(), s.getHeight()) : schedOf(c, id, kind, s.getHeight()); byKind.put(key, rv); }
            map.put(s, rv);
        }
        if (byKind.size() == 1) return byKind.values().iterator().next();
        return new RemoteViews(map);
    }
    private static RemoteViews schedOf(Context c, int id, int kind, float hDp) {
        if (kind == WEEK) return schedWeek(c);
        if (kind == MONTH) return schedMonth(c, id, capacity(hDp));
        return schedDay(c);
    }
    /** 课程小色块：一个圆角形状按这门课的颜色着色；浅色实色 + 白字，深色深色调 + 柔白字（桌面切换深浅色时自动跟着变） */
    private static void courseChip(RemoteViews rv, int vid, Data d, String code) {
        int[] t = d.toneOf(code);
        rv.setInt(vid, "setBackgroundResource", R.drawable.crs_chip);
        rv.setColorStateList(vid, "setBackgroundTintList",
                ColorStateList.valueOf(t[CourseColors.BASE]), ColorStateList.valueOf(t[CourseColors.CHIP_D]));
        rv.setColorInt(vid, "setTextColor", WHITE, t[CourseColors.CHIP_INK_D]);
    }
    private static int[] WKC, WKH, WKM;
    private static int[][] WKE;
    private static synchronized void weekIds(Context c) {
        if (WKC != null) return;
        android.content.res.Resources r = c.getResources();
        String pkg = c.getPackageName();
        WKC = new int[7]; WKH = new int[7]; WKM = new int[7]; WKE = new int[7][5];
        for (int d = 0; d < 7; d++) {
            WKC[d] = r.getIdentifier("wk_c" + d, "id", pkg);
            WKH[d] = r.getIdentifier("wk_h" + d, "id", pkg);
            WKM[d] = r.getIdentifier("wk_m" + d, "id", pkg);
            for (int k = 0; k < 5; k++) WKE[d][k] = r.getIdentifier("wk_e" + d + "_" + k, "id", pkg);
        }
    }

    /** 横向本周：每天一列，课程按时间排成色块（周末有课才显示） */
    static RemoteViews schedWeek(Context c) {
        weekIds(c);
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_week);
        Data d = Store.data(c);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        LocalDate mon = today.minusDays(today.getDayOfWeek().getValue() - 1);
        LocalDate sun = mon.plusDays(6);
        rv.setTextViewText(R.id.wk_sub, mon.getMonthValue() + "/" + mon.getDayOfMonth() + " – " + sun.getMonthValue() + "/" + sun.getDayOfMonth());
        for (int i = 0; i < 7; i++) {
            LocalDate date = mon.plusDays(i);
            List<Data.Course> l = new ArrayList<>();
            for (Data.Course co : d.courses) if (co.on(date)) l.add(co);
            boolean show = i < 5 || !l.isEmpty();
            rv.setViewVisibility(WKC[i], show ? android.view.View.VISIBLE : android.view.View.GONE);
            if (!show) continue;
            boolean isToday = date.equals(today);
            rv.setTextViewText(WKH[i], I18n.wk((i + 1) % 7) + "\n" + date.getDayOfMonth());
            rv.setTextColor(WKH[i], isToday ? c.getColor(R.color.sel) : c.getColor(R.color.w_text2));
            rv.setInt(WKC[i], "setBackgroundResource", isToday ? R.drawable.wk_today : 0);   // 别的列要改回去：桌面在原来的格子上补改，昨天的高亮会留着
            int shown = l.size() > 5 ? 4 : l.size();
            for (int k = 0; k < 5; k++) {
                if (k < shown) {
                    Data.Course co = l.get(k);
                    rv.setViewVisibility(WKE[i][k], android.view.View.VISIBLE);
                    rv.setTextViewText(WKE[i][k], co.code + "\n" + Data.fmt(co.start, Data.h12(c), true));
                    courseChip(rv, WKE[i][k], d, co.code);
                } else rv.setViewVisibility(WKE[i][k], android.view.View.INVISIBLE);
            }
            if (l.size() > 5) { rv.setViewVisibility(WKM[i], android.view.View.VISIBLE); rv.setTextViewText(WKM[i], "+" + (l.size() - 4)); }
            else rv.setViewVisibility(WKM[i], android.view.View.GONE);
        }
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#sched", 304));
        return rv;
    }

    /** 整月课表：每天显示当天的课（按日期范围和隔周），可左右翻月 */
    static RemoteViews schedMonth(Context c, int id, int cap) {
        ids(c);
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_month);
        Data d = Store.data(c);
        int ws = Store.prefs(c).getInt("weekStart", 0) == 1 ? 1 : 0;
        int off = schedOffset(c, id);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        YearMonth ym = YearMonth.from(today).plusMonths(off);
        LocalDate first = ym.atDay(1);
        int jsDay = first.getDayOfWeek().getValue() % 7;
        LocalDate start = first.minusDays((jsDay - ws + 7) % 7);
        monthHead(rv, I18n.monthSched(ym.getMonthValue()), ym, off == 0, today, ws);
        int perCell = Math.max(1, cap);
        // 这个月实际需要几行：最后一整行都是下个月的话，整行去掉（列是等分的，隐藏一格会自动重排）
        int off0 = (jsDay - ws + 7) % 7;
        int rows = (int) Math.ceil((off0 + ym.lengthOfMonth()) / 7.0);
        resetGrid(c, rv, rows);   // 也管隐藏多余的行

        for (int i = 0; i < 42; i++) {
            if (i >= rows * 7) continue;
            LocalDate day = start.plusDays(i);
            boolean in = day.getMonthValue() == ym.getMonthValue();
            rv.setTextViewText(N[i], String.valueOf(day.getDayOfMonth()));
            if (day.equals(today)) {
                // 今天整格叠一层淡主色（边框样式按格子位置：前 5 行 / 前 6 列有右边或下边框）
                int row = i / 7, col = i % 7;
                rv.setInt(CELL[i], "setBackgroundResource", row < 5 ? (col < 6 ? R.drawable.cell_rb_today : R.drawable.cell_b_today) : (col < 6 ? R.drawable.cell_r_today : R.drawable.cell_n_today));
                rv.setInt(N[i], "setBackgroundResource", R.drawable.today_bg);
                rv.setTextColor(N[i], WHITE);
            } else if (!in) rv.setTextColor(N[i], DIM);
            List<Data.Course> l = new ArrayList<>();
            for (Data.Course co : d.courses) if (co.on(day)) l.add(co);
            if (l.isEmpty()) continue;
            int show = Math.min(l.size(), perCell); // 「+n」在日期右边，不占事件行
            for (int k = 0; k < Math.min(show, 3); k++) {
                Data.Course co = l.get(k);
                rv.setViewVisibility(EV[i][k], android.view.View.VISIBLE);
                rv.setTextViewText(EV[i][k], co.code);
                courseChip(rv, EV[i][k], d, co.code);
            }
            if (l.size() > show) {
                rv.setViewVisibility(MORE[i], android.view.View.VISIBLE);
                rv.setTextViewText(MORE[i], "+" + (l.size() - show));
            }
        }
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#sched", 305 + id));
        rv.setOnClickPendingIntent(R.id.m_prev, schedAction(c, id, ACT_PREV, 5));
        rv.setOnClickPendingIntent(R.id.m_next, schedAction(c, id, ACT_NEXT, 6));
        rv.setOnClickPendingIntent(R.id.m_today, schedAction(c, id, ACT_HOME, 7));
        return rv;
    }
    static int schedOffset(Context c, int id) {
        SharedPreferences p = Store.prefs(c);
        if (System.currentTimeMillis() - p.getLong("soffAt_" + id, 0) > 30 * 60_000L) return 0;
        return p.getInt("soff_" + id, 0);
    }
    static void setSchedOffset(Context c, int id, int off) {
        Store.prefs(c).edit().putInt("soff_" + id, off).putLong("soffAt_" + id, System.currentTimeMillis()).apply();
    }
    private static PendingIntent schedAction(Context c, int id, String act, int k) {
        Intent i = new Intent(c, SchedWidget.class).setAction(act).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return PendingIntent.getBroadcast(c, 50000 + id * 8 + k, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 4×4：本周详细课表。左边时间轴、每天一列，课程按上下课时间画成色块（整张画成图片，排版不受小组件限制） */
    static RemoteViews schedGrid(Context c, float wDp, float hDp) {
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_image);
        float dens = c.getResources().getDisplayMetrics().density;
        int W = Math.max(120, Math.round(wDp * dens)), H = Math.max(120, Math.round(hDp * dens));
        float k = 1f;
        if ((long) W * H > 2_400_000L) { k = (float) Math.sqrt(2_400_000.0 / ((long) W * H)); W = Math.round(W * k); H = Math.round(H * k); }
        final float dp = dens * k;
        Bitmap bm = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(bm);
        boolean dark = (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int text = c.getColor(R.color.w_text), text2 = c.getColor(R.color.w_text2), line = c.getColor(R.color.w_line), accent = c.getColor(R.color.accent);
        int bg = dark ? 0xFF1B1C21 : 0xFFECF2F5;

        Data d = Store.data(c);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        LocalDate mon = today.minusDays(today.getDayOfWeek().getValue() - 1);
        List<Integer> days = new ArrayList<>();
        List<List<Data.Course>> per = new ArrayList<>();
        int minH = 8, maxH = 18;
        for (int i = 0; i < 7; i++) {
            List<Data.Course> l = new ArrayList<>();
            for (Data.Course co : d.courses) if (co.on(mon.plusDays(i))) l.add(co);
            if (i < 5 || !l.isEmpty()) { days.add(i); per.add(l); }
            for (Data.Course co : l) { minH = Math.min(minH, co.startMin / 60); maxH = Math.max(maxH, (co.endMin + 59) / 60); }
        }
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        float pad = 8 * dp, axis = 30 * dp, headH = 22 * dp, dayH = 20 * dp;
        float gx = pad + axis, gy = pad + headH + dayH, gw = W - gx - pad, gh = H - gy - pad;
        float colW = gw / days.size(), hourH = gh / (maxH - minH);
        float fk = Math.max(.72f, Math.min(1.1f, colW / (64 * dp)));

        // 标题
        p.setTypeface(Typeface.DEFAULT_BOLD); p.setTextSize(13 * dp); p.setColor(accent);
        cv.drawText(I18n.t("本周课表"), pad + 4 * dp, pad + 14 * dp, p);
        float tw = p.measureText(I18n.t("本周课表"));
        p.setTypeface(Typeface.DEFAULT); p.setTextSize(10.5f * dp); p.setColor(text2);
        LocalDate sun = mon.plusDays(6);
        cv.drawText(mon.getMonthValue() + "/" + mon.getDayOfMonth() + " – " + sun.getMonthValue() + "/" + sun.getDayOfMonth(), pad + 10 * dp + tw, pad + 14 * dp, p);

        // 今天那一列：淡淡的主色底
        for (int ci = 0; ci < days.size(); ci++) {
            if (!mon.plusDays(days.get(ci)).equals(today)) continue;
            p.setColor((accent & 0x00FFFFFF) | (dark ? 0x38000000 : 0x24000000));
            cv.drawRoundRect(new RectF(gx + ci * colW + 1, pad + headH, gx + (ci + 1) * colW - 1, H - pad), 9 * dp, 9 * dp, p);
        }
        // 星期
        p.setTextAlign(Paint.Align.CENTER);
        for (int ci = 0; ci < days.size(); ci++) {
            LocalDate dd = mon.plusDays(days.get(ci));
            boolean isT = dd.equals(today);
            p.setTypeface(isT ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); p.setTextSize(10 * dp);
            p.setColor(isT ? accent : text2);
            cv.drawText(I18n.wk((days.get(ci) + 1) % 7) + " " + dd.getDayOfMonth(), gx + ci * colW + colW / 2, pad + headH + 13 * dp, p);
        }
        // 时间轴和横线
        p.setTextAlign(Paint.Align.RIGHT); p.setTypeface(Typeface.DEFAULT); p.setTextSize(9 * dp); p.setColor(text2);
        Paint lp = new Paint(); lp.setColor(line); lp.setStrokeWidth(Math.max(1, .6f * dp));
        for (int h = minH; h <= maxH; h++) {
            float y = gy + (h - minH) * hourH;
            cv.drawLine(gx, y, W - pad, y, lp);
            if (h < maxH) cv.drawText(Data.hourLabel(h, Data.h12(c)), gx - 4 * dp, y + 9 * dp, p);
        }
        // 每天之间不画竖线（用户定的），只留每小时的横线【联动:小组件格线】
        p.setTextAlign(Paint.Align.LEFT);

        // 现在几点（和应用课表一样）：整周一条半透明的线压在课程上面，时间轴上一个时间标签
        LocalTime nowT = LocalTime.now(ZoneId.systemDefault());
        int nowMin = nowT.getHour() * 60 + nowT.getMinute(), nowCol = -1;
        for (int ci = 0; ci < days.size(); ci++) if (mon.plusDays(days.get(ci)).equals(today)) nowCol = ci;
        if (nowMin < minH * 60 || nowMin > maxH * 60) nowCol = -1;
        final int red = c.getColor(R.color.red);
        final float ny = gy + (nowMin / 60f - minH) * hourH;

        // 课程色块（同一时间有几节课就并排）
        for (int ci = 0; ci < days.size(); ci++) {
            List<Data.Course> l = new ArrayList<>(per.get(ci));
            l.sort((a, b) -> a.startMin - b.startMin);
            int[] lane = new int[l.size()], lanes = new int[l.size()];
            int gStart = 0, gEnd = -1; List<Integer> ends = new ArrayList<>();
            for (int i = 0; i <= l.size(); i++) {
                if (i == l.size() || (i > gStart && l.get(i).startMin >= gEnd)) {
                    for (int j = gStart; j < i; j++) lanes[j] = ends.size();
                    if (i == l.size()) break;
                    gStart = i; ends.clear(); gEnd = -1;
                }
                Data.Course co = l.get(i);
                int ln = -1;
                for (int e = 0; e < ends.size(); e++) if (ends.get(e) <= co.startMin) { ln = e; break; }
                if (ln < 0) { ln = ends.size(); ends.add(0); }
                ends.set(ln, co.endMin); lane[i] = ln; gEnd = Math.max(gEnd, co.endMin);
            }
            for (int i = 0; i < l.size(); i++) {
                Data.Course co = l.get(i);
                float lw = colW / lanes[i];
                float x0 = gx + ci * colW + lane[i] * lw + 1.5f * dp, x1 = x0 + lw - 3 * dp;
                float y0 = gy + (co.startMin / 60f - minH) * hourH + 1 * dp, y1 = gy + (co.endMin / 60f - minH) * hourH - 1 * dp;
                int[] tn = d.toneOf(co.code);
                int col = tn[dark ? CourseColors.BAR_D : CourseColors.BASE];
                if (ci == nowCol && nowMin >= co.startMin && nowMin < co.endMin) {
                    // 正在上的课：微微放大一点，带一层很淡的阴影
                    float gw2 = (x1 - x0) * .015f, gh2 = (y1 - y0) * .015f;
                    x0 -= gw2; x1 += gw2; y0 -= gh2; y1 += gh2;
                    Paint sh = new Paint(Paint.ANTI_ALIAS_FLAG);
                    sh.setColor(tn[dark ? CourseColors.FILL_D : CourseColors.FILL_L]);
                    sh.setShadowLayer(5 * dp, 0, 2.5f * dp, dark ? 0x73000000 : (tn[CourseColors.BASE] & 0x00FFFFFF) | 0x40000000);
                    cv.drawRoundRect(new RectF(x0, y0, x1, y1), 6 * dp, 6 * dp, sh);
                }
                p.setColor(tn[dark ? CourseColors.FILL_D : CourseColors.FILL_L]);           // 和应用课表一样：淡底 / 深底
                cv.drawRoundRect(new RectF(x0, y0, x1, y1), 6 * dp, 6 * dp, p);
                p.setColor(col);
                cv.drawRoundRect(new RectF(x0, y0, x0 + 3 * dp, y1), 1.5f * dp, 1.5f * dp, p);
                float tx = x0 + 6 * dp, maxW = x1 - tx - 2 * dp, y = y0 + 2 * dp;
                boolean h12 = Data.h12(c);
                String[] lines = { co.code, I18n.t(co.type), h12 ? Data.fmt(co.start, true, true) + "–" + Data.fmt(co.end, true, true) : co.start + "–" + co.end, co.room };
                float[] sizes = { 11f, 9.5f, 9f, 9f };
                for (int li = 0; li < lines.length; li++) {
                    String t = lines[li];
                    if (t == null || t.isEmpty()) continue;
                    float sz = sizes[li] * fk * dp;
                    if (y + sz * 1.15f > y1) break;
                    p.setTextSize(sz);
                    p.setTypeface(li == 0 ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
                    p.setColor(li == 0 ? tn[dark ? CourseColors.INK_D : CourseColors.INK_L] : (li == 2 ? text2 : text));
                    if (p.measureText(t) > maxW) {
                        int n = p.breakText(t, true, Math.max(0, maxW - p.measureText("…")), null);
                        t = t.substring(0, Math.max(0, n)) + "…";
                    }
                    y += sz;
                    cv.drawText(t, tx, y, p);
                    y += sz * .22f;
                }
            }
        }
        if (nowCol >= 0) {
            // 现在时间：整周一条半透明的线压在课程上面；左边一个实色的圆角时间标签，右边缘接上这条线
            Paint np = new Paint(Paint.ANTI_ALIAS_FLAG);
            np.setColor((red & 0x00FFFFFF) | 0x80000000);
            cv.drawRect(gx, ny - 0.75f * dp, W - pad, ny + 0.75f * dp, np);
            String lbl = Data.fmt(String.format(java.util.Locale.ROOT, "%02d:%02d", nowMin / 60, nowMin % 60), Data.h12(c), true);
            np.setColor(red); np.setTypeface(Typeface.DEFAULT_BOLD); np.setTextSize(8 * dp); np.setTextAlign(Paint.Align.CENTER);
            float tagW = Math.max(axis - 4 * dp, np.measureText(lbl) + 5 * dp); // 不能叫 tw：上面标题已经用了这个名字
            cv.drawRoundRect(new RectF(gx - tagW, ny - 6 * dp, gx, ny + 6 * dp), 3.5f * dp, 3.5f * dp, np);
            np.setColor(0xFFFFFFFF);
            cv.drawText(lbl, gx - tagW / 2, ny + 3 * dp, np);
        }
        if (d.courses.isEmpty()) {
            p.setTextAlign(Paint.Align.CENTER); p.setTextSize(13 * dp); p.setColor(text2);
            cv.drawText(I18n.t("还没有导入课表"), W / 2f, H / 2f, p);
        }
        rv.setImageViewBitmap(R.id.wi_img, bm);
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#sched", 306));
        return rv;
    }
    private static int blend(int a, int b, float t) {
        int ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255, br = (b >> 16) & 255, bgc = (b >> 8) & 255, bb = b & 255;
        return 0xFF000000 | (Math.round(br + (ar - br) * t) << 16) | (Math.round(bgc + (ag - bgc) * t) << 8) | Math.round(bb + (ab - bb) * t);
    }

    static int courseColor(Data d, String code) { return d.toneOf(code)[CourseColors.BASE]; }

    static RemoteViews schedDay(Context c) {
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_list);
        Data d = Store.data(c);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        LocalTime now = LocalTime.now(ZoneId.systemDefault());
        int nm = now.getHour() * 60 + now.getMinute();
        int dow = today.getDayOfWeek().getValue();
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#sched", 302));
        rv.setOnClickPendingIntent(R.id.l_empty, Engine.openApp(c, "#sched", 303));
        rv.setPendingIntentTemplate(R.id.l_list, template(c, 301));

        String label = null;
        int pickDay = 0;
        boolean isToday = false;
        List<Data.Course> list = new ArrayList<>();
        // 今天还有没上完的课就显示今天，否则找下一个有课的日子
        for (int k = 0; k < 15 && label == null; k++) {
            LocalDate date = today.plusDays(k);
            int day = date.getDayOfWeek().getValue();
            List<Data.Course> l = new ArrayList<>();
            for (Data.Course co : d.courses) if (co.on(date)) l.add(co); // 按日期范围和隔周判断
            if (k == 0) {
                boolean left = false;
                for (Data.Course co : l) if (co.endMin > nm) left = true;
                if (left) { label = I18n.t("今天"); pickDay = day; isToday = true; for (Data.Course co : l) if (co.endMin > nm) list.add(co); }
                continue;
            }
            if (!l.isEmpty()) { label = k == 1 ? I18n.t("明天") : k < 7 ? I18n.wk(day % 7) : I18n.md(date.getMonthValue(), date.getDayOfMonth()); pickDay = day; list = l; }
        }
        if (d.courses.isEmpty() || label == null) {
            rv.setTextViewText(R.id.l_title, I18n.t("课表"));
            rv.setTextViewText(R.id.l_sub, "");
            rv.setViewVisibility(R.id.l_list, android.view.View.GONE);
            rv.setViewVisibility(R.id.l_empty, android.view.View.VISIBLE);
            rv.setTextViewText(R.id.l_empty, d.courses.isEmpty() ? I18n.t("还没有导入课表") : I18n.t("这周没有课"));
            rv.setRemoteAdapter(R.id.l_list, new RemoteViews.RemoteCollectionItems.Builder().build());
            return rv;
        }
        rv.setTextViewText(R.id.l_title, label);
        rv.setTextViewText(R.id.l_sub, I18n.wk(pickDay % 7));
        rv.setViewVisibility(R.id.l_empty, android.view.View.GONE);
        rv.setViewVisibility(R.id.l_list, android.view.View.VISIBLE);

        RemoteViews.RemoteCollectionItems.Builder b = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(false).setViewTypeCount(1);
        boolean nextMarked = false;
        long key = 0;
        for (Data.Course co : list) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.item_course);
            int[] ct = d.toneOf(co.code);
            r.setColorInt(R.id.cs_bar, "setBackgroundColor", ct[CourseColors.BASE], ct[CourseColors.BAR_D]);
            r.setTextViewText(R.id.cs_title, co.type.isEmpty() ? co.code : co.code + "  " + I18n.t(co.type));
            r.setTextViewText(R.id.cs_sub, Data.range(co.start, co.end, Data.h12(c)) + (co.room.isEmpty() ? "" : " · " + co.room));
            String state = "";
            r.setInt(R.id.cs_root, "setBackgroundResource", 0);   // 列表的行会被重用：先清掉上一条的「上课中」底色
            if (isToday && nm >= co.startMin) {
                state = I18n.t("上课中");
                r.setInt(R.id.cs_root, "setBackgroundResource", R.drawable.live_bg);
            } else if (!nextMarked) {
                state = isToday ? I18n.t("下一节") : I18n.t("第一节");
                nextMarked = true;
            }
            r.setTextViewText(R.id.cs_state, state);
            r.setOnClickFillInIntent(R.id.cs_root, new Intent().putExtra(MainActivity.EXTRA_HASH, "#sched"));
            b.addItem(key++, r);
        }
        rv.setRemoteAdapter(R.id.l_list, b.build());
        return rv;
    }

    // ---------- 纪念日：置顶（或最近的）一个大字显示，下面列出接下来的几个（和网页 js/days.js 一致） ----------
    private static final int[] FUT = {0xFF4776B4, 0xFF8EB0E6}, PAST = {0xFFB6733B, 0xFFE2A673};
    private static int hex(String h) { return 0xFF000000 | Integer.parseInt(h.substring(1), 16); }
    /** 高亮色：深色模式下用 OKLCH 生成的深色调太复杂，这里把亮度压到 70% 左右，接近网页效果 */
    private static int hlColor(String h, boolean dark) {
        int c = hex(h);
        if (!dark) return c;
        float[] hsv = new float[3]; android.graphics.Color.colorToHSV(c, hsv); hsv[2] = Math.min(1f, hsv[2] * 1.18f); hsv[1] *= .8f;
        return android.graphics.Color.HSVToColor(hsv);
    }
    private static String[] amount(Data.Day x, long diff, LocalDate today) {
        if (diff == 0) return new String[]{I18n.t("今天"), ""};
        boolean past = diff < 0;
        long n = Math.abs(diff) + (past && x.from1 ? 1 : 0);
        LocalDate a = past ? x.occ(today) : today, b = past ? today : x.occ(today);
        java.time.Period p = java.time.Period.between(a, b);
        if ("w".equals(x.unit) && n >= 7) return new String[]{String.valueOf(n / 7), I18n.t("周")};
        if ("m".equals(x.unit) && p.toTotalMonths() >= 1) return new String[]{String.valueOf(p.toTotalMonths()), I18n.t("个月")};
        if ("y".equals(x.unit) && p.getYears() >= 1) return new String[]{String.valueOf(p.getYears()), I18n.t("年")};
        return new String[]{String.valueOf(n), past && x.from1 ? (I18n.lang.equals("ja") ? "日目" : I18n.zh() ? I18n.t("天") : "") : I18n.t("天")};
    }
    private static String stateWord(Data.Day x, long diff) {
        return diff == 0 ? I18n.t("就是今天") : diff > 0 ? I18n.t("还有") : x.from1 ? I18n.t("第") : I18n.t("已经");
    }
    private static String dateLine(Data.Day x, LocalDate d, boolean h12) {
        String s = (I18n.cjk() ? d.getYear() + "年" : "") + I18n.md(d.getMonthValue(), d.getDayOfMonth()) + (I18n.cjk() ? "" : ", " + d.getYear());
        if (!x.time.isEmpty()) s += " " + Data.fmt(x.time, h12, false);
        if (!x.rep.isEmpty()) s += " · " + I18n.t("week".equals(x.rep) ? "每周" : "month".equals(x.rep) ? "每月" : "每年");
        return s;
    }
    static RemoteViews days(Context c, Bundle opts) {
        int h = opts == null ? 0 : opts.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        boolean list = h == 0 || h >= 175;
        boolean dark = (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int di = dark ? 1 : 0;
        RemoteViews rv = new RemoteViews(c.getPackageName(), R.layout.widget_days);
        Data d = Store.data(c);
        LocalDate today = LocalDate.now(ZoneId.systemDefault());
        rv.setOnClickPendingIntent(android.R.id.background, Engine.openApp(c, "#days", 401));
        if (d.days.isEmpty()) {
            rv.setViewVisibility(R.id.dw_hero, android.view.View.GONE);
            rv.setViewVisibility(R.id.dw_list, android.view.View.GONE);
            rv.setViewVisibility(R.id.dw_empty, android.view.View.VISIBLE);
            rv.setTextViewText(R.id.dw_empty, I18n.t("还没有日子\n打开节律添加纪念日"));
            return rv;
        }
        List<Data.Day> all = new ArrayList<>(d.days);
        Data.Day hero = null;
        for (Data.Day x : all) if (x.pin && (hero == null || x.updatedAt > hero.updatedAt)) hero = x;
        List<Data.Day> fut = new ArrayList<>(), past = new ArrayList<>();
        for (Data.Day x : all) (x.diff(today) >= 0 ? fut : past).add(x);
        fut.sort((a, b) -> Long.compare(a.diff(today), b.diff(today)));
        past.sort((a, b) -> Long.compare(b.diff(today), a.diff(today)));
        if (hero == null) hero = !fut.isEmpty() ? fut.get(0) : past.get(0);
        long hd = hero.diff(today);
        int tone = !hero.hl.isEmpty() ? hlColor(hero.hl, dark) : hd < 0 ? PAST[di] : FUT[di];
        String[] a = amount(hero, hd, today);
        rv.setViewVisibility(R.id.dw_empty, android.view.View.GONE);
        rv.setViewVisibility(R.id.dw_hero, android.view.View.VISIBLE);
        rv.setTextViewText(R.id.dw_title, hero.named());
        rv.setTextViewText(R.id.dw_state, hd == 0 ? I18n.t("就是今天") : stateWord(hero, hd));
        rv.setTextColor(R.id.dw_state, tone);
        rv.setTextViewText(R.id.dw_num, a[0]);
        rv.setTextColor(R.id.dw_num, hd == 0 ? tone : c.getColor(R.color.w_text));
        rv.setTextViewTextSize(R.id.dw_num, android.util.TypedValue.COMPLEX_UNIT_DIP, hd == 0 ? 30 : list ? 40 : 46);
        rv.setTextViewText(R.id.dw_unit, a[1]);
        rv.setTextViewText(R.id.dw_date, dateLine(hero, hero.occ(today), Data.h12(c)));
        rv.setOnClickPendingIntent(R.id.dw_hero, Engine.openApp(c, "#days-" + hero.id, 402));
        List<Data.Day> rest = new ArrayList<>(fut); rest.addAll(past); rest.remove(hero);
        rv.setViewVisibility(R.id.dw_list, list && !rest.isEmpty() ? android.view.View.VISIBLE : android.view.View.GONE);
        if (list && !rest.isEmpty()) {
            RemoteViews.RemoteCollectionItems.Builder b = new RemoteViews.RemoteCollectionItems.Builder().setHasStableIds(false).setViewTypeCount(1);
            long key = 0;
            for (Data.Day x : rest) {
                if (key >= 12) break;
                long xd = x.diff(today);
                int t = !x.hl.isEmpty() ? hlColor(x.hl, dark) : xd < 0 ? PAST[di] : FUT[di];
                String[] xa = amount(x, xd, today);
                RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.item_day);
                r.setTextViewText(R.id.di_title, x.named());
                r.setTextViewText(R.id.di_sub, stateWord(x, xd) + " · " + dateLine(x, x.occ(today), Data.h12(c)));
                r.setTextViewText(R.id.di_num, xa[0]);
                r.setTextColor(R.id.di_num, t);
                r.setTextViewText(R.id.di_unit, xa[1]);
                r.setInt(R.id.di_bar, "setBackgroundColor", t);
                r.setOnClickFillInIntent(R.id.di_root, new Intent().putExtra(MainActivity.EXTRA_HASH, "#days-" + x.id));
                b.addItem(key++, r);
            }
            rv.setRemoteAdapter(R.id.dw_list, b.build());
            rv.setPendingIntentTemplate(R.id.dw_list, template(c, 403));
        }
        return rv;
    }
}
