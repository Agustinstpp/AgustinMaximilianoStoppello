// Admin OS — iPhone Live Widget for Scriptable
// Configurá tu URL y token desde /widget.html en tu Admin OS (o reemplazá abajo).
// Parámetros opcionales del widget en iOS (Parameter):
//   overview (default) | tasks | finance | calendar | inbox

const API_URL = "__WIDGET_API_URL__";
const ADMIN_URL = "__ADMIN_URL__";

// ─── Admin OS Palette ────────────────────────────────────────────────────────
const C = {
  bg: new Color("#0c0c0e"),
  surface: new Color("#16161a"),
  surface2: new Color("#1d1d22"),
  border: new Color("#27272e"),
  accent: new Color("#c8f31d"),
  text: new Color("#f3f3f5"),
  text2: new Color("#a1a1aa"),
  text3: new Color("#6c6c75"),
  blue: new Color("#60a5fa"),
  purple: new Color("#a78bfa"),
  danger: new Color("#ff5c5c"),
  ok: new Color("#4ade80"),
};

const MODE = String(args.widgetParameter || "overview").trim().toLowerCase();
const FAMILY = config.widgetFamily || "medium";

// ─── Cache helpers (fallback offline) ────────────────────────────────────────
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), "admin-os-widget-cache.json");

function readCache() {
  try {
    if (fm.fileExists(cachePath)) {
      return JSON.parse(fm.readString(cachePath));
    }
  } catch {}
  return null;
}

function writeCache(data) {
  try {
    fm.writeString(cachePath, JSON.stringify(data));
  } catch {}
}

async function fetchSummary() {
  if (!API_URL || API_URL.includes("__WIDGET_API_URL__")) {
    return { error: "Configurá API_URL desde /widget.html" };
  }
  try {
    const req = new Request(API_URL);
    req.timeoutInterval = 12;
    const data = await req.loadJSON();
    if (data && data.ok) {
      writeCache(data);
      return { data, offline: false };
    }
    const cached = readCache();
    if (cached) return { data: cached, offline: true };
    return { error: data?.error || "Error al consultar Admin OS" };
  } catch (err) {
    const cached = readCache();
    if (cached) return { data: cached, offline: true };
    return { error: "Sin conexión" };
  }
}

// ─── Formatting helpers ──────────────────────────────────────────────────────
function fmtMoney(val, currency = "ARS") {
  const n = Number(val || 0);
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const prefix = currency === "USD" ? "US$" : "$";
  if (abs >= 1_000_000) return `${sign}${prefix}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${prefix}${Math.round(abs / 1_000)}k`;
  return `${sign}${prefix}${Math.round(abs)}`;
}

function fmtEventTime(ev) {
  if (!ev) return "";
  if (ev.allDay) return "Todo el día";
  const s = String(ev.startAt || "");
  if (s.includes("T")) {
    return s.split("T")[1].slice(0, 5);
  }
  return s.slice(5, 10);
}

function truncate(str, max) {
  const s = String(str || "").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function addHeader(w, title, updatedTime, offline) {
  const row = w.addStack();
  row.centerAlignContent();
  const dot = row.addText("●");
  dot.font = Font.boldSystemFont(9);
  dot.textColor = offline ? C.danger : C.accent;
  row.addSpacer(5);
  const t = row.addText(title.toUpperCase());
  t.font = Font.boldSystemFont(10);
  t.textColor = C.text2;
  t.lineLimit = 1;
  row.addSpacer();
  const time = row.addText(offline ? `${updatedTime || "--:--"} · cache` : updatedTime || "");
  time.font = Font.mediumSystemFont(9);
  time.textColor = C.text3;
  return row;
}

function addKpiTile(parent, label, value, color) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = C.surface;
  box.cornerRadius = 10;
  box.setPadding(8, 10, 8, 10);
  box.borderColor = C.border;
  box.borderWidth = 0.5;

  const val = box.addText(String(value));
  val.font = Font.boldRoundedSystemFont(20);
  val.textColor = color || C.text;
  val.lineLimit = 1;
  val.minimumScaleFactor = 0.7;

  const lbl = box.addText(label);
  lbl.font = Font.mediumSystemFont(10);
  lbl.textColor = C.text2;
  lbl.lineLimit = 1;
  return box;
}

