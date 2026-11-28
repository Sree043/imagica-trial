// Imagica Quotes — quote builder (index.html). Data is saved in this browser (localStorage).

const STORAGE_KEY = "imagica-quotes-v1";
const DEF = window.IMAGICA_DEFAULTS;

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      // Older default terms had extra lines the team asked to remove; upgrade them if untouched.
      if (d.settings && /Travel and stay outside our base location/.test(d.settings.terms || "") &&
          /Raw footage is not included/.test(d.settings.terms || "")) {
        d.settings.terms = DEF.settings.terms;
      }
      return {
        quotes: Array.isArray(d.quotes) ? d.quotes : [],
        catalog: Array.isArray(d.catalog) && d.catalog.length ? d.catalog : IQ.clone(DEF.catalog),
        settings: Object.assign(IQ.clone(DEF.settings), d.settings || {}),
      };
    }
  } catch (e) {
    console.warn("Could not read saved data", e);
  }
  return { quotes: [], catalog: IQ.clone(DEF.catalog), settings: IQ.clone(DEF.settings) };
}

// ---------- Team login (username + password) ----------
// IMAGICA_USERS in config.js holds each member's username and a salted PBKDF2 hash of their
// password (never the password itself). Manage it with: python3 tools/manage-users.py
const USERS = Array.isArray(window.IMAGICA_USERS) ? window.IMAGICA_USERS : [];
const SESSION_KEY = "imagica-user-session";
const RETURN_KEY = "imagica-return";
const TOKEN_KEY = "imagica-github-token";      // kept on this device only, never in backups
// The GitHub repo that hosts this site: worked out from a github.io address, or set IMAGICA_REPO in config.js.
const REPO = window.IMAGICA_REPO || (() => {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split("/").filter(Boolean)[0];
  return m && repo && !repo.includes(".") ? `${m[1]}/${repo}` : "Sree043/imagica-quotes";
})();

// Where rates.json sits inside that repo (e.g. "quote/rates.json" when the tool lives in a subfolder).
const RATES_PATH = window.IMAGICA_RATES_PATH || "rates.json";

// Unicode-safe base64 for the GitHub contents API.
const toBase64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
};
const normUser = (name) => String(name || "").trim().toLowerCase();
const findUser = (name) => USERS.find((u) => normUser(u.user) === normUser(name));

async function derivePassword(password, user) {
  const bytes = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: bytes(user.salt), iterations: user.iterations || 210000, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Returns the signed-in username, or "" if nobody is signed in on this device.
function sessionUser() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      const s = JSON.parse(store.getItem(SESSION_KEY) || "null");
      const u = s && findUser(s.user);
      if (u && s.hash === u.hash && (!s.expires || s.expires > Date.now())) return u.name || u.user;
    } catch (e) { /* ignore */ }
  }
  return "";
}

