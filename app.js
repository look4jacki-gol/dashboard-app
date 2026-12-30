// Read-only dashboard. No personal data lives in this file: everything is fetched.
(function () {
  "use strict";

  // All data addresses live here. The phone version reads Google Drive instead (window.DashDrive).
  const drive = window.DashDrive || null;
  const CONFIG = {
    sources: {
      jacki: { url: "/data/jacki-data.json", name: "הקובץ מ-Muse" },
      finance: { url: "/data/finance.json", name: "קובץ התזרים" },
      claude: { url: "/data/claude-data.json", name: "הקובץ מ-Claude" },
    },
    engineUrl: "engine.js",
    timeZone: "Asia/Jerusalem",
    scheduleHours: [8, 11, 15, 18],
    graceMinutes: 30,
  };

  const VIEWS = { attention: "דורש טיפול", expenses: "כספים", savings: "כספים", reminders: "תזכורות", mail: "מיילים", trackings: "מעקבים", library: "הספרייה שלי" };
  const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
  const SOURCE_LABELS = { wallet: "Google Wallet", sms: "SMS מחברת האשראי", receipt: "קבלה", manual: "הזנה ידנית" };

  const state = { src: {}, engineReady: false, month: null, open: new Set(), loaded: false, signature: "", sub: { library: "skills", reminders: null }, view: null };

  const $main = document.getElementById("main");
  const $title = document.getElementById("screen-title");
  const $toast = document.getElementById("toast");
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- DOM helpers: all data goes in as text ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    add(el, kids);
    return el;
  }
  function add(el, kids) {
    for (const k of kids) {
      if (Array.isArray(k)) add(el, k);
      else if (k !== null && k !== undefined && k !== false && k !== "") el.append(k instanceof Node ? k : String(k));
    }
  }
  const arr = v => (Array.isArray(v) ? v : []);
  const bdi = v => h("bdi", null, v);

  /* ---------- formatting ---------- */
  const ils = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const toNumber = (str, agorot) => (typeof agorot === "number" ? agorot / 100 : str === null || str === undefined || str === "" ? NaN : Number(str));
  const money = n => h("bdi", { class: "num" }, Number.isFinite(n) ? ils.format(n) : "לא ידוע");

  function heroAmount(n) {
    const el = h("bdi", { class: "hero num" }, Number.isFinite(n) ? ils.format(n) : "לא ידוע");
    if (!Number.isFinite(n) || reduceMotion() || document.hidden) return el;
    let start = null;
    const step = t => {
      if (start === null) start = t;
      const p = Math.min(1, (t - start) / 450);
      el.textContent = ils.format(p === 1 ? n : n * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return el;
  }

  // Wall-clock time in Israel, expressed as a UTC number so it can be compared safely.
  const wallFormat = new Intl.DateTimeFormat("en-GB", { timeZone: CONFIG.timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  function wall(date) {
    const p = {};
    wallFormat.formatToParts(date).forEach(x => { p[x.type] = Number(x.value); });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  const todayStr = () => new Date(wall(new Date())).toISOString().slice(0, 10);
  const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s);
  const dayNumber = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
  const daysFromToday = s => dayNumber(s) - dayNumber(todayStr());
  const shortDate = s => (isDate(s) ? `${+s.slice(8, 10)}.${+s.slice(5, 7)}.${s.slice(0, 4)}` : "");
  const monthName = ym => (/^\d{4}-\d{2}/.test(ym || "") ? `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}` : "חודש לא ידוע");
  const stampFormat = new Intl.DateTimeFormat("he-IL", { timeZone: CONFIG.timeZone, day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const stamp = iso => { const d = new Date(iso); return isNaN(d) ? "לא ידוע" : stampFormat.format(d); };

  function relative(date) {
    const n = daysFromToday(date);
    if (n === 0) return "היום";
    if (n === 1) return "מחר";
    if (n === -1) return "אתמול";
    return n > 0 ? `בעוד ${n} ימים` : `לפני ${-n} ימים`;
  }

  /* ---------- loading ---------- */
  async function loadSource(key) {
    const cfg = CONFIG.sources[key];
    const session = DashLock.session();
    try {
      let text;
      if (drive) text = await drive.read(key);
      else {
        const res = await fetch(cfg.url, { cache: "no-store" });
        if (!res.ok) throw new Error("HTTP " + res.status);
        text = await res.text();
      }
      const data = JSON.parse(text);
      if (!data || typeof data !== "object") throw new Error("bad data");
      if (session === DashLock.session()) await DashLock.saveCopy(key, text);
      return { data, text, failed: false };
    } catch (err) {
      try {
        const c = await DashLock.readCopy(key);
        return { data: JSON.parse(c.text), text: c.text, failed: true, savedAt: c.savedAt };
      } catch (e) {
        return { data: null, text: "", failed: true };
      }
    }
  }

  // One script tag even when two loads run at once; a failed load is retried next time.
  let enginePromise = null;
  function loadEngine() {
    if (state.engineReady) return Promise.resolve();
    if (!enginePromise) enginePromise = new Promise(resolve => {
      const s = document.createElement("script");
      s.src = CONFIG.engineUrl;
      s.onload = () => { state.engineReady = typeof window.getYearMonthData === "function"; resolve(); };
      s.onerror = () => { s.remove(); enginePromise = null; resolve(); };
      document.head.append(s);
    });
    return enginePromise;
  }

  function setEngineGlobals() {
    const f = state.src.finance && state.src.finance.data;
    const t = todayStr();
    // The finance app's engine reads these globals.
    window.appData = f;
    window.REAL_CURRENT_YEAR = +t.slice(0, 4);
    window.REAL_CURRENT_MONTH_INDEX = +t.slice(5, 7) - 1;
  }

  async function load(manual) {
    if (!DashLock.isOpen()) return;
    const session = DashLock.session();
    const keys = Object.keys(CONFIG.sources);
    const results = await Promise.all(keys.map(loadSource));
    await loadEngine();
    if (session !== DashLock.session() || !DashLock.isOpen()) return; // locked while loading
    keys.forEach((k, i) => { state.src[k] = results[i]; });
    setEngineGlobals();
    const signature = JSON.stringify([results.map(r => [r.text, r.failed]), state.engineReady, todayStr(), isStale(), !drive || drive.connected()]);
    const changed = signature !== state.signature;
    state.signature = signature;
    state.loaded = true;
    if (changed) render();
    if (manual) toast(results.some(r => r.failed) ? "חלק מהקבצים לא נטענו" : changed ? "הנתונים עודכנו" : "אין שינוי בנתונים");
  }

  const data = key => (state.src[key] && state.src[key].data) || null;

  /* ---------- freshness and source lines ---------- */
  function lastSlot() {
    const now = wall(new Date());
    const day = Math.floor(now / 86400000) * 86400000;
    const slots = [];
    [-1, 0].forEach(d => CONFIG.scheduleHours.forEach(hr => slots.push(day + d * 86400000 + hr * 3600000)));
    return slots.filter(s => s + CONFIG.graceMinutes * 60000 <= now).pop();
  }
  function isStale() {
    const j = data("jacki");
    if (!j) return false;
    const u = new Date(j.updatedAt);
    return !j.updatedAt || isNaN(u) || wall(u) < lastSlot();
  }

  // Source lines and warnings for the files a screen uses.
  function sources(keys) {
    const banners = [];
    const lines = [];
    keys.forEach(key => {
      const s = state.src[key];
      const name = CONFIG.sources[key].name;
      if (!s.data) {
        banners.push(h("div", { class: "banner error", role: "alert" }, `${name} לא נטען, ולכן הנתונים ממנו חסרים כאן. ${drive ? "בדוק שאתה מחובר ל-Google ושהקובץ נמצא בדרייב" : "בדוק שהשרת המקומי פועל ושהקובץ זמין"}, ואז לחץ על טעינה מחדש.`));
        return;
      }
      if (s.failed) banners.push(h("div", { class: "banner error", role: "alert" }, `${name} לא נטען כרגע. מוצג העותק האחרון שנשמר בדפדפן, מ-${stamp(s.savedAt)}.`));
      if (key === "finance") lines.push(h("p", null, `${name}: אין בקובץ תאריך עדכון.`));
      else lines.push(h("p", null, `${name}: עודכן ב־`, bdi(stamp(s.data.updatedAt))));
      if (key === "jacki") {
        lines.push(h("p", null, "מתעדכן ב-08:00, 11:00, 15:00 ו-18:00."));
        if (isStale()) {
          const slot = new Date(lastSlot()).toISOString();
          banners.push(h("div", { class: "banner", role: "alert" }, `הנתונים מ-Muse לא עדכניים: העדכון של ${slot.slice(11, 16)} ב-${shortDate(slot)} לא הגיע.`));
        }
      }
    });
    return { banners, lines: h("div", { class: "sources" }, lines) };
  }

  /* ---------- shared pieces ---------- */
  const section = (title, aside, ...kids) => h("section", { class: "section" }, h("header", null, h("h2", null, title), aside ? h("span", { class: "note" }, aside) : null), kids);
  const empty = text => h("p", { class: "note" }, text);
  const list = items => h("ul", { class: "list" }, items);

  function fold(key, summary, attrs, ...kids) {
    const d = h("details", Object.assign({ open: state.open.has(key) }, attrs), h("summary", null, summary), kids);
    d.addEventListener("toggle", () => (d.open ? state.open.add(key) : state.open.delete(key)));
    return d;
  }

  function leaf(date) {
    if (!isDate(date)) return h("div", { class: "leaf none", "aria-hidden": "true" }, h("b", null, "?"));
    const year = date.slice(0, 4) !== todayStr().slice(0, 4) && Math.abs(daysFromToday(date)) > 180;
    return h("div", { class: "leaf", "aria-hidden": "true" },
      h("b", null, String(+date.slice(8, 10))),
      h("span", null, year ? `${+date.slice(5, 7)}.${date.slice(0, 4)}` : MONTHS[+date.slice(5, 7) - 1]));
  }

  // Colour of a card = how much time is left. The chip says it in words too.
  function urgency(it) {
    if (isLate(it)) return "late";
    if (!isDate(it.date)) return "none";
    const n = daysFromToday(it.date);
    return n < 0 ? "later" : n <= 7 ? "soon" : n <= 30 ? "month" : "later";
  }

  function itemRow(it) {
    const late = isLate(it);
    return h("li", { class: "item tint u-" + urgency(it) },
      leaf(it.date),
      h("div", { class: "row-main" },
        h("p", { class: "countdown" }, isDate(it.date) ? (late ? `באיחור, ${relative(it.date)}` : relative(it.date)) : "בלי תאריך"),
        h("h3", null, it.title || "ללא כותרת"),
        isDate(it.date) ? h("p", { class: "row-sub" }, bdi(shortDate(it.date)), it.time ? [" בשעה ", bdi(it.time)] : null) : null,
        it.note ? h("p", { class: "row-sub" }, it.note) : null,
        it.phone ? h("p", null, phoneLink(it.phone)) : null,
        h("div", { class: "tags" }, whoLine(it), h("span", { class: "tag" }, it.kind), it.alert ? h("span", { class: "tag alert" }, "דורש תשומת לב") : null)));
  }
  const cards = items => h("ul", { class: "items" }, items.map(itemRow));

  const whoClass = name => (name === "Muse" ? "w-muse" : name === "קלוד (מיומן Google)" ? "w-cal" : String(name).startsWith("קלוד") ? "w-claude" : "w-other");
  function whoLine(it) {
    return h("p", { class: "who " + whoClass(it.handler) },
      h("i", { class: "swatch", "aria-hidden": "true" }),
      h("span", null, "לפנות אל: ", h("strong", null, bdi(it.handler))),
      it.doer ? h("span", null, "לביצוע: ", h("strong", null, bdi(it.doer))) : null);
  }
  // A handler written on the record wins over the default of its source.
  const contact = (record, fallback) => ({ handler: record.handler || fallback, doer: record.doer || null });

  /* ---------- visual building blocks ---------- */
  function jump(id) {
    const target = document.getElementById(id);
    if (!target) return;
    if (target.tagName === "DETAILS") target.open = true;
    target.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
    (target.tagName === "DETAILS" ? target.querySelector("summary") : target).focus({ preventScroll: true });
  }

  function statTile(cls, value, label, target) {
    const kids = [h("b", null, String(value)), h("span", null, label)];
    return target && value
      ? h("button", { type: "button", class: "stat tint " + cls, onclick: () => jump(target) }, kids)
      : h("div", { class: "stat tint " + cls + (value ? "" : " zero") }, kids);
  }

  // parts: [{ cls, value, label }]
  function strip(parts) {
    return h("div", { class: "strip", "aria-hidden": "true" }, parts.filter(p => p.value > 0).map(p => {
      const part = h("i", { class: p.cls, title: p.label });
      part.style.flexGrow = p.value;
      return part;
    }));
  }

  const chipKey = parts => h("ul", { class: "key" }, parts.filter(p => p.value > 0).map(p =>
    h("li", { class: p.cls }, h("i", { class: "swatch", "aria-hidden": "true" }), h("span", null, p.label), h("b", null, String(p.value)))));

  function whoSplit(items) {
    const counts = new Map();
    items.forEach(it => counts.set(it.handler, (counts.get(it.handler) || 0) + 1));
    const parts = [...counts].map(([label, value]) => ({ label, value, cls: whoClass(label) }));
    return parts.length ? h("div", { class: "split-who" }, h("h3", null, "לפנות אל"), strip(parts), chipKey(parts)) : null;
  }

  const ICONS = {
    phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z",
    calendar: "M4 6h16v15H4zM4 10h16M8 3v5M16 3v5",
    flag: "M5 21V4M5 4h12l-2.5 4L17 12H5",
    check: "M4 12.5 9.5 18 20 6.5",
    receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
    mail: "M3 5h18v14H3zM3.5 6l8.5 7 8.5-7",
  };
  const icon = name => svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: ICONS[name] }));
  const emptyState = (name, title, text) => h("div", { class: "empty card" }, h("span", { class: "badge" }, icon(name)), h("h3", null, title), text ? h("p", { class: "note" }, text) : null);

  function nextSlotText() {
    const hour = new Date(wall(new Date())).getUTCHours();
    const next = CONFIG.scheduleHours.find(x => x > hour);
    const two = x => String(x).padStart(2, "0") + ":00";
    return next === undefined ? `מחר ב-${two(CONFIG.scheduleHours[0])}` : `היום ב-${two(next)}`;
  }
  const museNote = what => {
    const j = data("jacki");
    return j ? `${what} יופיעו כאן כשייכתבו לקובץ מ-Muse. הקובץ עודכן ב-${stamp(j.updatedAt)}, והעדכון המתוזמן הבא ${nextSlotText()}.` : "הקובץ מ-Muse לא נטען.";
  };

  function phoneLink(phone) {
    return h("a", { href: "tel:" + String(phone).replace(/[^\d+*#]/g, ""), dir: "ltr" }, phone);
  }

  /* ---------- gathering items ---------- */
  const isLate = it => it.canBeLate && (it.overdue || (isDate(it.date) && daysFromToday(it.date) < 0));
  const byDate = (a, b) => (a.date || "9999").localeCompare(b.date || "9999") || (a.time || "").localeCompare(b.time || "");

  function calendarItems() {
    const out = [];
    const c = data("claude");
    arr(c && c.calendarSnapshot).forEach(e => out.push({ date: e.date, time: e.time, title: e.title, note: e.note, kind: "יומן (צילום)", ...contact(e, "קלוד (מיומן Google)") }));
    const j = data("jacki");
    const cal = (j && j.calendar) || {};
    const fileDay = j && !isNaN(new Date(j.updatedAt)) ? new Date(wall(new Date(j.updatedAt))).toISOString().slice(0, 10) : null;
    arr(cal.today).forEach(e => out.push({ date: e.date || fileDay, time: e.time, title: e.title, note: e.place, kind: "יומן", ...contact(e, "Muse") }));
    arr(cal.nextDays).forEach(d => {
      // nextDays is empty today; accept either a flat event or a day with events.
      const events = Array.isArray(d.events) ? d.events : [d];
      events.forEach(e => out.push({ date: e.date || d.date || null, time: e.time, title: e.title, note: e.place, kind: "יומן", ...contact(e, "Muse") }));
    });
    const seen = new Set();
    return out.filter(e => { const k = e.date + "|" + e.title; return seen.has(k) ? false : seen.add(k); }).sort(byDate);
  }

  function callGroups() {
    const j = data("jacki");
    return arr(j && j.callReminders && j.callReminders.byPerson).map(p => ({
      person: p.person || "ללא שם",
      phone: p.phone,
      reminders: arr(p.reminders).filter(r => !/^(done|completed|closed)$/i.test(r.status || ""))
        .map(r => ({ date: r.dueDate, time: r.dueTime, title: r.subject, overdue: r.status === "overdue", canBeLate: true, kind: "שיחה", ...contact(r, "Muse") }))
        .sort(byDate),
    })).filter(p => p.reminders.length);
  }

  function trackingItems() {
    const out = [];
    const seen = new Set();
    [["claude", "קלוד"], ["jacki", "Muse"]].forEach(([key, owner]) => {
      const d = data(key);
      arr(d && d.trackings).forEach(t => {
        const id = t.id || t.title;
        if (seen.has(id)) return;
        seen.add(id);
        out.push({ date: isDate(t.date || t.dueDate) ? t.date || t.dueDate : null, title: t.title, note: t.state, alert: !!t.needsAttention, canBeLate: true, kind: "מעקב", ...contact(t, owner) });
      });
    });
    return out;
  }

  /* ---------- screen: needs attention ---------- */
  function viewAttention() {
    const src = sources(["jacki", "claude"]);
    const calls = callGroups().flatMap(p => p.reminders.map(r => Object.assign({}, r, { title: `${p.person}: ${r.title || "שיחה"}`, phone: p.phone })));
    const items = [...calendarItems(), ...trackingItems().filter(t => t.alert || t.date), ...calls].sort(byDate);

    const buckets = { late: [], today: [], week: [], month: [], later: [], undated: [], past: [] };
    items.forEach(it => {
      if (isLate(it)) buckets.late.push(it);
      else if (!isDate(it.date)) buckets.undated.push(it);
      else {
        const n = daysFromToday(it.date);
        buckets[n < 0 ? "past" : n === 0 ? "today" : n <= 7 ? "week" : n <= 30 ? "month" : "later"].push(it);
      }
    });

    const card = (key, title, cls) => buckets[key].length
      ? h("section", { class: "group " + cls, id: "att-" + key, tabindex: "-1" }, h("h2", null, h("i", { class: "swatch", "aria-hidden": "true" }), `${title} (${buckets[key].length})`), cards(buckets[key]))
      : null;
    const folded = (key, title) => buckets[key].length
      ? fold("att-" + key, `${title} (${buckets[key].length})`, { class: "card fold", id: "att-" + key }, cards(buckets[key]))
      : null;

    const main = [card("late", "באיחור", "u-late"), card("today", "היום", "u-soon"), card("week", "ב-7 הימים הקרובים", "u-soon"), card("month", "בהמשך החודש הקרוב", "u-month"), card("undated", "בלי תאריך", "u-none")].filter(Boolean);
    const rest = [folded("later", "רחוק יותר מ-30 יום"), folded("past", "אירועי יומן שעברו")].filter(Boolean);

    const open = items.filter(it => !buckets.past.includes(it));
    const soon = buckets.today.length + buckets.week.length;
    const next = open.find(it => isDate(it.date) && daysFromToday(it.date) >= 0);
    const overview = h("section", { class: "card summary" },
      h("div", null, h("h2", null, next ? "הדבר הקרוב" : "תמונת מצב"),
        next ? [h("p", { class: "lead" }, next.title), h("p", { class: "note" }, relative(next.date), ", ", bdi(shortDate(next.date)))] : null),
      h("div", { class: "stats" },
        statTile("u-late", buckets.late.length, "באיחור", "att-late"),
        statTile("u-soon", soon, "היום וב-7 ימים", buckets.today.length ? "att-today" : "att-week"),
        statTile("u-month", buckets.month.length, "עד 30 יום", "att-month"),
        statTile("u-none", buckets.undated.length, "בלי תאריך", "att-undated"),
        statTile("u-later", buckets.later.length, "רחוק יותר", "att-later")),
      whoSplit(open));

    const j = data("jacki");
    const mail = pendingList(j) || [];
    const museEmpty = [];
    if (j) {
      if (!callGroups().length) museEmpty.push("תזכורות שיחה");
      if (!arr(j.trackings).length) museEmpty.push("מעקבים");
      if (!arr(j.calendar && j.calendar.today).length && !arr(j.calendar && j.calendar.nextDays).length) museEmpty.push("אירועי יומן");
      if (!mail.length) museEmpty.push("מייל שדורש טיפול");
    }
    const snapshot = data("claude");

    return [
      src.banners,
      overview,
      main.length ? h("div", { class: "columns" }, main) : emptyState("check", rest.length ? "אין פריטים ל-30 הימים הקרובים" : "אין כרגע פריטים להצגה", "מוצג לפי הקבצים שנטענו."),
      rest.length ? h("div", { class: "grid" }, rest) : null,
      mail.length ? h("section", { class: "card stack" }, h("h2", null, `מייל שדורש טיפול (${mail.length})`), h("ul", { class: "items" }, mail.map(pendingMail)),
        h("a", { class: "btn go", href: "#mail" }, "למדור המיילים")) : null,
      museEmpty.length ? empty(`בקובץ מ-Muse אין כרגע: ${museEmpty.join(", ")}.`) : null,
      snapshot ? empty(`אירועים המסומנים "צילום" הם צילום של היומן מ-${stamp(snapshot.updatedAt)}, ולא היומן החי.`) : null,
      src.lines,
    ];
  }

  /* ---------- months ---------- */
  function museMonth() {
    const j = data("jacki");
    const e = j && j.expenses;
    if (!e || !/^\d{4}-\d{2}$/.test(e.month || "")) return null;
    return { ym: e.month, total: toNumber(e.monthTotal, e.monthTotalAgorot), e };
  }

  function financeProblem() {
    if (!data("finance")) return "קובץ התזרים לא נטען.";
    if (!state.engineReady) return "מנוע החישוב של התזרים לא נטען, ולכן אין סכומי חודשים סגורים.";
    return null;
  }

  // Closed = has a bank total and is before the current month. Newest first. The engine does all the math.
  function closedMonths() {
    if (financeProblem()) return [];
    try {
      const now = todayStr().slice(0, 7);
      return Object.keys(data("finance").monthlyBankOutflows || {})
        .filter(ym => /^\d{4}-\d{2}$/.test(ym) && ym < now)
        .sort().reverse()
        .map(ym => ({ ym, md: window.getYearMonthData(+ym.slice(0, 4), +ym.slice(5, 7) - 1) }))
        .filter(x => x.md.hasBankOutflow);
    } catch (e) {
      console.error(e);
      return [];
    }
  }

  /* ---------- screen: expenses ---------- */
  function barLine(label, value, total) {
    const pct = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
    const fill = h("i");
    fill.style.inlineSize = pct + "%";
    return { head: h("span", { class: "bar-head" }, h("span", null, label), money(value)), bar: h("div", { class: "bar", "aria-hidden": "true" }, fill) };
  }

  function breakdownCard(title, rows, total) {
    return h("section", { class: "card" }, h("h3", null, title),
      rows.length ? list(rows.map(r => {
        const value = toNumber(r.total, r.totalAgorot);
        const b = barLine(r.label || "ללא שם", value, total);
        return h("li", null, h("div", { class: "row-main breakdown" }, b.head, b.bar,
          typeof r.count === "number" ? h("span", { class: "row-sub" }, r.count === 1 ? "פריט אחד" : `${r.count} פריטים`) : null));
      })) : empty("אין נתונים."));
  }

  // Muse categories have fixed keys, so each keeps its colour.
  const MUSE_CATS = ["food", "cafe", "home", "transport", "health", "shopping"]; // six colours are told apart safely; the rest are grey
  const museClass = key => "t" + (MUSE_CATS.indexOf(key) + 1);
  const museParts = e => arr(e.byCategory).map(c => ({ cls: museClass(c.category), value: toNumber(c.total, c.totalAgorot), label: c.label || "אחר", count: c.count }))
    .sort((a, b) => (Number(a.cls.slice(1)) || 99) - (Number(b.cls.slice(1)) || 99));

  // Finance app categories: the 6 largest over all closed months get a colour, the same one in every month.
  function financeClasses() {
    const sums = new Map();
    closedMonths().forEach(({ md }) => md.expenseItems.forEach(({ tx, monthlyAmount }) => {
      const name = tx.category || "ללא קטגוריה";
      sums.set(name, (sums.get(name) || 0) + monthlyAmount);
    }));
    return new Map([...sums].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name], i) => [name, "t" + (i + 1)]));
  }

  function categoryRows(md) {
    const cats = new Map();
    md.expenseItems.forEach(({ tx, monthlyAmount }) => {
      const name = tx.category || "ללא קטגוריה";
      const sub = tx.subCategory || "כללי";
      if (!cats.has(name)) cats.set(name, { total: 0, subs: new Map() });
      const c = cats.get(name);
      c.total += monthlyAmount;
      c.subs.set(sub, (c.subs.get(sub) || 0) + monthlyAmount);
    });
    const classes = financeClasses();
    const rows = [...cats].map(([name, c]) => ({ name, cls: classes.get(name) || "t0", total: c.total, subs: [...c.subs].sort((a, b) => b[1] - a[1]) }));
    if (md.generalExpense > 0) rows.push({ name: "הוצאות כללי", cls: "t0", total: md.generalExpense, subs: null });
    return rows.sort((a, b) => b.total - a.total);
  }

  function closedParts(md) {
    const rows = categoryRows(md);
    const parts = rows.filter(r => r.cls !== "t0").sort((a, b) => a.cls.slice(1) - b.cls.slice(1)).map(r => ({ cls: r.cls, value: r.total, label: r.name }));
    const other = rows.filter(r => r.cls === "t0" && r.subs).reduce((n, r) => n + r.total, 0);
    if (other > 0) parts.push({ cls: "t0", value: other, label: "שאר הקטגוריות" });
    if (md.generalExpense > 0) parts.push({ cls: "t0", value: md.generalExpense, label: "הוצאות כללי" });
    return parts;
  }

  function expenseRow(x) {
    if (!x || typeof x !== "object") return h("li", { class: "expense tint t0" }, h("div", { class: "row-main" }, String(x)));
    const amount = toNumber(x.amount, x.amountAgorot);
    return h("li", { class: "expense tint " + museClass(x.category) },
      h("div", { class: "expense-head" },
        h("h4", null, bdi(x.merchant || x.title || x.note || "ללא שם")),
        Number.isFinite(amount) ? h("span", { class: "row-end" }, money(amount)) : null),
      h("p", { class: "expense-meta" }, x.categoryLabel ? h("strong", null, x.categoryLabel) : null, h("span", null, [shortDate(x.date), x.time].filter(Boolean).join(", "))),
      h("p", { class: "row-sub" }, [x.payerLabel && "שילם: " + x.payerLabel, x.paymentMethod, SOURCE_LABELS[x.source] || x.source].filter(Boolean).join(", ")),
      x.suspicious ? h("p", null, h("span", { class: "tag alert" }, "חשוד, כדאי לבדוק")) : null);
  }
  const expenseCards = rows => h("ul", { class: "expenses" }, rows.map(expenseRow));

  const sumHead = (title, total, note) => h("div", null, h("h2", null, title), heroAmount(total), h("p", { class: "note" }, note));

  function museDetail(cur) {
    const e = cur.e;
    const items = arr(e.items).slice().sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
    const extra = (title, rows) => arr(rows).length ? h("section", { class: "card stack" }, h("h3", null, `${title} (${rows.length})`), expenseCards(rows)) : null;
    const parts = museParts(e);
    const drawn = parts.filter(p => p.value > 0);
    return [
      h("section", { class: "card summary" },
        sumHead(`סך ההוצאות, ${monthName(cur.ym)}`, cur.total, "המקור הוא Muse בלבד, ומוצג רק מה ש-Muse קלט. זה לא בהכרח כל ההוצאות של החודש."),
        drawn.length ? h("div", { class: "split" },
          donut(drawn, cur.total, items.length, items.length === 1 ? "פריט" : "פריטים"),
          legend(drawn, cur.total)) : null),
      extra("עסקאות חשודות", e.suspicious),
      extra("קבלות שממתינות", e.pendingReceipts),
      h("div", { class: "grid" },
        breakdownCard("לפי משלם", arr(e.byPayer), cur.total),
        breakdownCard("לפי אמצעי תשלום", arr(e.byPaymentMethod), cur.total)),
      h("section", { class: "stack" }, h("h2", null, `כל הפריטים (${items.length})`),
        items.length ? expenseCards(items) : emptyState("receipt", "אין עדיין הוצאות בחודש הזה", museNote("הוצאות"))),
    ];
  }

  function monthHistory(closed, ym) {
    const at = closed.findIndex(c => c.ym === ym);
    const from = Math.max(0, Math.min(at, closed.length - 6));
    const shown = closed.slice(from, from + 6);
    const max = Math.max(...shown.map(c => c.md.expenseTotal));
    return h("section", { class: "card stack" }, h("h3", null, "חודשים סגורים, לפי התזרים"),
      h("ul", { class: "history" }, shown.map(c => {
        const fill = h("i");
        fill.style.inlineSize = (max > 0 ? Math.max(0, (c.md.expenseTotal / max) * 100) : 0) + "%";
        return h("li", null, h("button", { type: "button", "aria-pressed": c.ym === ym ? "true" : "false", onclick: () => {
          state.month = c.ym;
          render();
          $main.querySelector('.history [aria-pressed="true"]').focus({ preventScroll: true });
        } }, h("span", { class: "bar-head" }, h("span", null, monthName(c.ym)), money(c.md.expenseTotal)), h("span", { class: "bar", "aria-hidden": "true" }, fill)));
      })));
  }

  function closedDetail({ ym, md }, closed) {
    const rows = categoryRows(md);
    const total = md.expenseTotal;
    const head = r => {
      const b = barLine(r.name, r.total, total);
      return h("span", { class: "breakdown" },
        h("span", { class: "cat-line" }, h("i", { class: "swatch", "aria-hidden": "true" }), b.head),
        b.bar, h("span", { class: "row-sub" }, bdi(percent(r.total, total)), " מהחודש"));
    };
    return [
      h("section", { class: "card summary side" },
        sumHead(`סך ההוצאות, ${monthName(ym)}`, total, "חודש סגור, לפי אפליקציית התזרים בלבד."),
        rows.length ? donut(closedParts(md).filter(p => p.value > 0), total, rows.length, "קטגוריות") : null),
      h("section", { class: "stack" }, h("h2", null, "לפי קטגוריה"),
        rows.length ? h("div", { class: "cats" }, rows.map(r => {
          if (!r.subs) return h("div", { class: "cat tint " + r.cls }, head(r), h("p", { class: "row-sub" }, "ההפרש בין היציאות מהעו\"ש להוצאות שפורטו."));
          return h("div", { class: "cat tint " + r.cls },
            fold(`cat-${ym}-${r.name}`, head(r), null,
              h("ul", { class: "list subs" }, r.subs.map(([sub, v]) => h("li", null, h("span", { class: "bar-head" }, h("span", null, sub), money(v)))))));
        })) : emptyState("receipt", "אין הוצאות בחודש הזה")),
      monthHistory(closed, ym),
    ];
  }

  function viewExpenses() {
    const src = sources(["jacki", "finance"]);
    const cur = museMonth();
    const closed = closedMonths();
    const now = todayStr().slice(0, 7);
    // One source per month: if the Muse month is already closed in the finance app, the finance app wins.
    const muse = cur && !closed.some(c => c.ym === cur.ym) ? cur : null;
    const options = [...(muse ? [muse.ym] : []), ...closed.map(c => c.ym)];
    const problem = financeProblem();
    const banners = [src.banners, problem && data("finance") ? h("div", { class: "banner error", role: "alert" }, problem) : null];
    if (!options.length) return [moneyTabs("expenses"), banners, empty("אין חודשים להצגה."), src.lines];
    if (!options.includes(state.month)) state.month = options[0];

    const select = h("select", { id: "month", onchange: ev => { state.month = ev.target.value; render(); document.getElementById("month").focus(); } },
      options.map(ym => h("option", { value: ym, selected: ym === state.month },
        muse && ym === muse.ym ? `${monthName(ym)}, ${ym === now ? "החודש הנוכחי" : "עוד לא נסגר"} (Muse)` : `${monthName(ym)} (תזרים)`)));

    return [
      moneyTabs("expenses"),
      banners,
      h("div", { class: "picker" }, h("label", { for: "month" }, "חודש"), select),
      muse && state.month === muse.ym ? museDetail(muse) : closedDetail(closed.find(c => c.ym === state.month), closed),
      src.lines,
    ];
  }

  /* ---------- screen: savings ---------- */
  // Latest report per owner only. Balances are summed in agorot.
  function savings() {
    const f = data("finance");
    const latest = new Map();
    arr(f && f.pensionReports).forEach(r => {
      const prev = latest.get(r.owner);
      if (!prev || String(r.reportDate) > String(prev.reportDate)) latest.set(r.owner, r);
    });
    const agorot = p => Math.round((Number(p.balance) || 0) * 100);
    const owners = [...latest.values()].map(r => ({
      owner: r.owner || "ללא שם",
      reportDate: r.reportDate,
      products: arr(r.products).slice().sort((a, b) => agorot(b) - agorot(a)),
      total: arr(r.products).reduce((s, p) => s + agorot(p), 0) / 100,
    }));
    const total = owners.reduce((s, o) => s + Math.round(o.total * 100), 0) / 100;
    return { owners, total };
  }

  const asOfText = v => (isDate(v) ? shortDate(v) : /^\d{4}-\d{2}$/.test(v || "") ? `${+v.slice(5)}/${v.slice(0, 4)}` : "לא ידוע");

  function savingsTable(owners) {
    const columns = ["בעלים", "סוג", "חברה", "מסלול", "סטטוס", "יתרה", "נכון ל"];
    const cell = (label, value, cls) => h("td", { role: "cell", "data-label": label, class: cls }, h("span", null, value));
    return h("table", { class: "savings", role: "table" },
      h("thead", { role: "rowgroup" }, h("tr", { role: "row" }, columns.map(c => h("th", { role: "columnheader", scope: "col" }, c)))),
      owners.map(o => h("tbody", { role: "rowgroup" },
        o.products.map(p => h("tr", { role: "row" },
          cell("בעלים", bdi(o.owner), "owner"),
          cell("סוג", [p.type || "לא ידוע", p.type === "קרן פנסיה" ? h("small", null, "לפנסיה, לא נזיל") : null], "kind"),
          cell("חברה", p.company || "לא ידוע"),
          cell("מסלול", p.track || "לא ידוע"),
          cell("סטטוס", h("span", { class: "tag" + (p.status === "פעיל" ? " good" : "") }, p.status || "לא ידוע")),
          cell("יתרה", money(Number(p.balance ?? NaN)), "amount"),
          cell("נכון ל", bdi(asOfText(p.asOf))))),
        o.subtotal === false ? null : h("tr", { role: "row", class: "subtotal" },
          h("th", { role: "rowheader", colspan: "5", scope: "row" }, "סך הכל, ", bdi(o.owner)),
          h("td", { role: "cell", class: "amount" }, money(o.total)),
          h("td", { role: "cell", class: "blank" })))));
  }

  // Colour follows the product type, in a fixed order validated for colour-blind readers.
  const TYPES_ORDER = ["קרן השתלמות", "קופת גמל", "קופת גמל להשקעה", "קרן פנסיה", "קרן כספית", "ביטוח חיים וחיסכון"];
  const typeClass = type => "t" + (TYPES_ORDER.indexOf(type) + 1); // t0 = any other type
  const percent = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "");
  const balanceOf = p => Number(p.balance) || 0;

  function byType(products) {
    const sums = new Map();
    products.forEach(p => {
      const type = p.type || "לא ידוע";
      const cur = sums.get(type) || { type, agorot: 0, count: 0 };
      cur.agorot += Math.round(balanceOf(p) * 100);
      cur.count += 1;
      sums.set(type, cur);
    });
    const rank = t => (TYPES_ORDER.indexOf(t) + 1) || 99;
    return [...sums.values()].filter(x => x.agorot > 0).map(x => ({ ...x, sum: x.agorot / 100 })).sort((x, y) => rank(x.type) - rank(y.type));
  }

  function svg(tag, attrs, ...kids) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    add(node, kids);
    return node;
  }

  // parts: [{ cls, value, label }]
  function donut(parts, total, centre, caption) {
    const R = 80, C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = parts.map(p => {
      const length = total > 0 ? (p.value / total) * C : 0;
      const arc = svg("circle", { class: p.cls, cx: 100, cy: 100, r: R, "stroke-dasharray": `${Math.max(1, length - 3)} ${C}`, "stroke-dashoffset": -offset },
        svg("title", {}, `${p.label}: ${ils.format(p.value)}, ${percent(p.value, total)}`));
      offset += length;
      return arc;
    });
    return h("div", { class: "donut" },
      svg("svg", { viewBox: "0 0 200 200", "aria-hidden": "true" }, arcs),
      h("p", null, h("b", null, String(centre)), caption));
  }

  const legend = (parts, total) => h("ul", { class: "legend" }, parts.map(p => h("li", { class: p.cls },
    h("i", { class: "swatch", "aria-hidden": "true" }),
    h("span", { class: "legend-name" }, p.label),
    h("span", { class: "legend-sum" }, money(p.value)),
    h("span", { class: "legend-share" }, bdi(percent(p.value, total)), p.count ? `, ${p.count === 1 ? "פריט אחד" : p.count + " פריטים"}` : null))));

  function productCard(p, max) {
    const bar = h("i");
    bar.style.inlineSize = (max > 0 ? Math.max(0, (balanceOf(p) / max) * 100) : 0) + "%";
    const active = p.status === "פעיל";
    const liquid = p.type === "קרן פנסיה" ? "לפנסיה, לא נזיל"
      : p.liquidityDate === "נזיל" ? "נזיל"
      : p.liquidityDate ? `תאריך נזילות ${asOfText(p.liquidityDate)}` : null;
    return h("li", { class: "product " + typeClass(p.type) },
      h("div", { class: "product-head" },
        h("h4", null, p.type || "סוג לא ידוע", h("span", null, p.company || "חברה לא ידועה")),
        h("span", { class: "status " + (active ? "on" : "off") }, p.status || "סטטוס לא ידוע")),
      h("p", { class: "product-balance" }, money(Number(p.balance ?? NaN))),
      h("div", { class: "bar", "aria-hidden": "true" }, bar),
      h("p", { class: "row-sub" }, p.track ? "מסלול: " + p.track : "מסלול לא ידוע"),
      h("p", { class: "product-meta" }, h("span", null, "נכון ל ", bdi(asOfText(p.asOf))), liquid ? h("span", null, liquid) : null));
  }

  function ownerSection(o, i, total, max) {
    const products = o.products.filter(p => balanceOf(p) !== 0);
    const strip = h("div", { class: "strip", "aria-hidden": "true" }, byType(products).map(t => {
      const part = h("i", { class: typeClass(t.type) });
      part.style.flexGrow = t.sum;
      return part;
    }));
    return h("section", { class: "card owner", id: "owner-" + i, tabindex: "-1", "aria-labelledby": "owner-name-" + i },
      h("header", { class: "owner-head" },
        h("span", { class: "monogram", "aria-hidden": "true" }, String(o.owner).charAt(0)),
        h("div", { class: "owner-name" },
          h("h2", { id: "owner-name-" + i }, bdi(o.owner)),
          h("p", { class: "note" }, "דוח מ-", bdi(shortDate(o.reportDate) || "תאריך לא ידוע"))),
        h("p", { class: "owner-total" }, money(o.total), h("small", null, bdi(percent(o.total, total)), " מהסך הכל"))),
      strip,
      products.length ? h("ul", { class: "products" }, products.map(p => productCard(p, max))) : empty("אין מוצרים עם יתרה."));
  }

  function viewSavings() {
    const src = sources(["finance"]);
    if (!data("finance")) return [moneyTabs("savings"), src.banners];
    const s = savings();
    if (!s.owners.length) return [moneyTabs("savings"), src.banners, empty("אין דוחות חסכונות באפליקציית התזרים."), src.lines];
    const all = s.owners.flatMap(o => o.products);
    const types = byType(all);
    const typeParts = types.map(t => ({ cls: typeClass(t.type), value: t.sum, label: t.type }));
    const max = Math.max(...all.map(balanceOf));
    const zero = s.owners.flatMap(o => o.products.filter(p => balanceOf(p) === 0).map(p => ({ owner: o.owner, p })));
    return [
      moneyTabs("savings"),
      src.banners,
      h("section", { class: "card summary" },
        h("div", null, h("h2", null, "סך כל החסכונות"), heroAmount(s.total)),
        h("div", { class: "split" }, donut(typeParts, s.total, types.length, "סוגי חיסכון"), legend(typeParts, s.total)),
        h("div", { class: "owner-jumps" }, s.owners.map((o, i) => h("button", { type: "button", class: "btn", onclick: () => jump("owner-" + i) },
          h("span", null, bdi(o.owner)), h("b", null, money(o.total))))),
        h("p", { class: "note" }, "קרן פנסיה היא חיסכון לפנסיה ולא כסף נזיל. מוצג רק מה שבדוחות שבאפליקציית התזרים, לכל בעלים הדוח האחרון.")),
      s.owners.map((o, i) => ownerSection(o, i, s.total, max)),
      zero.length ? fold("sav-zero", `מוצרים ביתרה 0 (${zero.length})`, { class: "card fold" },
        h("ul", { class: "products" }, zero.map(({ owner, p }) => {
          const card = productCard(p, max);
          card.append(h("p", { class: "row-sub" }, "בעלים: ", bdi(owner)));
          return card;
        }))) : null,
      fold("sav-table", "תצוגת טבלה", { class: "card fold table-fold" }, savingsTable(s.owners)),
      src.lines,
    ];
  }

  /* ---------- sub-navigation ---------- */
  function moneyTabs(current) {
    return h("nav", { class: "segments", "aria-label": "כספים" }, [["expenses", "הוצאות"], ["savings", "חסכונות"]].map(([id, label]) =>
      h("a", { href: "#" + id, "aria-current": id === current ? "page" : null }, label)));
  }
  function subTabs(screen, current, options) {
    return h("div", { class: "segments", role: "group", "aria-label": "תתי נושאים" }, options.map(([id, label]) =>
      h("button", { type: "button", "aria-pressed": id === current ? "true" : "false", onclick: () => {
        state.sub[screen] = id;
        render();
        $main.querySelector('.segments [aria-pressed="true"]').focus();
      } }, label)));
  }

  /* ---------- screen: reminders ---------- */
  function viewReminders() {
    const src = sources(["jacki", "claude"]);
    const people = callGroups().sort((a, b) => byDate(a.reminders[0], b.reminders[0]));
    const events = calendarItems();
    const upcoming = events.filter(e => !isDate(e.date) || daysFromToday(e.date) >= 0);
    const past = events.filter(e => isDate(e.date) && daysFromToday(e.date) < 0);
    const c = data("claude");
    const calls = people.flatMap(p => p.reminders);
    const sub = state.sub.reminders || (people.length ? "calls" : "dates");
    const shown = sub === "calls" ? calls : upcoming;
    const count = u => shown.filter(x => urgency(x) === u).length;

    const overview = h("section", { class: "card summary" },
      h("div", { class: "stats" },
        sub === "calls" ? statTile("u-late", count("late"), "באיחור") : null,
        statTile("u-soon", count("soon"), "היום וב-7 ימים"),
        statTile("u-month", count("month"), "עד 30 יום"),
        statTile("u-later", count("later"), "רחוק יותר")),
      whoSplit(shown));

    const months = new Map();
    upcoming.forEach(e => {
      const key = isDate(e.date) ? e.date.slice(0, 7) : "";
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(e);
    });

    return [
      subTabs("reminders", sub, [["calls", `שיחות (${calls.length})`], ["dates", `מועדים (${upcoming.length})`]]),
      src.banners,
      shown.length ? overview : null,
      sub !== "calls" ? null : people.length
        ? h("div", { class: "columns" }, people.map(p => h("section", { class: "card stack" },
          h("header", { class: "person" },
            h("span", { class: "monogram", "aria-hidden": "true" }, String(p.person).charAt(0)),
            h("div", null, h("h2", null, bdi(p.person)), h("p", null, p.phone ? phoneLink(p.phone) : h("span", { class: "note" }, "אין מספר טלפון")))),
          cards(p.reminders))))
        : emptyState("phone", "אין תזכורות שיחה", museNote("תזכורות שיחה, לפי אדם ומספר טלפון,")),
      sub !== "dates" ? null : [
        c ? h("p", { class: "note" }, `צילום של היומן מ-${stamp(c.updatedAt)}, לא היומן החי.`) : null,
        upcoming.length
          ? [...months].map(([ym, rows]) => h("section", { class: "stack" }, h("h2", null, ym ? monthName(ym) : "בלי תאריך"), cards(rows)))
          : emptyState("calendar", "אין מועדים קרובים", c ? "בצילום היומן אין אירועים מהיום והלאה." : "הקובץ מ-Claude לא נטען."),
        past.length ? fold("rem-past", `מועדים שעברו (${past.length})`, { class: "card fold" }, cards(past)) : null,
      ],
      src.lines,
    ];
  }

  /* ---------- screen: mail ---------- */
  // Muse writes mail: { pending, handledLast24h }. mailActionNeeded is its older pending list.
  // null means "not recorded", which is different from an empty list.
  const pendingList = j => (j && j.mail && Array.isArray(j.mail.pending) ? j.mail.pending
    : j && Array.isArray(j.mailActionNeeded) ? j.mailActionNeeded : null);
  const handledList = j => (j && j.mail && Array.isArray(j.mail.handledLast24h) ? j.mail.handledLast24h : null);
  const mailWhen = m => (String(m.date || "") + " " + String(m.time || "")).trim();

  function mailCard(m, tone, lines) {
    return h("li", { class: "item tint " + tone },
      leaf(m.date),
      h("div", { class: "row-main" },
        h("h3", null, bdi(m.subject || "ללא נושא")),
        h("p", { class: "row-sub" }, bdi(m.from || "שולח לא ידוע"), isDate(m.date) ? [", ", bdi(shortDate(m.date))] : null, m.time ? [" בשעה ", bdi(m.time)] : null),
        lines));
  }
  const pendingMail = m => mailCard(m, "u-soon", [
    m.action ? h("p", null, m.action) : null,
    h("div", { class: "tags" }, whoLine(contact(m, "Muse"))),
  ]);
  const handledMail = m => mailCard(m, "u-done", [
    h("p", null, h("strong", null, "מה נעשה: "), bdi(m.whatWasDone || "לא נרשם")),
  ]);

  function viewMail() {
    const src = sources(["jacki"]);
    const j = data("jacki");
    if (!j) return [src.banners, emptyState("mail", "אין נתוני מייל להצגה", "הקובץ מ-Muse לא נטען.")];

    const newestFirst = rows => rows.slice().sort((x, y) => mailWhen(y).localeCompare(mailWhen(x)));
    const pendingKnown = pendingList(j) !== null;
    const handledKnown = handledList(j) !== null;
    const pending = newestFirst(pendingList(j) || []).reverse(); // waiting longest first
    const handled = newestFirst(handledList(j) || []);
    const unavailable = arr(j.sourcesUnavailable).some(x => /mail|מייל|דואר/i.test(JSON.stringify(x)));

    const overview = h("section", { class: "card summary" }, h("div", { class: "stats" },
      statTile("u-soon", pendingKnown ? pending.length : "—", "ממתינים לטיפול", "mail-pending"),
      statTile("u-done", handledKnown ? handled.length : "—", handledKnown ? "טופלו ב-24 שעות" : "טופלו: עדיין לא נרשם", "mail-recent")));

    const group = (id, title, ...kids) => h("section", { class: "stack", id, tabindex: "-1" }, h("h2", null, title), kids);
    const done = group("mail-recent", handledKnown ? `טופלו ב-24 השעות האחרונות (${handled.length})` : "טופלו ב-24 השעות האחרונות",
      handled.length ? h("div", { class: "card recent" }, h("ul", { class: "items" }, handled.map(handledMail)))
        : handledKnown ? emptyState("mail", "אין מיילים שטופלו", `לפי הקובץ מ-Muse מ-${stamp(j.updatedAt)}.`)
        : emptyState("mail", "Muse עדיין לא רשם מיילים שטופלו", "לכן לא ידוע אילו מיילים טופלו. הם יופיעו כאן בעדכון שבו Muse יוסיף אותם לקובץ."));

    return [
      src.banners,
      unavailable ? h("div", { class: "banner", role: "alert" }, "Muse דיווח שמקור המייל לא היה זמין בעדכון האחרון, ולכן הרשימות עלולות להיות חלקיות.") : null,
      overview,
      group("mail-pending", pendingKnown ? `ממתינים לטיפול (${pending.length})` : "ממתינים לטיפול",
        pending.length ? h("ul", { class: "items" }, pending.map(pendingMail))
          : pendingKnown ? emptyState("check", "אין מיילים שממתינים לטיפול", `לפי הקובץ מ-Muse מ-${stamp(j.updatedAt)}.`)
          : emptyState("mail", "Muse לא רשם מיילים לטיפול בקובץ", "לכן לא ידוע אם יש כאלה.")),
      done,
      src.lines,
    ];
  }

  /* ---------- screen: trackings ---------- */
  function viewTrackings() {
    const src = sources(["claude", "jacki"]);
    const all = trackingItems().sort(byDate);
    const groups = [["track-hot", "דורש תשומת לב", all.filter(t => t.alert || isLate(t))], ["track-rest", "במעקב", all.filter(t => !t.alert && !isLate(t))]];
    const j = data("jacki");
    return [
      src.banners,
      all.length ? h("section", { class: "card summary" },
        h("div", { class: "stats" },
          statTile("u-soon", groups[0][2].length, "דורשים תשומת לב", "track-hot"),
          statTile("u-month", groups[1][2].length, "במעקב", "track-rest"),
          statTile("u-none", all.filter(t => !t.date).length, "בלי תאריך, מכל המעקבים")),
        whoSplit(all)) : null,
      all.length ? groups.filter(g => g[2].length).map(([id, title, rows]) =>
        h("section", { class: "stack", id, tabindex: "-1" }, h("h2", null, `${title} (${rows.length})`), cards(rows)))
        : emptyState("flag", "אין מעקבים להצגה", "מעקבים מ-Claude ומ-Muse יופיעו כאן."),
      j && !arr(j.trackings).length ? emptyState("flag", "אין כרגע מעקבים מ-Muse", museNote("מעקבים")) : null,
      src.lines,
    ];
  }

  /* ---------- screen: library ---------- */
  async function copy(text, button) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; }
    catch (e) {
      const t = h("textarea", { readonly: true });
      t.value = text;
      document.body.append(t);
      t.select();
      ok = document.execCommand("copy");
      t.remove();
      button.focus();
    }
    toast(ok ? `הפקודה הועתקה: \u2066${text}\u2069` : "ההעתקה לא הצליחה. אפשר לסמן את הפקודה ולהעתיק ידנית.");
    if (ok) {
      button.classList.add("done");
      button.textContent = "הועתק";
      setTimeout(() => { button.classList.remove("done"); button.textContent = "העתקת הפקודה"; }, 3000);
    }
  }

  function skillTile(s, cls) {
    const btn = s.command ? h("button", { type: "button", class: "btn", "aria-label": `העתקת הפקודה של ${s.name}` }, "העתקת הפקודה") : null;
    if (btn) btn.addEventListener("click", () => copy(s.command, btn));
    return h("div", { class: cls + " tile" },
      h("h3", { class: "en" }, s.name),
      h("p", null, s.desc),
      s.where ? h("p", { class: "note" }, s.where) : null,
      s.command ? h("code", null, s.command) : null,
      btn);
  }

  function viewLibrary() {
    const src = sources(["claude"]);
    const c = data("claude");
    if (!c) return [src.banners];
    const skills = c.skills || {};
    const mine = arr(skills.mine);
    const groups = arr(skills.groups);
    const agents = arr(c.agents);
    const apps = arr(c.apps);
    const sub = state.sub.library;
    const skillCount = mine.length + groups.reduce((n, g) => n + arr(g.items).length, 0);
    const topics = [{ topic: "שלי", items: mine, cls: "t1", target: "lib-mine" },
      ...groups.map((g, i) => ({ topic: g.topic, items: arr(g.items), cls: "t" + ((i % 5) + 2), target: "lib-group-" + i }))];
    const skillParts = topics.map(t => ({ cls: t.cls, value: t.items.length, label: t.topic }));
    const skillsView = () => [
      h("section", { class: "card summary" },
        h("h2", null, "הסקילים לפי נושא"),
        strip(skillParts),
        h("div", { class: "stats" }, topics.map(t => statTile(t.cls, t.items.length, t.topic, t.target)))),
      h("section", { class: "stack", id: "lib-mine", tabindex: "-1" }, h("h2", null, "הסקילים שלי"),
        mine.length ? h("div", { class: "grid fill" }, mine.map(s => skillTile(s, "tint t1"))) : emptyState("check", "אין סקילים ברשימה")),
      groups.length ? section("עוד סקילים, לפי נושא", null, h("div", { class: "columns" }, groups.map((g, i) =>
        fold("lib-" + g.topic, h("span", { class: "topic" }, h("i", { class: "swatch", "aria-hidden": "true" }), `${g.topic} (${arr(g.items).length})`),
          { class: "card fold " + topics[i + 1].cls, id: "lib-group-" + i },
          h("div", { class: "stack" }, arr(g.items).map(s => skillTile(s, "tint " + topics[i + 1].cls))))))) : null,
    ];
    const PLATFORMS = ["Windows", "טלפון", "Android", "אינטרנט"];
    const platformClass = where => "t" + (PLATFORMS.indexOf(where) + 1);
    const platformParts = [...new Set(apps.map(a => a.where))].map(w => ({ cls: platformClass(w), label: w || "לא ידוע", value: apps.filter(a => a.where === w).length }));
    const profile = (cls, name, text, tag) => h("div", { class: "profile tint " + cls },
      h("span", { class: "monogram", "aria-hidden": "true" }, String(name || "?").charAt(0)),
      h("div", { class: "row-main" }, h("h3", null, name), h("p", null, text), tag ? h("span", { class: "tag" }, tag) : null));
    return [
      subTabs("library", sub, [["skills", `סקילים (${skillCount})`], ["agents", `סוכנים (${agents.length})`], ["apps", `אפליקציות (${apps.length})`]]),
      src.banners,
      sub === "skills" ? skillsView() : null,
      sub === "agents" ? section("סוכנים", null, agents.length ? h("div", { class: "grid fill" }, agents.map((a, i) => profile("t" + ((i % 6) + 1), a.name, a.role))) : emptyState("check", "אין סוכנים ברשימה")) : null,
      sub === "apps" ? [
        platformParts.length ? h("section", { class: "card summary" }, h("h2", null, "לפי מכשיר"), strip(platformParts), chipKey(platformParts)) : null,
        section("אפליקציות", null, apps.length ? h("div", { class: "grid fill" }, apps.map(a => profile(platformClass(a.where), a.name, a.desc, a.where))) : emptyState("check", "אין אפליקציות ברשימה")),
      ] : null,
      src.lines,
    ];
  }

  /* ---------- shell ---------- */
  // Phone version: shown on every screen until signed in.
  function connectCard() {
    const msg = h("p", { class: "note", role: "alert" });
    return h("section", { class: "card stack" },
      h("h2", null, "התחברות ל-Google"),
      h("p", { class: "note" }, "כדי לטעון נתונים עדכניים מהדרייב. הגישה היא לקריאה בלבד."),
      h("button", { type: "button", class: "btn primary", onclick: () => drive.connect().then(() => load(true), () => { msg.textContent = "ההתחברות לא הושלמה. נסה שוב."; }) }, "התחברות עם Google"),
      msg);
  }

  const RENDERERS = { attention: viewAttention, expenses: viewExpenses, savings: viewSavings, reminders: viewReminders, mail: viewMail, trackings: viewTrackings, library: viewLibrary };
  const currentView = () => (Object.prototype.hasOwnProperty.call(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "attention");

  function render() {
    const view = currentView();
    $title.textContent = VIEWS[view];
    document.title = `${VIEWS[view]} | הדשבורד של ג׳קי`;
    document.querySelectorAll(".tabs a").forEach(a => {
      if (a.dataset.view === (view === "expenses" || view === "savings" ? "money" : view)) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    state.view = view;
    if (!state.loaded || !DashLock.isOpen()) return;
    const root = document.createDocumentFragment();
    try {
      const signedOut = drive && !drive.connected();
      if (signedOut) add(root, [connectCard()]);
      // With no saved copy at all there is nothing to draw yet.
      if (!signedOut || Object.values(state.src).some(x => x.data)) add(root, [RENDERERS[view]()]);
    } catch (e) {
      console.error(e);
      add(root, [h("div", { class: "banner error", role: "alert" }, "המסך הזה לא הוצג בגלל מבנה לא צפוי באחד הקבצים. שאר המסכים ממשיכים לעבוד.")]);
    }
    $main.replaceChildren(root);
  }

  let toastTimer;
  function toast(text) {
    $toast.textContent = text;
    $toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove("show"), 5000);
  }

  const themeButton = document.getElementById("theme");
  function syncTheme() {
    const dark = document.documentElement.dataset.theme === "dark";
    themeButton.setAttribute("aria-label", dark ? "מעבר למצב יום" : "מעבר למצב לילה");
    document.querySelector('meta[name="theme-color"]').content = dark ? "#21242F" : "#E9EDF5";
  }
  themeButton.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    const apply = () => { document.documentElement.dataset.theme = next; syncTheme(); };
    try { localStorage.setItem("dash.theme", next); } catch (e) { /* not remembered */ }
    if (document.startViewTransition && !reduceMotion()) document.startViewTransition(apply);
    else apply();
  });
  syncTheme();

  document.getElementById("refresh").addEventListener("click", () => load(true));
  document.getElementById("skip").addEventListener("click", ev => { ev.preventDefault(); $main.focus(); });
  window.addEventListener("hashchange", () => {
    const money = v => v === "expenses" || v === "savings";
    const within = money(state.view) && money(currentView());
    render();
    if (!DashLock.isOpen()) return;
    window.scrollTo(0, 0);
    const tab = within && $main.querySelector('.segments [aria-current="page"]');
    (tab || $title).focus({ preventScroll: true });
  });
  // lock.js registers its own visibility listener first, so a long absence locks before anything reloads.
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(false); });
  // Picks up new data, a new day, or a missed scheduled update while the page stays open.
  setInterval(() => load(false), 5 * 60 * 1000);

  // Removes every trace of the data from the page and from memory.
  function forget() {
    state.src = {};
    state.loaded = false;
    state.signature = "";
    state.month = null;
    state.open.clear();
    window.appData = null;
    if (drive) drive.forget();
    $main.replaceChildren();
    clearTimeout(toastTimer);
    $toast.textContent = "";
    $toast.classList.remove("show");
  }

  render();
  DashLock.start({
    onUnlock: () => { $main.replaceChildren(h("p", { class: "loading", role: "status" }, "טוען נתונים…")); (drive ? drive.restore() : Promise.resolve()).then(() => load(false)); },
    onLock: forget,
  });
})();
