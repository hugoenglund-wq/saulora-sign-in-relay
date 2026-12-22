// The sign-in relay: one static script, no server, no storage outside this browser. See README.md and, in the Saulora repository,
// docs/sign-in-relay.md (the design and the threat model).
//
// What it does. A maker (a car maker, a heat pump maker) sends a person back to ONE address after they signed in and approved:
// <this site>/signed-in?code=...&state=... The person's own Saulora runs at home, often on a private address the maker cannot be
// given. This page passes the browser on to that home:
//
//   /start#h=<the home's return address>&m=<the maker's host>&s=<state>&l=<language>
//        opened from the card in the person's own Saulora. EVERY time the page shows the maker's name and the home's address and
//        asks; nothing happens without a tap, whether or not this browser has seen the home before (an address such as
//        192.168.1.20 on a home's own network is not an identity: on another network it is somebody else's machine). After the tap it remembers,
//        in this browser only, that sign-in <state> belongs to that home and that maker, and sends the browser to the home
//        (<h>?state=<state>), which sends it on to the maker's own page.
//   /signed-in?code=...&state=...
//        where the maker sends the browser back. The page looks <state> up and sends the browser to the home it was started from,
//        with code, state, error and iss and nothing else. A state this browser did not start within the last two hours is passed on
//        to nobody: the page then only offers the address to copy into the card in Saulora by hand. Where the maker says who it is
//        (iss, RFC 9207) and it is not the maker the sign-in was started for, nothing is passed on at all.
//
// What it must never do, and does not: ask any server anything (no fetch, no XMLHttpRequest, no beacon, no image, no font, no
// script from elsewhere), write a cookie, log, or send the browser to an address taken from the address it was opened with on the
// way back. The only address it ever navigates to is a home's return address that the person confirmed with a tap for this very
// sign-in.
(function () {
  "use strict";
  var win = window, doc = document, loc = win.location;
  var KEY = "saulora-sign-in-relay-2";
  // Not rules of Saulora's, limits of this page. A started sign-in is kept 2 hours: from the tap here to the maker's answer is one
  // sitting, and a state that old is more likely somebody else's doing than the person's. A home's address is remembered 30 days
  // after it was last used, and only changes one line of the question. At most 20 started sign-ins and 10 homes are kept, the
  // oldest dropped first, so that the storage cannot grow without end. Decided by: agent, 2026-12-22, after the security review
  // of that day, not reviewed by Hugo.
  var KEPT_MS = 2 * 3600 * 1000, HOME_KEPT_MS = 30 * 24 * 3600 * 1000, MAX_STARTED = 20, MAX_HOMES = 10, MAX_ADDRESS = 300, MAX_VALUE = 2000;
  var PASSED_ON = ["code", "state", "error", "iss"];        // all that a maker's redirect carries that Saulora uses (RFC 6749 4.1.2, RFC 9207)

  var TEXT = {
    en: {
      title: "Saulora sign-in",
      going: "One moment…",
      ask_title: "Sign in at {maker}?",
      ask_body: "You are about to sign in at {maker}, so that your Saulora can read your equipment. Afterwards this page sends you back to your Saulora at the address below. Continue only if you pressed the button in your own Saulora just now.",
      ask_new: "This browser has not seen this Saulora address before. Check that it is yours.",
      yes: "Continue",
      no: "No",
      wrong_maker: "The answer came from {from}, not from {maker}, where this sign-in was started, so this page passes it on to nobody. If you did start it from your own Saulora, copy the address below and paste it into the sign-in card there: your Saulora checks it.",
      refused: "Nothing was sent anywhere. You can close this page.",
      bad_start: "This link is not complete. Open the card in Saulora again and press its button.",
      rescue_title: "One more step",
      rescue_body: "This browser does not know which Saulora this sign-in belongs to (it was started in another browser or app, or more than two hours ago). Copy the address below and paste it into the sign-in card in Saulora.",
      copy: "Copy the address",
      copied: "Copied. Paste it into the card in Saulora.",
      copy_failed: "Could not copy. Mark the address and copy it by hand.",
      nothing: "There is nothing to do here. Sign-ins are started from the card in your own Saulora.",
      info_title: "Saulora sign-in",
      info_body: "This page only passes you back to your own Saulora after you signed in at a maker (your car's, your heat pump's). It keeps nothing about you on any server, and it asks you every time before it sends you anywhere.",
      known: "This browser has been used with these Saulora addresses:",
      none_known: "This browser has not been used with any Saulora address yet.",
      forget: "Forget them",
      forgotten: "Forgotten.",
      missing: "This page does not exist. This site only passes a sign-in back to your own Saulora."
    },
    sv: {
      title: "Saulora-inloggning",
      going: "Ett ögonblick…",
      ask_title: "Logga in hos {maker}?",
      ask_body: "Du ska logga in hos {maker}, så att din Saulora kan läsa av din utrustning. Efteråt skickar den här sidan dig tillbaka till din Saulora på adressen nedan. Fortsätt bara om du nyss tryckte på knappen i din egen Saulora.",
      ask_new: "Den här webbläsaren har inte sett den här Saulora-adressen förut. Kontrollera att den är din.",
      yes: "Fortsätt",
      no: "Nej",
      wrong_maker: "Svaret kom från {from}, inte från {maker}, där inloggningen startades, så den här sidan skickar det inte vidare. Om du själv startade den från din egen Saulora: kopiera adressen nedan och klistra in den i inloggningskortet där. Din Saulora kontrollerar den.",
      refused: "Ingenting skickades någonstans. Du kan stänga sidan.",
      bad_start: "Länken är inte hel. Öppna kortet i Saulora igen och tryck på knappen.",
      rescue_title: "Ett steg till",
      rescue_body: "Den här webbläsaren vet inte vilken Saulora inloggningen hör till (den startades i en annan webbläsare eller app, eller för mer än två timmar sedan). Kopiera adressen nedan och klistra in den i inloggningskortet i Saulora.",
      copy: "Kopiera adressen",
      copied: "Kopierad. Klistra in den i kortet i Saulora.",
      copy_failed: "Det gick inte att kopiera. Markera adressen och kopiera den för hand.",
      nothing: "Här finns inget att göra. Inloggningar startas från kortet i din egen Saulora.",
      info_title: "Saulora-inloggning",
      info_body: "Den här sidan skickar dig bara tillbaka till din egen Saulora när du har loggat in hos en tillverkare (bilens, värmepumpens). Den sparar ingenting om dig på någon server, och den frågar dig varje gång innan den skickar dig någonstans.",
      known: "Den här webbläsaren har använts med de här Saulora-adresserna:",
      none_known: "Den här webbläsaren har inte använts med någon Saulora-adress än.",
      forget: "Glöm dem",
      forgotten: "Glömda.",
      missing: "Sidan finns inte. Den här webbplatsen skickar bara en inloggning tillbaka till din egen Saulora."
    }
  };

  // ---- what this browser remembers: {homes: {address: last used}, started: {state: {h, m, at}}, lang} ---------------------------
  function stores() {
    var found = [];
    ["localStorage", "sessionStorage"].forEach(function (name) {
      try { if (win[name]) found.push(win[name]); } catch (e) { /* storage is blocked in this browser */ }
    });
    return found;
  }
  function load() {
    var kept = { homes: {}, started: {}, lang: "" }, now = Date.now();
    stores().forEach(function (store) {
      var one;
      try { one = JSON.parse(store.getItem(KEY) || "null"); } catch (e) { one = null; }
      if (!one || typeof one !== "object") return;
      var homes = one.homes && typeof one.homes === "object" && !Array.isArray(one.homes) ? one.homes : {};
      Object.keys(homes).forEach(function (home) {
        var used = homes[home];
        if (homeOf(home) === home && typeof used === "number" && now - used < HOME_KEPT_MS && !(kept.homes[home] >= used)) kept.homes[home] = used;
      });
      var started = one.started && typeof one.started === "object" ? one.started : {};
      Object.keys(started).forEach(function (state) {
        var entry = started[state];
        if (stateOf(state) && entry && typeof entry === "object" && homeOf(entry.h) === entry.h && makerOf(entry.m) === entry.m &&
            typeof entry.at === "number" && now - entry.at < KEPT_MS && !kept.started[state]) kept.started[state] = { h: entry.h, m: entry.m, at: entry.at };
      });
      if (!kept.lang && typeof one.lang === "string" && TEXT[one.lang]) kept.lang = one.lang;
    });
    return kept;
  }
  function save(kept) {
    var states = Object.keys(kept.started);
    states.sort(function (a, b) { return kept.started[b].at - kept.started[a].at; });
    var started = {};
    states.slice(0, MAX_STARTED).forEach(function (state) { started[state] = kept.started[state]; });
    kept.started = started;
    var names = Object.keys(kept.homes);
    names.sort(function (a, b) { return kept.homes[b] - kept.homes[a]; });
    var homes = {};
    names.slice(0, MAX_HOMES).forEach(function (home) { homes[home] = kept.homes[home]; });
    kept.homes = homes;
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
  // A maker's host, as the home names it and as the person reads it: a plain DNS name in lower case, nothing else.
  function makerOf(text) {
    return typeof text === "string" && text.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(text) ? text : "";
  }
  function hostOf(text) {
    if (typeof text !== "string" || !text || text.length > MAX_ADDRESS) return "";
    try { var url = new URL(text); return url.protocol === "https:" ? url.hostname : ""; } catch (e) { return ""; }
  }
  // Whether a maker's own name for itself (`from`, the host of its iss) can be the maker a sign-in was started for: the same host,
  // or one a part of the other's name (login.maker.com and maker.com). Anything else is another maker to this page.
  function sameMaker(from, maker) {
    return from === maker || from.slice(-maker.length - 1) === "." + maker || maker.slice(-from.length - 1) === "." + from;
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

  function said(text, values) {
    return text.replace(/\{(\w+)\}/g, function (whole, key) { return values[key] || ""; });
  }

  if (role === "start") {
    var home = homeOf(asked.h), state = stateOf(asked.s), maker = makerOf(asked.m);
    unshown();
    if (!home || !state || !maker) { show(el("p", T.bad_start)); return; }
    // The question is asked every time, with the maker and the home's address in full. Nothing is sent anywhere before the tap.
    var seen = typeof kept.homes[home] === "number";
    var yes = el("button", T.yes, "primary"), no = el("button", T.no);
    yes.type = no.type = "button";
    yes.addEventListener("click", function () {
      kept.homes[home] = Date.now();
      kept.started[state] = { h: home, m: maker, at: Date.now() };
      kept.lang = lang;
      save(kept);
      go(home + "?state=" + encodeURIComponent(state));
    });
    no.addEventListener("click", function () { show(el("p", T.refused)); });
    var buttons = el("div", "", "actions");
    buttons.appendChild(no);
    buttons.appendChild(yes);
    show(el("h1", said(T.ask_title, { maker: maker })), el("p", said(T.ask_body, { maker: maker })),
      el("p", home.replace(/\/signed-in$/, ""), "address"), seen ? null : el("p", T.ask_new, "muted"), buttons);
    return;
  }

  if (role === "back") {
    var whole = loc.href, came = stateOf(back.state), entry = came ? kept.started[came] : null;
    unshown();
    var from = typeof back.iss === "string" && back.iss ? hostOf(back.iss) || "?" : "";
    var other = !!(entry && from && !sameMaker(from, entry.m));
    if (entry && other) {
      // The maker says who it is, and it is not the maker this sign-in was started for: this page passes its code on to nobody.
      // The address can still be copied by hand: the home checks the maker's name itself, with more to go on than a page has.
      delete kept.started[came];
      save(kept);
    } else if (entry) {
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
    var copy = el("button", T.copy, "primary"), status = el("p", "", "muted");
    copy.type = "button";
    status.setAttribute("role", "status");
    copy.addEventListener("click", function () {
      var done = function (ok) { status.textContent = ok ? T.copied : T.copy_failed; };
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
    show(el("h1", T.rescue_title), el("p", other ? said(T.wrong_maker, { from: from, maker: entry.m }) : T.rescue_body), box, row, status);
    return;
  }

  if (role === "missing") { show(el("h1", T.info_title), el("p", T.missing)); return; }

  // the front page: what this is, and what this browser remembers (with a way to forget it)
  var parts = [el("h1", T.info_title), el("p", T.info_body)];
  if (Object.keys(kept.homes).length) {
    parts.push(el("p", T.known));
    var list = el("ul");
    Object.keys(kept.homes).forEach(function (one) { list.appendChild(el("li", one.replace(/\/signed-in$/, ""), "address")); });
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