// ─── Renderers ───────────────────────────────────────────────────────────────
function buildErrorWidget(message) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(14, 14, 14, 14);
  const title = w.addText("ADMIN OS");
  title.font = Font.boldSystemFont(10);
  title.textColor = C.accent;
  w.addSpacer(6);
  const msg = w.addText(message);
  msg.font = Font.mediumSystemFont(12);
  msg.textColor = C.text;
  w.url = ADMIN_URL && !ADMIN_URL.includes("__ADMIN_URL__") ? ADMIN_URL : undefined;
  return w;
}

function buildLockInline(d) {
  const w = new ListWidget();
  let text = `OS · ${d.tasks.openCount}T · ${d.mail.unreadCount}M`;
  if (MODE === "finance") {
    text = `ARS ${fmtMoney(d.finance.ARS.net, "ARS")}`;
  } else if (MODE === "calendar" && d.calendar.next) {
    text = `${fmtEventTime(d.calendar.next)} ${truncate(d.calendar.next.title, 14)}`;
  }
  const t = w.addText(text);
  t.font = Font.mediumSystemFont(12);
  return w;
}

function buildLockCircular(d) {
  const w = new ListWidget();
  const num = MODE === "mail" || MODE === "inbox" ? d.mail.unreadCount : MODE === "calendar" ? d.calendar.todayCount : d.tasks.openCount;
  const lbl = MODE === "mail" || MODE === "inbox" ? "MAIL" : MODE === "calendar" ? "HOY" : "TAREAS";
  const v = w.addText(String(num));
  v.font = Font.boldRoundedSystemFont(18);
  v.centerAlignText();
  const l = w.addText(lbl);
  l.font = Font.boldSystemFont(7);
  l.centerAlignText();
  return w;
}

function buildLockRect(d) {
  const w = new ListWidget();
  const h = w.addText("ADMIN OS");
  h.font = Font.boldSystemFont(9);
  h.textOpacity = 0.7;

  if (MODE === "finance") {
    const a = w.addText(`ARS ${fmtMoney(d.finance.ARS.net, "ARS")}`);
    a.font = Font.boldSystemFont(15);
    const b = w.addText(`USD ${fmtMoney(d.finance.USD.net, "USD")} · ${d.finance.pendingRemindersCount} venc.`);
    b.font = Font.systemFont(11);
    b.textOpacity = 0.85;
  } else if (MODE === "calendar") {
    const nxt = d.calendar.next;
    const a = w.addText(nxt ? `${fmtEventTime(nxt)} · ${truncate(nxt.title, 18)}` : "Agenda libre");
    a.font = Font.boldSystemFont(13);
    a.lineLimit = 1;
    const b = w.addText(`${d.calendar.todayCount} eventos hoy`);
    b.font = Font.systemFont(11);
    b.textOpacity = 0.8;
  } else {
    const a = w.addText(`${d.tasks.openCount} tareas · ${d.mail.unreadCount} mail`);
    a.font = Font.boldSystemFont(13);
    const b = w.addText(`${d.calendar.todayCount} hoy · ${d.notifications.unreadCount} alertas`);
    b.font = Font.systemFont(11);
    b.textOpacity = 0.8;
  }
  return w;
}

