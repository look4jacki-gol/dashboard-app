// Screen lock for phones. The code is chosen by the user; only a salt and a derived check value are stored.
// The AES key lives in memory only and is used to encrypt the local copy of the data.
(function () {
  "use strict";

  const VAULT = "dash.lock";
  const FAILS = "dash.lock.fail";
  const CACHE = "dash.cache.";
  const ITERATIONS = 600000;
  const MIN_DIGITS = 6;
  const AWAY_LIMIT_MS = 3 * 60 * 1000;
  // Lets a page reload stay open: when this tab was last seen (sessionStorage) and the key (IndexedDB, not exportable).
  const SEEN = "dash.seen";
  const FREE_TRIES = 3;
  const MAX_WAIT_S = 15 * 60;

  const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const remove = k => { try { localStorage.removeItem(k); } catch (e) { /* blocked */ } };
  const phone = () => matchMedia("(pointer: coarse)").matches;
  // Once a code exists it is always asked, whatever the pointer reports.
  const required = () => phone() || !!read(VAULT);

  let key = null;
  let unlocked = false;
  let session = 0;
  let hiddenAt = null;
  let hooks = { onUnlock() {}, onLock() {} };
  const root = document.getElementById("lock");

  const b64 = buf => { let s = ""; new Uint8Array(buf).forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
  const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const utf8 = s => new TextEncoder().encode(s);

  async function derive(code, salt, iterations) {
    const base = await crypto.subtle.importKey("raw", utf8(code), "PBKDF2", false, ["deriveBits"]);
    const master = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 256);
    const hkdf = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits", "deriveKey"]);
    const params = info => ({ name: "HKDF", hash: "SHA-256", salt, info: utf8(info) });
    const check = b64(await crypto.subtle.deriveBits(params("check"), hkdf, 256));
    const aes = await crypto.subtle.deriveKey(params("cache"), hkdf, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return { check, aes };
  }

  function dropCopies() {
    try { Object.keys(localStorage).filter(k => k.startsWith(CACHE)).forEach(remove); } catch (e) { /* blocked */ }
  }
  // A phone must never keep a readable copy.
  function dropPlainCopies() {
    try {
      Object.keys(localStorage).filter(k => k.startsWith(CACHE)).forEach(k => { const v = read(k); if (!v || !v.iv) remove(k); });
    } catch (e) { /* blocked */ }
  }

  async function saveCopy(name, text) {
    const savedAt = new Date().toISOString();
    try {
      if (!required()) write(CACHE + name, { savedAt, text });
      else if (key) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, utf8(text));
        write(CACHE + name, { savedAt, iv: b64(iv), ct: b64(ct) });
      }
    } catch (e) { remove(CACHE + name); }
  }

  async function readCopy(name) {
    const c = read(CACHE + name);
    if (!c) return null;
    try {
      if (!c.iv) return required() ? null : { text: c.text, savedAt: c.savedAt };
      if (!key) return null;
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(c.iv) }, key, bytes(c.ct));
      return { text: new TextDecoder().decode(plain), savedAt: c.savedAt };
    } catch (e) { return null; }
  }

  /* ---------- staying open across a reload ---------- */
  function keyStore(mode, action) {
    return new Promise(resolve => {
      try {
        const open = indexedDB.open("dash", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("key");
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("key", mode);
          const req = action(tx.objectStore("key"));
          tx.oncomplete = () => { db.close(); resolve(req.result || null); };
          tx.onerror = tx.onabort = () => { db.close(); resolve(null); };
        };
      } catch (e) { resolve(null); }
    });
  }
  const markSeen = () => { try { if (unlocked && key) sessionStorage.setItem(SEEN, String(Date.now())); } catch (e) { /* asks again */ } };
  function forgetKept() {
    try { sessionStorage.removeItem(SEEN); } catch (e) { /* blocked */ }
    keyStore("readwrite", s => s.delete("current"));
  }
  const keepKey = salt => keyStore("readwrite", s => s.put({ key, salt }, "current"));
  // Same tab, and away for less than the limit.
  async function keptKey() {
    let seen = 0;
    try { seen = Number(sessionStorage.getItem(SEEN)); } catch (e) { return null; }
    const vault = read(VAULT);
    if (!vault || !seen || Date.now() - seen >= AWAY_LIMIT_MS) return null;
    const kept = await keyStore("readonly", s => s.get("current"));
    return kept && kept.salt === vault.salt ? kept.key : null;
  }

  /* ---------- lock screen ---------- */
  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const k in attrs || {}) node.setAttribute(k, attrs[k]);
    node.append(...kids);
    return node;
  }

  const codeField = (id, label, autocomplete) => {
    const input = el("input", { id, type: "password", inputmode: "numeric", autocomplete, maxlength: "12", dir: "ltr", "aria-describedby": "lock-msg" });
    return { input, wrap: el("div", { class: "field" }, el("label", { for: id }, label), input) };
  };

  function show(screen) {
    const card = screen.classList.contains("lock-card") ? screen : null;
    if (card && !card.querySelector(".emblem")) card.prepend(el("img", { src: "icon.svg", alt: "", class: "emblem" }));
    document.body.classList.add("locked");
    root.hidden = false;
    root.replaceChildren(screen);
    const first = root.querySelector("input, button");
    if (first) first.focus();
  }

  function open() {
    unlocked = true;
    root.replaceChildren();
    root.hidden = true;
    document.body.classList.remove("locked");
    hooks.onUnlock();
  }

  function waitSeconds() {
    const f = read(FAILS);
    return f && f.until ? Math.max(0, Math.ceil((f.until - Date.now()) / 1000)) : 0;
  }

  function form(title, intro, fields, submitLabel, onSubmit, extra) {
    const msg = el("p", { id: "lock-msg", class: "lock-msg", role: "alert" });
    const submit = el("button", { type: "submit", class: "btn primary" }, submitLabel);
    const f = el("form", { class: "card lock-card", novalidate: "" },
      el("h2", {}, title), el("p", { class: "note" }, intro), ...fields.map(x => x.wrap), msg, submit);
    if (extra) f.append(extra);
    f.addEventListener("submit", async ev => {
      ev.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      msg.textContent = "בודק…";
      try { await onSubmit(msg); }
      catch (e) { msg.textContent = "הפעולה לא הצליחה. נסה שוב."; }
      submit.disabled = false;
    });
    return f;
  }

  function setupScreen() {
    const a = codeField("code-new", `קוד חדש, לפחות ${MIN_DIGITS} ספרות`, "new-password");
    const b = codeField("code-again", "שוב את אותו קוד", "new-password");
    show(form("בחירת קוד כניסה", "הקוד נשמר רק במכשיר הזה. הנתונים יוצגו אחרי שתבחר קוד.", [a, b], "שמירת הקוד", async msg => {
      const code = a.input.value;
      if (!new RegExp(`^\\d{${MIN_DIGITS},12}$`).test(code)) { msg.textContent = `הקוד צריך להיות ${MIN_DIGITS} עד 12 ספרות.`; a.input.focus(); return; }
      if (code !== b.input.value) { msg.textContent = "שני הקודים לא זהים."; b.input.value = ""; b.input.focus(); return; }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const d = await derive(code, salt, ITERATIONS);
      dropCopies();
      try { write(VAULT, { salt: b64(salt), check: d.check, iterations: ITERATIONS }); }
      catch (e) { msg.textContent = "הדפדפן לא מאפשר לשמור במכשיר, ולכן אי אפשר להגדיר קוד."; return; }
      remove(FAILS);
      key = d.aes;
      keepKey(b64(salt));
      open();
    }));
  }

  function unlockScreen() {
    const a = codeField("code", "קוד כניסה", "current-password");
    const forgot = el("button", { type: "button", class: "link" }, "שכחתי קוד");
    forgot.addEventListener("click", forgotScreen);
    let timer = null;
    const countdown = msg => {
      clearInterval(timer);
      const tick = () => {
        const s = waitSeconds();
        msg.textContent = s ? `קוד שגוי. אפשר לנסות שוב בעוד ${s} שניות.` : "אפשר לנסות שוב.";
        if (!s || !msg.isConnected) clearInterval(timer);
      };
      tick();
      timer = setInterval(tick, 1000);
    };
    const screen = form("הדשבורד נעול", "הקלד את הקוד שבחרת.", [a], "כניסה", async msg => {
      if (waitSeconds()) { countdown(msg); return; }
      const vault = read(VAULT);
      if (!vault) { setupScreen(); return; }
      // The attempt is counted before checking, so closing the page does not reset the delay.
      const count = ((read(FAILS) || {}).count || 0) + 1;
      const wait = count >= FREE_TRIES ? Math.min(MAX_WAIT_S, 5 * Math.pow(2, count - FREE_TRIES)) : 0;
      write(FAILS, { count, until: wait ? Date.now() + wait * 1000 : 0 });
      const d = await derive(a.input.value, bytes(vault.salt), vault.iterations);
      a.input.value = "";
      if (d.check !== vault.check) {
        if (wait) countdown(msg);
        else msg.textContent = "קוד שגוי.";
        a.input.focus();
        return;
      }
      remove(FAILS);
      key = d.aes;
      keepKey(vault.salt);
      open();
    }, forgot);
    show(screen);
    if (waitSeconds()) countdown(screen.querySelector(".lock-msg"));
  }

  function forgotScreen() {
    const yes = el("button", { type: "button", class: "btn primary" }, "מחיקת הקוד והעותק המקומי");
    const no = el("button", { type: "button", class: "btn" }, "חזרה");
    yes.addEventListener("click", () => { remove(VAULT); remove(FAILS); dropCopies(); forgetKept(); key = null; setupScreen(); });
    no.addEventListener("click", unlockScreen);
    show(el("div", { class: "card lock-card" },
      el("h2", {}, "איפוס הקוד"),
      el("p", {}, "הקוד והעותק של הנתונים שנשמר במכשיר יימחקו, ותבחר קוד חדש. הקבצים המקוריים לא משתנים."),
      yes, no));
    no.focus();
  }

  function present() {
    if (!window.crypto || !crypto.subtle) {
      show(el("div", { class: "card lock-card" }, el("h2", {}, "אי אפשר להפעיל נעילה"),
        el("p", {}, "החיבור לא מאובטח, ולכן הנתונים לא יוצגו בטלפון. צריך לפתוח בכתובת https.")));
      return;
    }
    if (read(VAULT)) unlockScreen();
    else setupScreen();
  }

  function lock() {
    if (!unlocked) return;
    unlocked = false;
    key = null;
    session += 1;
    forgetKept();
    hooks.onLock();
    present();
  }

  function checkAway() {
    if (hiddenAt !== null && Date.now() - hiddenAt >= AWAY_LIMIT_MS && required()) lock();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      markSeen();
      // Keeps the data out of the app switcher preview.
      if (required()) document.body.classList.add("covered");
    } else {
      checkAway();
      hiddenAt = null;
      document.body.classList.remove("covered");
    }
  });

  // A reload while the page is on screen. A hidden page was already stamped when it was hidden.
  window.addEventListener("pagehide", () => { if (!document.hidden) markSeen(); });

  window.DashLock = {
    start(h) {
      hooks = h;
      if (!required()) { unlocked = true; hooks.onUnlock(); return; }
      dropPlainCopies();
      keptKey().then(kept => {
        if (!kept) { forgetKept(); present(); return; }
        key = kept;
        open();
      });
    },
    isOpen: () => unlocked,
    session: () => session,
    checkAway,
    saveCopy,
    readCopy,
  };
})();
