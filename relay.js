// The sign-in relay: one static script, no server, no storage outside this browser. See README.md and, in the Saulora repository,
// docs/sign-in-relay.md (the design and the threat model).
//
// What it does. A maker (a car maker, a heat pump maker) sends a person back to ONE address after they signed in and approved:
// <this site>/signed-in?code=...&state=... The person's own Saulora runs at home, often on a private address the maker cannot be
// given. This page passes the browser on to that home:
//
//   /start#h=<the home's return address>&s=<state>&l=<language>
//        opened from the card in the person's own Saulora. The first time in a browser the page shows the home's address and asks
//        "Is this your Saulora?". Then it remembers, in this browser only, that sign-in <state> belongs to that home, and sends the
//        browser to the home (<h>?state=<state>), which sends it on to the maker's own page.
//   /signed-in?code=...&state=...
//        where the maker sends the browser back. The page looks <state> up and sends the browser to the home it was started from,
//        with code, state and error and nothing else. A state this browser did not start is passed on to nobody: the page then only
//        offers the address to copy into the card in Saulora by hand.
//
// What it must never do, and does not: ask any server anything (no fetch, no XMLHttpRequest, no beacon, no image, no font, no
// script from elsewhere), write a cookie, log, or send the browser to an address taken from the address it was opened with on the
// way back. The only address it ever navigates to is a home's return address that the person confirmed in this browser.
(function () {
  "use strict";
  var win = window, doc = document, loc = win.location;
  var KEY = "saulora-sign-in-relay-1";
  // Not rules of Saulora's, limits of this page. A started sign-in is kept 24 hours (the home keeps its own link that long,
  // saulora/transports/link_sign_in.py CODE_LINK_LIFETIME_S); at most 20 are kept and at most 10 homes, the oldest dropped first,
  // so that the storage cannot grow without end. Decided by: agent, 2026-12-22, not reviewed by Hugo.
  var KEPT_MS = 24 * 3600 * 1000, MAX_STARTED = 20, MAX_HOMES = 10, MAX_ADDRESS = 300, MAX_VALUE = 2000;
  var PASSED_ON = ["code", "state", "error"];        // all that a maker's redirect carries that Saulora uses (RFC 6749 4.1.2)

  var TEXT = {
    en: {
      title: "Saulora sign-in",
      going: "One moment…",
      ask_title: "Is this your Saulora?",
      ask_body: "You are signing in so that your Saulora can read your equipment. When you have signed in, this page sends you back to the address below. Say yes only if you opened this from your own Saulora just now.",
      yes: "Yes, this is my Saulora",
      no: "No",
      refused: "Nothing was sent anywhere. You can close this page.",
      bad_start: "This link is not complete. Open the card in Saulora again and press its button.",
      rescue_title: "One more step",
      rescue_body: "This browser does not know which Saulora this sign-in belongs to (it was started in another browser or app, or a long time ago). Copy the address below and paste it into the sign-in card in Saulora.",
      copy: "Copy the address",
      copied: "Copied. Paste it into the card in Saulora.",
      copy_failed: "Could not copy. Mark the address and copy it by hand.",
      nothing: "There is nothing to do here. Sign-ins are started from the card in your own Saulora.",
      info_title: "Saulora sign-in",
      info_body: "This page only passes you back to your own Saulora after you signed in at a maker (your car's, your heat pump's). It keeps nothing about you on any server: which Saulora is yours is remembered in this browser only.",
      known: "This browser knows these Saulora addresses:",
      none_known: "This browser knows no Saulora address yet.",
      forget: "Forget them",
      forgotten: "Forgotten.",
      missing: "This page does not exist. This site only passes a sign-in back to your own Saulora."
    },
    sv: {
      title: "Saulora-inloggning",
      going: "Ett ögonblick…",
      ask_title: "Är det här din Saulora?",
      ask_body: "Du loggar in så att din Saulora kan läsa av din utrustning. När du har loggat in skickar den här sidan dig tillbaka till adressen nedan. Svara ja bara om du nyss öppnade det här från din egen Saulora.",
      yes: "Ja, det är min Saulora",
      no: "Nej",
      refused: "Ingenting skickades någonstans. Du kan stänga sidan.",
      bad_start: "Länken är inte hel. Öppna kortet i Saulora igen och tryck på knappen.",
      rescue_title: "Ett steg till",
      rescue_body: "Den här webbläsaren vet inte vilken Saulora inloggningen hör till (den startades i en annan webbläsare eller app, eller för länge sedan). Kopiera adressen nedan och klistra in den i inloggningskortet i Saulora.",
      copy: "Kopiera adressen",
      copied: "Kopierad. Klistra in den i kortet i Saulora.",
      copy_failed: "Det gick inte att kopiera. Markera adressen och kopiera den för hand.",
      nothing: "Här finns inget att göra. Inloggningar startas från kortet i din egen Saulora.",
      info_title: "Saulora-inloggning",
      info_body: "Den här sidan skickar dig bara tillbaka till din egen Saulora när du har loggat in hos en tillverkare (bilens, värmepumpens). Den sparar ingenting om dig på någon server: vilken Saulora som är din finns bara i den här webbläsaren.",
      known: "Den här webbläsaren känner till de här Saulora-adresserna:",
      none_known: "Den här webbläsaren känner inte till någon Saulora-adress än.",
      forget: "Glöm dem",
      forgotten: "Glömda.",
      missing: "Sidan finns inte. Den här webbplatsen skickar bara en inloggning tillbaka till din egen Saulora."
    }
  };

  // ---- what this browser remembers: {homes: [address], started: {state: {h, at}}, lang} ---------------------------------------
  function stores() {
    var found = [];
    ["localStorage", "sessionStorage"].forEach(function (name) {
      try { if (win[name]) found.push(win[name]); } catch (e) { /* storage is blocked in this browser */ }
    });
    return found;
  }
  function load() {
    var kept = { homes: [], started: {}, lang: "" };
    stores().forEach(function (store) {
      var one;
      try { one = JSON.parse(store.getItem(KEY) || "null"); } catch (e) { one = null; }
      if (!one || typeof one !== "object") return;
      (Array.isArray(one.homes) ? one.homes : []).forEach(function (home) {
        if (typeof home === "string" && homeOf(home) === home && kept.homes.indexOf(home) < 0) kept.homes.push(home);
      });
      var started = one.started && typeof one.started === "object" ? one.started : {};
      Object.keys(started).forEach(function (state) {
        var entry = started[state];
        if (stateOf(state) && entry && typeof entry === "object" && homeOf(entry.h) === entry.h && typeof entry.at === "number" &&
            !kept.started[state]) kept.started[state] = { h: entry.h, at: entry.at };
      });
      if (!kept.lang && typeof one.lang === "string" && TEXT[one.lang]) kept.lang = one.lang;
    });
    return kept;
  }
  function save(kept) {
    var now = Date.now(), states = Object.keys(kept.started).filter(function (state) { return now - kept.started[state].at < KEPT_MS; });
    states.sort(function (a, b) { return kept.started[b].at - kept.started[a].at; });
    var started = {};
    states.slice(0, MAX_STARTED).forEach(function (state) { started[state] = kept.started[state]; });
    kept.started = started;
    kept.homes = kept.homes.slice(-MAX_HOMES);
    var text = JSON.stringify(kept), written = false;
    stores().forEach(function (store) {
      try { store.setItem(KEY, text); written = true; } catch (e) { /* full, or blocked */ }
    });
    return written;
  }

  // ---- what is taken from an address: checked, never trusted ---------------------------------------------------------------
  // A home's return address: http or https (a home is often http on a private address), no user, no query, no fragment, and its
  // path ends in /signed-in, the one route of a Saulora app that takes a sign-in. Returned as the browser normalises it, or "".
  function homeOf(text) {
    if (typeof text !== "string" || !text || text.length > MAX_ADDRESS || /[\s<>"'`\\]/.test(text)) return "";
    var url;
    try { url = new URL(text); } catch (e) { return ""; }
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (url.username || url.password || url.search || url.hash || !url.hostname) return "";
    if (text.indexOf("?") >= 0 || text.indexOf("#") >= 0) return "";
    if (!/\/signed-in$/.test(url.pathname)) return "";
    return url.href;
  }
  function stateOf(text) {
    return typeof text === "string" && /^[A-Za-z0-9._~-]{8,256}$/.test(text) ? text : "";
  }
  function fields(text) {
    var found = {};
    String(text || "").split("&").forEach(function (part) {
      if (!part) return;
      var at = part.indexOf("="), key = at < 0 ? part : part.slice(0, at), value = at < 0 ? "" : part.slice(at + 1);
      try { found[decodeURIComponent(key.replace(/\+/g, " "))] = decodeURIComponent(value.replace(/\+/g, " ")); } catch (e) { /* not text */ }
    });
    return found;
  }
  function unshown() {
    // what the address carried is taken out of the address bar and the history at once: nothing of it stays behind in this browser
    try { win.history.replaceState(null, "", loc.pathname); } catch (e) { /* an old browser: it stays until the page is left */ }
  }

  // ---- the page -----------------------------------------------------------------------------------------------------------
  var kept = load();
  var asked = fields(loc.hash.replace(/^#/, "")), back = fields(loc.search.replace(/^\?/, ""));
  var lang = TEXT[asked.l] ? asked.l : kept.lang || (/^sv/i.test(String(win.navigator.language || "")) ? "sv" : "en");
  var T = TEXT[lang];
  var root = doc.getElementById("page");
  function el(tag, text, className) {
    var made = doc.createElement(tag);
    if (text) made.textContent = text;
    if (className) made.className = className;
    return made;
  }
  function show() {
    while (root.firstChild) root.removeChild(root.firstChild);
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) root.appendChild(arguments[i]);
  }
  function go(address) {
    show(el("p", T.going, "muted"));
    loc.replace(address);
  }
  doc.documentElement.lang = lang;
  doc.title = T.title;
  if (!root) return;

  // Never inside a frame: a page that frames this one could put its own words over the question below. A static host cannot send
  // the header that forbids framing, so the page refuses here instead and does nothing.
  if (win.top !== win.self) { show(); return; }

  var path = loc.pathname.replace(/\/+$/, "").replace(/\.html$/, "");
  var name = path.slice(path.lastIndexOf("/") + 1);
  var role = name === "signed-in" ? "back" : name === "start" ? "start" : root.getAttribute("data-page") || "info";

  if (role === "start") {
    var home = homeOf(asked.h), state = stateOf(asked.s);
    unshown();
    if (!home || !state) { show(el("p", T.bad_start)); return; }
    var proceed = function () {
      if (kept.homes.indexOf(home) < 0) kept.homes.push(home);
      kept.started[state] = { h: home, at: Date.now() };
      kept.lang = lang;
      save(kept);
      go(home + "?state=" + encodeURIComponent(state));
    };
    if (kept.homes.indexOf(home) >= 0) { proceed(); return; }
    var yes = el("button", T.yes, "primary"), no = el("button", T.no);
    yes.type = no.type = "button";
    yes.addEventListener("click", proceed);
    no.addEventListener("click", function () { show(el("p", T.refused)); });
    var buttons = el("div", "", "actions");
    buttons.appendChild(no);
    buttons.appendChild(yes);
    show(el("h1", T.ask_title), el("p", T.ask_body), el("p", home.replace(/\/signed-in$/, ""), "address"), buttons);
    return;
  }

  if (role === "back") {
    var whole = loc.href, came = stateOf(back.state), entry = came ? kept.started[came] : null;
    unshown();
    if (entry && Date.now() - entry.at < KEPT_MS && kept.homes.indexOf(entry.h) >= 0) {
      delete kept.started[came];
      save(kept);
      var passed = [];
      PASSED_ON.forEach(function (key) {
        if (typeof back[key] === "string" && back[key] && back[key].length <= MAX_VALUE) passed.push(key + "=" + encodeURIComponent(back[key]));
      });
      go(entry.h + "?" + passed.join("&"));
      return;
    }
    if (!back.code && !back.error) { show(el("p", T.nothing)); return; }
    var box = el("textarea", "", "address");
    box.readOnly = true;
    box.rows = 4;
    box.value = whole;
    var copy = el("button", T.copy, "primary"), said = el("p", "", "muted");
    copy.type = "button";
    said.setAttribute("role", "status");
    copy.addEventListener("click", function () {
      var done = function (ok) { said.textContent = ok ? T.copied : T.copy_failed; };
      box.focus();
      box.select();
      if (win.navigator.clipboard && win.navigator.clipboard.writeText) {
        win.navigator.clipboard.writeText(whole).then(function () { done(true); }, function () {
          var ok = false;
          try { ok = doc.execCommand("copy"); } catch (e) { ok = false; }
          done(ok);
        });
      } else {
        var ok = false;
        try { ok = doc.execCommand("copy"); } catch (e) { ok = false; }
        done(ok);
      }
    });
    var row = el("div", "", "actions");
    row.appendChild(copy);
    show(el("h1", T.rescue_title), el("p", T.rescue_body), box, row, said);
    return;
  }

  if (role === "missing") { show(el("h1", T.info_title), el("p", T.missing)); return; }

  // the front page: what this is, and what this browser remembers (with a way to forget it)
  var parts = [el("h1", T.info_title), el("p", T.info_body)];
  if (kept.homes.length) {
    parts.push(el("p", T.known));
    var list = el("ul");
    kept.homes.forEach(function (one) { list.appendChild(el("li", one.replace(/\/signed-in$/, ""), "address")); });
    parts.push(list);
    var forget = el("button", T.forget);
    forget.type = "button";
    forget.addEventListener("click", function () {
      stores().forEach(function (store) { try { store.removeItem(KEY); } catch (e) { /* blocked */ } });
      show(el("h1", T.info_title), el("p", T.info_body), el("p", T.forgotten, "muted"));
    });
    parts.push(forget);
  } else {
    parts.push(el("p", T.none_known, "muted"));
  }
  show.apply(null, parts);
})();