function buildSmall(d, offline) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(12, 13, 12, 13);

  if (MODE === "finance") {
    addHeader(w, "Finanzas", d.updatedTime, offline);
    w.addSpacer(8);
    const lbl = w.addText("Neto mes (ARS)");
    lbl.font = Font.mediumSystemFont(10);
    lbl.textColor = C.text2;
    const net = w.addText(fmtMoney(d.finance.ARS.net, "ARS"));
    net.font = Font.boldRoundedSystemFont(22);
    net.textColor = d.finance.ARS.net >= 0 ? C.accent : C.danger;
    net.minimumScaleFactor = 0.65;
    net.lineLimit = 1;
    w.addSpacer(6);
    const sub = w.addText(`USD: ${fmtMoney(d.finance.USD.net, "USD")}`);
    sub.font = Font.mediumSystemFont(11);
    sub.textColor = C.text;
    w.addSpacer(4);
    const rem = w.addText(
      d.finance.pendingRemindersCount > 0
        ? `${d.finance.pendingRemindersCount} venc. pendiente(s)`
        : "Sin vencimientos"
    );
    rem.font = Font.systemFont(10);
    rem.textColor = d.finance.pendingRemindersCount > 0 ? C.purple : C.text3;
    return w;
  }

  if (MODE === "tasks") {
    addHeader(w, "Tareas", d.updatedTime, offline);
    w.addSpacer(8);
    const cnt = w.addText(String(d.tasks.openCount));
    cnt.font = Font.boldRoundedSystemFont(28);
    cnt.textColor = C.accent;
    const sub = w.addText(`${d.tasks.highPriorityCount} urgentes · ${d.tasks.dueTodayCount} hoy`);
    sub.font = Font.systemFont(10);
    sub.textColor = C.text2;
    w.addSpacer(6);
    const first = d.tasks.items[0];
    if (first) {
      const t = w.addText(`• ${truncate(first.title, 30)}`);
      t.font = Font.mediumSystemFont(11);
      t.textColor = C.text;
      t.lineLimit = 2;
    } else {
      const t = w.addText("Todo al día ✓");
      t.font = Font.mediumSystemFont(11);
      t.textColor = C.ok;
    }
    return w;
  }

  if (MODE === "calendar") {
    addHeader(w, "Agenda", d.updatedTime, offline);
    w.addSpacer(8);
    const cnt = w.addText(`${d.calendar.todayCount} hoy`);
    cnt.font = Font.boldRoundedSystemFont(20);
    cnt.textColor = C.blue;
    w.addSpacer(6);
    const nxt = d.calendar.next;
    if (nxt) {
      const tm = w.addText(fmtEventTime(nxt));
      tm.font = Font.boldSystemFont(11);
      tm.textColor = C.accent;
      const tt = w.addText(truncate(nxt.title, 32));
      tt.font = Font.mediumSystemFont(12);
      tt.textColor = C.text;
      tt.lineLimit = 2;
    } else {
      const tt = w.addText("Sin eventos próximos");
      tt.font = Font.mediumSystemFont(11);
      tt.textColor = C.text2;
    }
    return w;
  }

  // Default: overview
  addHeader(w, "Admin OS", d.updatedTime, offline);
  w.addSpacer(10);
  const r1 = w.addStack();
  addKpiTile(r1, "Tareas", d.tasks.openCount, C.accent);
  r1.addSpacer(6);
  addKpiTile(r1, "Mail", d.mail.unreadCount, C.blue);
  w.addSpacer(6);
  const r2 = w.addStack();
  addKpiTile(r2, "Hoy", d.calendar.todayCount, C.purple);
  r2.addSpacer(6);
  addKpiTile(r2, "Alertas", d.notifications.unreadCount, d.notifications.unreadCount > 0 ? C.danger : C.text);
  return w;
}

