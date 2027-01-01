// Phone version only: Google sign-in and read-only access to the data files in Drive.
// Only GET requests are made. The data is that of whoever signs in, so no data is built into this code.
(function () {
  "use strict";

  const CLIENT_ID = window.DASH_CLIENT_ID;
  const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
  const API = "https://www.googleapis.com/drive/v3/files";
  const FOLDER = "דשבורד ג׳קי";

  // Where each file lives. "root" = directly in My Drive, like the finance app expects.
  const FILES = {
    jacki: { name: "jacki-data.json", folder: FOLDER },
    finance: { name: "finance_data.json", folder: "root" },
    claude: { name: "claude-data.json", folder: FOLDER },
  };

  let token = null; // { access, exp }
  let account = ""; // address of the signed-in account, so Google can skip "choose an account"
  let client = null;
  let pending = null;
  let generation = 0; // bumped on lock, so a late sign-in answer is dropped

  const valid = () => !!token && token.exp > Date.now() + 60000;
  const onPhone = () => matchMedia("(pointer: coarse)").matches;

  const gis = new Promise(resolve => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = resolve;
    s.onerror = resolve;
    document.head.append(s);
  });

  function ready() {
    return !!(window.google && google.accounts && google.accounts.oauth2);
  }

  function makeClient() {
    if (client || !ready()) return client;
    client = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: resp => pending && pending(resp),
      error_callback: () => pending && pending({ error: "closed" }),
    });
    return client;
  }

  // Must be called straight from a tap, otherwise the browser blocks the Google window.
  function connect(options) {
    if (!makeClient()) return Promise.reject(new Error("google not loaded"));
    const started = generation;
    return new Promise((resolve, reject) => {
      pending = async resp => {
        pending = null;
        if (resp.error || started !== generation) return reject(new Error(resp.error || "locked"));
        token = { access: resp.access_token, exp: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
        // Kept only on a phone, where the copies are encrypted with the lock code.
        if (onPhone()) {
          await DashLock.saveCopy("token", JSON.stringify(token));
          await rememberAccount();
        }
        resolve();
      };
      client.requestAccessToken(account ? { ...options, login_hint: account } : options);
    });
  }

  async function rememberAccount() {
    try {
      const about = await (await get("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")).json();
      account = about.user.emailAddress || "";
      if (account) await DashLock.saveCopy("account", account);
    } catch (e) { /* Google will ask which account next time */ }
  }

  async function restore() {
    if (valid() || !onPhone()) return;
    const started = generation;
    try {
      const copy = await DashLock.readCopy("token");
      if (copy && started === generation) token = JSON.parse(copy.text);
    } catch (e) { /* sign in again */ }
  }

  // Sign-in lasts about an hour. The unlock tap is reused to get a new one, only if this phone signed in before.
  // prompt "" = no account chooser or consent screen when Google does not need one.
  async function renew() {
    if (valid() || !onPhone() || !(navigator.userActivation && navigator.userActivation.isActive)) return false;
    if (!(await DashLock.readCopy("token"))) return false;
    const saved = await DashLock.readCopy("account");
    if (saved) account = saved.text;
    await gis;
    await connect({ prompt: "" });
    return true;
  }

  async function get(url) {
    if (!valid()) throw new Error("auth");
    const res = await fetch(url, { cache: "no-store", headers: { Authorization: "Bearer " + token.access } });
    if (res.status === 401) { token = null; throw new Error("auth"); }
    if (!res.ok) throw new Error("Drive " + res.status);
    return res;
  }

  async function search(q) {
    const url = `${API}?q=${encodeURIComponent(q)}&orderBy=modifiedTime%20desc&pageSize=10&fields=files(id)`;
    return (await (await get(url)).json()).files || [];
  }

  const quote = s => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  async function read(key) {
    await restore();
    const file = FILES[key];
    let parent = file.folder;
    if (parent !== "root") {
      const folders = await search(`name='${quote(parent)}' and mimeType='application/vnd.google-apps.folder' and 'me' in owners and trashed=false`);
      if (!folders.length) throw new Error("folder not found");
      parent = folders[0].id;
    }
    const found = await search(`name='${quote(file.name)}' and '${parent}' in parents and trashed=false`);
    if (!found.length) throw new Error("file not found");
    return (await get(`${API}/${found[0].id}?alt=media`)).text();
  }

  window.DashDrive = {
    loading: gis,
    restore,
    renew,
    connect: () => connect(),
    read,
    connected: valid,
    forget() { token = null; account = ""; generation += 1; },
  };
})();
