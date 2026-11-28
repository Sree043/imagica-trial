// Imagica Quotes — "Build your own quote" page for couples (quote.html).
// Uses the rates the team published (rates.json); the couple's draft is kept in this browser.

const DRAFT_KEY = "imagica-client-draft";

document.addEventListener("alpine:init", () => {
  Alpine.data("clientQuote", () => ({
    ready: false,
    step: "build",          // "build" → "done"
    catalog: [],
    settings: {},
    q: null,
    newEventName: "Wedding",
    errors: {},

    SIDES: IQ.SIDES,
    EVENT_NAMES: IQ.EVENT_NAMES,
    WEDDING_TYPES: IQ.WEDDING_TYPES,
    inr: IQ.inr,
    shortDay: IQ.shortDay,

    async init() {
      const DEF = window.IMAGICA_DEFAULTS;
      const pub = await IQ.loadPublished();
      this.catalog = pub ? pub.catalog : IQ.clone(DEF.catalog);
      this.settings = Object.assign(IQ.clone(DEF.settings), pub ? pub.settings : {});

      let draft = null;
      try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { /* ignore */ }
      this.q = draft && Array.isArray(draft.events) ? this.refreshPrices(draft) : this.blankQuote();
      this.ready = true;
      this.$watch("q", () => this.save(), { deep: true });
    },

    blankQuote() {
      return {
        number: "WEB-" + String(Math.floor(1000 + Math.random() * 9000)),
        createdAt: new Date().toISOString(),
        clientName: "", phone: "", weddingType: "Hindu Wedding", notes: "",
        events: [],
        extras: [...IQ.standardItems(this.catalog, "deliverable"), ...IQ.standardItems(this.catalog, "addon")],
      };
    },

    // A saved draft always uses today's published prices.
    refreshPrices(draft) {
      const byId = new Map(this.catalog.map((s) => [s.id, s]));
      const fix = (items) => (items || []).filter((i) => byId.has(i.serviceID)).map((i) => {
        const s = byId.get(i.serviceID);
        return Object.assign(i, { name: s.name, detail: s.detail || "", unitPrice: Number(s.price) || 0 });
      });
      draft.events.forEach((e) => (e.items = fix(e.items)));
      draft.extras = fix(draft.extras);
      return draft;
    },

    save() {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(this.q)); } catch (e) { /* ignore */ }
    },

    // ---------- Items ----------
    services(category) {
      return this.catalog.filter((s) => s.category === category);
    },
    qty(items, s) {
      const i = items.find((x) => x.serviceID === s.id);
      return i ? i.quantity : 0;
    },
    setQty(items, s, n) {
      n = Math.max(0, Math.min(20, Math.round(n) || 0));
      const index = items.findIndex((i) => i.serviceID === s.id);
      if (index >= 0) {
        if (n === 0) items.splice(index, 1);
        else items[index].quantity = n;
      } else if (n > 0) {
        items.push(IQ.itemFrom(s, n));
        const order = new Map(this.catalog.map((c, k) => [c.id, k]));
        items.sort((a, b) => order.get(a.serviceID) - order.get(b.serviceID));
      }
    },

    // ---------- Events ----------
    multiplier(side) {
      return side === "Both sides" ? 2 : 1;
    },
    crewKey(items) {
      return items.filter((i) => this.services("coverage").some((s) => s.id === i.serviceID))
        .map((i) => `${i.serviceID}:${i.quantity}`).sort().join("|");
    },
    standardCrew(side) {
      return IQ.standardItems(this.catalog, "coverage", this.multiplier(side));
    },
    changeSide(ev, side) {
      const untouched = this.crewKey(ev.items) === this.crewKey(this.standardCrew(ev.side));
      ev.side = side;
      if (untouched) {
        const ids = new Set(this.services("coverage").map((s) => s.id));
        ev.items = [...this.standardCrew(side), ...ev.items.filter((i) => !ids.has(i.serviceID))];
      }
    },
    addEvent(name) {
      const last = this.q.events[this.q.events.length - 1];
      const side = last ? last.side : "Both sides";
      const date = last && last.date ? IQ.addDays(last.date, 1) : "";
      this.q.events.forEach((e) => (e.open = false));
      this.q.events.push({ id: IQ.uid(), name: name || "Event", date, venue: "", side, items: this.standardCrew(side), open: true });
      delete this.errors.events;
    },
    removeEvent(ev) {
      if (!confirm(`Remove ${ev.name || "this event"}?`)) return;
      this.q.events = this.q.events.filter((e) => e.id !== ev.id);
    },
    crewSummary(ev) {
      const parts = ev.items.filter((i) => i.quantity > 0).map((i) => `${i.quantity} ${i.name}`);
      return parts.length ? parts.join(" · ") : "No crew selected yet";
    },

    // ---------- Totals & sending ----------
    fullQuote() {
      return Object.assign({}, this.q, { travel: 0, discount: 0, includeGST: false });
    },
    get total() {
      return this.q ? IQ.totals(this.fullQuote(), this.settings).grand : 0;
    },
    get firstName() {
      return (this.q.clientName || "").trim().split(/\s|&/)[0] || "";
    },

    validate() {
      const e = {};
      if (!this.q.clientName.trim()) e.name = "Please tell us your names.";
      if (IQ.waDigits(this.q.phone).length < 10) e.phone = "Please enter a WhatsApp number so we can reach you.";
      if (!this.q.events.length) e.events = "Add at least one event.";
      this.errors = e;
      return !Object.keys(e).length;
    },

    finish() {
      if (!this.validate()) {
        const first = document.querySelector(".error-text:not([style*='display: none'])");
        if (first) first.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      this.q.events.forEach((e) => (e.open = false));
      this.step = "done";
      window.scrollTo(0, 0);
    },

    proposalLink(fromHere) {
      const link = IQ.proposalURL(this.fullQuote(), this.settings);
      return fromHere ? link.replace("proposal.html#", "proposal.html?from=client#") : link;
    },

    whatsAppText() {
      const events = this.q.events.map((e) =>
        `• ${e.name}${e.date ? " — " + IQ.shortDay(e.date) : ""} (${e.side})${e.venue ? ", " + e.venue : ""}`);
      return [
        `Hi ${this.settings.name}! I built a quote on your website (${this.q.number}).`,
        "",
        `Name: ${this.q.clientName.trim()}`,
        `WhatsApp: ${this.q.phone.trim()}`,
        `Wedding: ${this.q.weddingType}`,
        "",
        "Events:",
        ...events,
        this.q.notes.trim() ? "\nNote: " + this.q.notes.trim() : "",
        "",
        `Estimated total: ${IQ.inr(this.total)}`,
        "",
        `My proposal: ${this.proposalLink(false)}`,
      ].join("\n").replace(/\n{3,}/g, "\n\n");
    },

    sendWhatsApp() {
      window.open(IQ.waLink(this.settings.phone1, this.whatsAppText()), "_blank");
    },

    startOver() {
      if (!confirm("Clear this quote and start again?")) return;
      this.q = this.blankQuote();
      this.errors = {};
      this.step = "build";
      window.scrollTo(0, 0);
    },
  }));
});