function buildMedium(d, offline) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(13, 14, 13, 14);

  addHeader(w, "Admin OS · En vivo", d.updatedTime, offline);
  w.addSpacer(9);

  const row = w.addStack();
  addKpiTile(row, "Tareas", d.tasks.openCount, C.accent);
  row.addSpacer(7);
  addKpiTile(row, "Mail", d.mail.unreadCount, C.blue);
  row.addSpacer(7);
  addKpiTile(row, "Agenda", d.calendar.todayCount, C.purple);
  row.addSpacer(7);
  addKpiTile(row, "Alertas", d.notifications.unreadCount, d.notifications.unreadCount > 0 ? C.danger : C.text);

  w.addSpacer(9);

  const bottom = w.addStack();
  bottom.layoutVertically();
  bottom.backgroundColor = C.surface;
  bottom.cornerRadius = 10;
  bottom.setPadding(8, 10, 8, 10);
  bottom.borderColor = C.border;
  bottom.borderWidth = 0.5;

  const line1 = bottom.addStack();
  line1.centerAlignContent();
  if (MODE === "finance") {
    const a = line1.addText(`ARS ${fmtMoney(d.finance.ARS.net, "ARS")}`);
    a.font = Font.boldSystemFont(12);
    a.textColor = d.finance.ARS.net >= 0 ? C.accent : C.danger;
    line1.addSpacer();
    const b = line1.addText(`USD ${fmtMoney(d.finance.USD.net, "USD")}`);
    b.font = Font.boldSystemFont(12);
    b.textColor = C.text;
    bottom.addSpacer(2);
    const r = d.finance.nextReminder;
    const sub = bottom.addText(
      r ? `Próx. venc: ${truncate(r.title, 26)} · ${fmtMoney(r.amount, r.currency)}` : "Sin vencimientos pendientes"
    );
    sub.font = Font.systemFont(10);
    sub.textColor = C.text2;
    sub.lineLimit = 1;
  } else {
    const nxt = d.calendar.next;
    const left = line1.addText(
      nxt ? `📅 ${fmtEventTime(nxt)} · ${truncate(nxt.title, 28)}` : "📅 Sin eventos próximos"
    );
    left.font = Font.mediumSystemFont(11);
    left.textColor = C.text;
    left.lineLimit = 1;
    line1.addSpacer();
    const views = line1.addText(`👁 ${d.analytics.todayViews}`);
    views.font = Font.mediumSystemFont(10);
    views.textColor = C.text2;

    bottom.addSpacer(3);
    const t = d.tasks.items[0];
    const line2 = bottom.addText(
      t ? `✓ ${truncate(t.title, 40)}` : "✓ Todas las tareas completadas"
    );
    line2.font = Font.systemFont(10);
    line2.textColor = C.text2;
    line2.lineLimit = 1;
  }
  return w;
}