document.addEventListener("alpine:init", () => {
  Alpine.data("quoteApp", () => ({
    tab: "quotes",
    search: "",
    quotes: [],
    catalog: [],
    settings: {},
    editingId: null,
    editingService: null,
    newEventName: "Wedding",
    galleryText: "",
    // website (published) rates
    published: null,          // what's currently on the website
    publishing: false,
    githubToken: (() => { try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } })(),
    showTokenHelp: false,
    repoName: REPO.split("/")[1],
    toastText: "",
    toastTimer: null,

    // lock screen
    currentUser: sessionUser(),
    locked: !sessionUser(),
    userInput: (() => { try { return localStorage.getItem("imagica-last-user") || ""; } catch { return ""; } })(),
    passInput: "",
    noAccounts: USERS.length === 0,
    loginError: "",
    remember: true,
    checking: false,

    // constants for templates
    SIDES: IQ.SIDES,
    CATEGORIES: IQ.CATEGORIES,
    EVENT_NAMES: IQ.EVENT_NAMES,
    WEDDING_TYPES: IQ.WEDDING_TYPES,
    STATUSES: ["Draft", "Sent", "Booked", "Lost"],
    inr: IQ.inr,
    shortDay: IQ.shortDay,
    longDay: IQ.longDay,

    init() {
      const d = loadData();
      this.quotes = d.quotes;
      this.catalog = d.catalog;
      this.settings = d.settings;
      this.galleryText = (this.settings.galleryPhotos || []).join("\n");
      // Coming back from Preview: reopen the quote that was being edited.
      const back = sessionStorage.getItem(RETURN_KEY);
      if (back) {
        sessionStorage.removeItem(RETURN_KEY);
        if (this.quotes.some((q) => q.id === back)) this.editingId = back;
      }
      this.syncPublished();
    },

    // ---------- Website rates ----------

    // Load the rates published on the website, unless this device has unpublished edits.
    async syncPublished() {
      const pub = await IQ.loadPublished();
      this.published = pub;
      if (!pub) return;
      // First sync on a device that already had its own price list: never overwrite it silently.
      if (!this.settings.ratesSyncedAt && localStorage.getItem(STORAGE_KEY) &&
          JSON.stringify(this.catalog) !== JSON.stringify(IQ.clone(DEF.catalog)) &&
          JSON.stringify(this.catalog) !== JSON.stringify(pub.catalog)) {
        this.settings.ratesDirty = true;
        this.persist();
      }
      const newer = (pub.updatedAt || 0) > (this.settings.ratesSyncedAt || 0);
      if (newer && !this.settings.ratesDirty) {
        this.applyPublished(pub);
        if (this.settings.ratesSyncedAt) this.toast("Latest rates loaded from the website");
        this.settings.ratesSyncedAt = pub.updatedAt;
        this.persist();
      }
    },

    applyPublished(pub) {
      this.catalog = IQ.clone(pub.catalog);
      Object.assign(this.settings, IQ.clone(pub.settings || {}));
      this.galleryText = (this.settings.galleryPhotos || []).join("\n");
    },

    get websiteBehind() {
      return !!(this.published && (this.published.updatedAt || 0) > (this.settings.ratesSyncedAt || 0));
    },

    loadWebsiteRates() {
      if (!this.published) return;
      if (!confirm("Replace the price list and business details on this device with the ones on the website? Your quotes are not affected.")) return;
      this.applyPublished(this.published);
      this.settings.ratesSyncedAt = this.published.updatedAt;
      this.settings.ratesDirty = false;
      this.persist();
      this.toast("Website rates loaded");
    },

    markRatesDirty() {
      if (!this.settings.ratesDirty) this.settings.ratesDirty = true;
    },

    saveToken() {
      try { localStorage.setItem(TOKEN_KEY, this.githubToken.trim()); } catch (e) { /* ignore */ }
    },

    forgetToken() {
      this.githubToken = "";
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
      this.toast("Access key removed from this device");
    },

    async publishRates() {
      const token = this.githubToken.trim();
      if (!token) { this.showTokenHelp = true; return; }
      if (!confirm("Publish this price list and business details to the website? New client quotes and every team device will use them.")) return;
      this.publishing = true;
      const api = `https://api.github.com/repos/${REPO}/contents/${RATES_PATH}`;
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
      try {
        let sha;
        const cur = await fetch(api + "?ref=main&t=" + Date.now(), { headers, cache: "no-store" });
        if (cur.ok) sha = (await cur.json()).sha;
        else if (cur.status !== 404) throw new Error(cur.status);
        const updatedAt = Date.now();
        const body = { updatedAt, catalog: this.catalog, settings: IQ.publicSettings(this.settings) };
        const res = await fetch(api, {
          method: "PUT", headers,
          body: JSON.stringify({
            message: "Update rates from the quote builder", branch: "main", sha,
            content: toBase64(JSON.stringify(body, null, 2) + "\n"),
          }),
        });
        if (!res.ok) throw new Error(res.status);
        this.published = body;
        this.settings.ratesSyncedAt = updatedAt;
        this.settings.ratesDirty = false;
        this.persist();
        this.toast("Published! Live on the website in about a minute");
      } catch (e) {
        const code = String(e.message);
        alert(code === "401" || code === "403" || code === "404"
          ? `GitHub didn't accept the access key. Check that it's correct, not expired, and has 'Contents: Read and write' for the ${REPO} repository.`
          : "Couldn't publish right now. Check your internet connection and try again.");
      } finally {
        this.publishing = false;
      }
    },

    async login() {
      if (!this.userInput.trim() || !this.passInput || this.checking) return;
      this.checking = true;
      this.loginError = "";
      try {
        const user = findUser(this.userInput);
        // Always do the slow hash, so a wrong username takes as long as a wrong password.
        const hash = await derivePassword(this.passInput, user || { salt: "00".repeat(16) });
        if (user && hash === user.hash) {
          const session = JSON.stringify({ user: user.user, hash, expires: Date.now() + 30 * 24 * 3600 * 1000 });
          (this.remember ? localStorage : sessionStorage).setItem(SESSION_KEY, session);
          try { localStorage.setItem("imagica-last-user", user.user); } catch (e) { /* ignore */ }
          this.currentUser = user.name || user.user;
          this.locked = false;
          this.passInput = "";
        } else {
          await new Promise((r) => setTimeout(r, 600));
          this.loginError = "That username or password isn't right. Please try again.";
          this.passInput = "";
        }
      } catch (e) {
        this.loginError = "Login needs a secure (https) connection.";
      }
      this.checking = false;
    },

    lockApp() {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      this.currentUser = "";
      this.editingId = null;
      this.tab = "quotes";
      this.locked = true;
      window.scrollTo(0, 0);
    },

    persist() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ quotes: this.quotes, catalog: this.catalog, settings: this.settings }));
      } catch (e) {
        this.toast("Couldn't save on this device");
      }
    },

    toast(text) {
      this.toastText = text;
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => (this.toastText = ""), 2200);
    },

    // ---------- Quotes ----------

    get current() {
      return this.quotes.find((q) => q.id === this.editingId) || null;
    },

    get filteredQuotes() {
      const s = this.search.trim().toLowerCase();
      if (!s) return this.quotes;
      return this.quotes.filter((q) =>
        [q.clientName, q.number, q.phone].some((v) => String(v || "").toLowerCase().includes(s)));
    },

    totals(q) {
      return IQ.totals(q, this.settings);
    },

    numberFor(n) {
      return `IMG-${new Date().getFullYear()}-${String(n).padStart(3, "0")}`;
    },

    firstDate(q) {
      const dates = (q.events || []).map((e) => e.date).filter(Boolean).sort();
      return dates.length ? IQ.shortDay(dates[0]) : "";
    },

    newQuote() {
      const q = {
        id: IQ.uid(),
        number: this.numberFor(this.settings.nextQuoteNumber),
        createdAt: new Date().toISOString(),
        clientName: "", phone: "", email: "",
        weddingType: "Hindu Wedding",
        status: "Draft",
        events: [],
        extras: [...this.standardItems("deliverable"), ...this.standardItems("addon")],
        travel: 0, discount: 0, includeGST: false, notes: "",
      };
      this.settings.nextQuoteNumber++;
      this.quotes.unshift(q);
      this.editingId = q.id;
      this.persist();
      window.scrollTo(0, 0);
    },

    openQuote(q) {
      this.editingId = q.id;
      window.scrollTo(0, 0);
    },

    closeEditor() {
      const q = this.current;
      // Throw away a brand-new quote that was never filled in.
      if (q && !q.clientName && !q.phone && q.events.length === 0) {
        this.quotes = this.quotes.filter((x) => x.id !== q.id);
        if (q.number === this.numberFor(this.settings.nextQuoteNumber - 1)) this.settings.nextQuoteNumber--;
      }
      this.editingId = null;
      this.persist();
      window.scrollTo(0, 0);
    },

    duplicateQuote(q) {
      const copy = IQ.clone(q);
      copy.id = IQ.uid();
      copy.number = this.numberFor(this.settings.nextQuoteNumber++);
      copy.createdAt = new Date().toISOString();
      copy.status = "Draft";
      this.quotes.unshift(copy);
      this.persist();
      this.openQuote(copy);
      this.toast("Duplicated as " + copy.number);
    },

    deleteQuote(q) {
      if (!confirm(`Delete quote ${q.number}${q.clientName ? " for " + q.clientName : ""}? This can't be undone.`)) return;
      this.quotes = this.quotes.filter((x) => x.id !== q.id);
      if (this.editingId === q.id) this.editingId = null;
      this.persist();
    },

    // ---------- Items & counters ----------

    servicesIn(category) {
      return this.catalog.filter((s) => s.category === category);
    },

    itemFrom(service, quantity) {
      return IQ.itemFrom(service, quantity);
    },

    findItem(items, serviceID) {
      return items.find((i) => i.serviceID === serviceID);
    },

    qty(items, service) {
      const item = this.findItem(items, service.id);
      return item ? item.quantity : 0;
    },

    setQty(items, service, n) {
      n = Math.max(0, Math.min(50, Math.round(n) || 0));
      const index = items.findIndex((i) => i.serviceID === service.id);
      if (index >= 0) {
        if (n === 0) items.splice(index, 1);
        else items[index].quantity = n;
      } else if (n > 0) {
        items.push(this.itemFrom(service, n));
        this.sortItems(items);
      }
      this.persist();
    },

    setPrice(items, serviceID, value) {
      const item = this.findItem(items, serviceID);
      if (item) item.unitPrice = Number(value) || 0;
    },

    sortItems(items) {
      const order = new Map(this.catalog.map((s, i) => [s.id, i]));
      const rank = (i) => (order.has(i.serviceID) ? order.get(i.serviceID) : 1e9);
      items.sort((a, b) => rank(a) - rank(b));
    },

    standardItems(category, multiplier = 1) {
      return IQ.standardItems(this.catalog, category, multiplier);
    },

    customItems(items, categories) {
      const ids = new Set(this.catalog.filter((s) => categories.includes(s.category)).map((s) => s.id));
      return items.filter((i) => !i.serviceID || !ids.has(i.serviceID));
    },

    addCustom(items) {
      items.push({ id: IQ.uid(), serviceID: null, name: "", detail: "", unitPrice: 0, quantity: 1 });
      this.persist();
    },

    removeItem(items, item) {
      const index = items.findIndex((i) => i.id === item.id);
      if (index >= 0) items.splice(index, 1);
      this.persist();
    },

    // ---------- Events ----------

    multiplier(side) {
      return side === "Both sides" ? 2 : 1;
    },

    coverageIDs() {
      return new Set(this.servicesIn("coverage").map((s) => s.id));
    },

    crewKey(items) {
      const ids = this.coverageIDs();
      return items.filter((i) => ids.has(i.serviceID)).map((i) => `${i.serviceID}:${i.quantity}`).sort().join("|");
    },

    applyStandardCrew(ev, side) {
      const ids = this.coverageIDs();
      const keep = ev.items.filter((i) => !i.serviceID || !ids.has(i.serviceID));
      ev.items.splice(0, ev.items.length, ...this.standardItems("coverage", this.multiplier(side)), ...keep);
      this.persist();
    },

    // Changing the side re-applies the standard crew only if the crew wasn't edited by hand.
    changeSide(ev, newSide) {
      const untouched = this.crewKey(ev.items) === this.crewKey(this.standardItems("coverage", this.multiplier(ev.side)));
      ev.side = newSide;
      if (untouched) this.applyStandardCrew(ev, newSide);
      this.persist();
    },

    addEvent() {
      const q = this.current;
      const last = q.events[q.events.length - 1];
      const side = last ? last.side : "Both sides";
      const date = last ? IQ.addDays(last.date, 1) : IQ.addDays(IQ.toDayString(new Date()), 30);
      q.events.forEach((e) => (e.open = false));
      q.events.push({
        id: IQ.uid(), name: this.newEventName || "Event", date, venue: "", side,
        items: this.standardItems("coverage", this.multiplier(side)), open: true,
      });
      this.persist();
    },

    removeEvent(ev) {
      if (!confirm(`Remove ${ev.name || "this event"} from the quote?`)) return;
      const q = this.current;
      q.events.splice(q.events.findIndex((e) => e.id === ev.id), 1);
      this.persist();
    },

    moveEvent(ev, direction) {
      const list = this.current.events;
      const i = list.findIndex((e) => e.id === ev.id);
      const j = i + direction;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      this.persist();
    },

    crewSummary(ev) {
      const parts = ev.items.filter((i) => i.quantity > 0).map((i) => `${i.quantity} ${i.name || "item"}`);
      return parts.length ? parts.join(" · ") : "No crew selected";
    },

    resetDeliverables() {
      const q = this.current;
      const ids = new Set(this.servicesIn("deliverable").map((s) => s.id));
      const keep = q.extras.filter((i) => !i.serviceID || !ids.has(i.serviceID));
      const next = [...keep, ...this.standardItems("deliverable")];
      this.sortItems(next);
      q.extras.splice(0, q.extras.length, ...next);
      this.persist();
    },

    // ---------- Sharing ----------

    proposalLink() {
      return IQ.proposalURL(this.current, this.settings);
    },

    openProposal() {
      this.persist();
      // Open in the same window (works inside the home-screen app too); the
      // preview shows a "Back to quote" button that returns here.
      sessionStorage.setItem(RETURN_KEY, this.editingId);
      location.href = this.proposalLink().replace("proposal.html#", "proposal.html?preview=1#");
    },

    async copyLink() {
      const link = this.proposalLink();
      try {
        await navigator.clipboard.writeText(link);
        this.toast("Proposal link copied");
      } catch {
        prompt("Copy this proposal link:", link);
      }
    },

    whatsAppText(q) {
      const t = this.totals(q);
      const lines = [
        `Hi ${q.clientName || "there"}! 💍`,
        `Thank you for considering ${this.settings.name}. We've prepared a proposal especially for you:`,
        "",
        this.proposalLink(),
        "",
        `Total investment: ${IQ.inr(t.grand)}`,
        "",
        `Valid until ${IQ.longDay(IQ.validUntil(q, this.settings))}. Reply here with any questions — we'd love to tell your story.`,
      ];
      return lines.join("\n");
    },

    sendWhatsApp() {
      const q = this.current;
      if (q.status === "Draft") q.status = "Sent";
      this.persist();
      window.open(IQ.waLink(q.phone, this.whatsAppText(q)), "_blank");
    },

    // ---------- Price list ----------

    addService(category) {
      const s = { id: IQ.uid(), category, name: "New service", price: 0, standardQty: 0, detail: "" };
      this.catalog.push(s);
      this.editingService = s.id;
      this.markRatesDirty();
      this.persist();
    },

    deleteService(s) {
      if (!confirm(`Delete "${s.name}" from the price list? Existing quotes keep it.`)) return;
      this.catalog = this.catalog.filter((x) => x.id !== s.id);
      this.markRatesDirty();
      this.persist();
    },

    resetCatalog() {
      if (!confirm("Replace your price list with the sample prices? Saved quotes are not affected.")) return;
      this.catalog = IQ.clone(DEF.catalog);
      this.markRatesDirty();
      this.persist();
      this.toast("Price list reset");
    },

    standardHint(category) {
      return {
        coverage: "Crew a new event gets for ONE side (\"Both sides\" doubles it)",
        deliverable: "Included in every new quote",
        addon: "Added to every new quote (usually 0)",
      }[category];
    },

    // ---------- Settings ----------

    saveGallery() {
      this.settings.galleryPhotos = this.galleryText.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
      this.persist();
    },

    exportBackup() {
      const data = JSON.stringify({ quotes: this.quotes, catalog: this.catalog, settings: this.settings }, null, 2);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      a.download = `imagica-quotes-backup-${IQ.toDayString(new Date())}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    },

    importBackup(event) {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      file.text().then((text) => {
        try {
          const d = JSON.parse(text);
          if (!Array.isArray(d.quotes) || !Array.isArray(d.catalog)) throw new Error("Not a backup file");
          if (!confirm(`Replace everything on this device with the backup (${d.quotes.length} quotes)?`)) return;
          this.quotes = d.quotes;
          this.catalog = d.catalog;
          this.settings = Object.assign(IQ.clone(DEF.settings), d.settings || {});
          this.galleryText = (this.settings.galleryPhotos || []).join("\n");
          this.persist();
          this.toast("Backup restored");
        } catch (e) {
          alert("That file isn't an Imagica Quotes backup.");
        }
      });
    },
  }));
});