function buildLarge(d, offline) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(15, 16, 15, 16);

  addHeader(w, `Admin OS · ${d.dateLabel || d.todayIso}`, d.updatedTime, offline);
  w.addSpacer(10);

  // KPI strip
  const kpi = w.addStack();
  addKpiTile(kpi, "Tareas", d.tasks.openCount, C.accent);
  kpi.addSpacer(6);
  addKpiTile(kpi, "Mail", d.mail.unreadCount, C.blue);
  kpi.addSpacer(6);
  addKpiTile(kpi, "Hoy", d.calendar.todayCount, C.purple);
  kpi.addSpacer(6);
  addKpiTile(kpi, "Visitas", d.analytics.todayViews, C.text);

  w.addSpacer(10);

  // Finance box
  const fin = w.addStack();
  fin.layoutVertically();
  fin.backgroundColor = C.surface;
  fin.cornerRadius = 11;
  fin.setPadding(10, 12, 10, 12);
  fin.borderColor = C.border;
  fin.borderWidth = 0.5;
  const finHdr = fin.addText("FINANZAS DEL MES");
  finHdr.font = Font.boldSystemFont(9);
  finHdr.textColor = C.text3;
  fin.addSpacer(4);
  const finRow = fin.addStack();
  const arsTxt = finRow.addText(`ARS ${fmtMoney(d.finance.ARS.net, "ARS")}`);
  arsTxt.font = Font.boldRoundedSystemFont(16);
  arsTxt.textColor = d.finance.ARS.net >= 0 ? C.accent : C.danger;
  finRow.addSpacer();
  const usdTxt = finRow.addText(`USD ${fmtMoney(d.finance.USD.net, "USD")}`);
  usdTxt.font = Font.boldRoundedSystemFont(15);
  usdTxt.textColor = C.text;
  if (d.finance.nextReminder) {
    fin.addSpacer(3);
    const nr = fin.addText(
      `Próx: ${truncate(d.finance.nextReminder.title, 26)} (${fmtMoney(d.finance.nextReminder.amount, d.finance.nextReminder.currency)})`
    );
    nr.font = Font.systemFont(10);
    nr.textColor = C.text2;
    nr.lineLimit = 1;
  }

  w.addSpacer(10);

  // Tasks box
  const tasks = w.addStack();
  tasks.layoutVertically();
  tasks.backgroundColor = C.surface;
  tasks.cornerRadius = 11;
  tasks.setPadding(10, 12, 10, 12);
  tasks.borderColor = C.border;
  tasks.borderWidth = 0.5;
  const tHdr = tasks.addText("TAREAS PENDIENTES");
  tHdr.font = Font.boldSystemFont(9);
  tHdr.textColor = C.text3;
  tasks.addSpacer(4);
  const list = d.tasks.items.slice(0, 3);
  if (list.length === 0) {
    const empty = tasks.addText("Todo al día ✓");
    empty.font = Font.mediumSystemFont(12);
    empty.textColor = C.ok;
  } else {
    for (const item of list) {
      const row = tasks.addStack();
      row.centerAlignContent();
      const dot = row.addText("•");
      dot.textColor = item.priority === "urgent" || item.priority === "high" ? C.danger : C.accent;
      dot.font = Font.boldSystemFont(12);
      row.addSpacer(6);
      const tx = row.addText(truncate(item.title, 34));
      tx.font = Font.mediumSystemFont(11);
      tx.textColor = C.text;
      tx.lineLimit = 1;
      tasks.addSpacer(3);
    }
  }

  w.addSpacer(10);

  // Calendar box
  const cal = w.addStack();
  cal.layoutVertically();
  cal.backgroundColor = C.surface;
  cal.cornerRadius = 11;
  cal.setPadding(10, 12, 10, 12);
  cal.borderColor = C.border;
  cal.borderWidth = 0.5;
  const cHdr = cal.addText("PRÓXIMOS EVENTOS");
  cHdr.font = Font.boldSystemFont(9);
  cHdr.textColor = C.text3;
  cal.addSpacer(4);
  const evs = d.calendar.upcoming.slice(0, 2);
  if (evs.length === 0) {
    const empty = cal.addText("Agenda despejada");
    empty.font = Font.mediumSystemFont(12);
    empty.textColor = C.text2;
  } else {
    for (const ev of evs) {
      const line = cal.addText(`${fmtEventTime(ev)} · ${truncate(ev.title, 30)}`);
      line.font = Font.mediumSystemFont(11);
      line.textColor = C.text;
      line.lineLimit = 1;
      cal.addSpacer(2);
    }
  }

  return w;
}

// ─── Main ────────────────────────────────────────────────────────────────────
const result = await fetchSummary();
let widget;

if (result.error && !result.data) {
  widget = buildErrorWidget(result.error);
} else {
  const { data, offline } = result;
  if (FAMILY === "accessoryInline") {
    widget = buildLockInline(data);
  } else if (FAMILY === "accessoryCircular") {
    widget = buildLockCircular(data);
  } else if (FAMILY === "accessoryRectangular") {
    widget = buildLockRect(data);
  } else if (FAMILY === "small") {
    widget = buildSmall(data, offline);
  } else if (FAMILY === "large") {
    widget = buildLarge(data, offline);
  } else {
    widget = buildMedium(data, offline);
  }
}

if (ADMIN_URL && !ADMIN_URL.includes("__ADMIN_URL__")) {
  widget.url = ADMIN_URL;
}
widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
