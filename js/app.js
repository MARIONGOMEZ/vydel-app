/* Vydel — checklist IDEL. Vanilla JS. Ne pas journaliser de données patient. */
(function () {
  "use strict";

  /* —— Multi-cabinets (étape 2) : la page est liée à UN cabinet, choisi avant le PIN. ——
     Le cabinet principal (celui qui était déjà sur le téléphone) garde ses clés d’origine.
     Un autre cabinet utilise les mêmes noms suffixés par son id (tournee.meta2.<id>…, base locale tournee-idb.<id>).
     Ouvrir un autre cabinet recharge la page : mémoire, connexion MQTT et clés repartent de zéro. */
  var CAB_MAIN = "principal";
  var SS_CAB_PICK = "tournee.cabPick";
  var CAB_PICKED = false; /* choix fait pendant cette session (sinon la liste s’affiche à l’ouverture) */
  var CAB_BOUND = (function () {
    try {
      var id = sessionStorage.getItem(SS_CAB_PICK) || "";
      if (!id) return CAB_MAIN;
      if (id === CAB_MAIN) { CAB_PICKED = true; return CAB_MAIN; }
      if (!/^[0-9a-f]{12}$/.test(id)) return CAB_MAIN;
      var r = JSON.parse(localStorage.getItem("tournee.cabinets") || "null");
      var ok = !!(r && Array.isArray(r.list) && r.list.some(function (c) { return c && c.id === id && c.kind !== "archive" && !c.refused; }));
      if (ok && (localStorage.getItem("tournee.meta2." + id) || localStorage.getItem("tournee.meta." + id))) { CAB_PICKED = true; return id; }
    } catch (e) {}
    return CAB_MAIN;
  })();
  function cabLs(base) { return CAB_BOUND === CAB_MAIN ? base : base + "." + CAB_BOUND; }

  var LS_META = cabLs("tournee.meta");
  var LS_ENC = cabLs("tournee.enc");
  var LS_INSTALL = "tournee.installHide";
  var LS_SHARE_BANNER = "tournee.shareHide";
  var LS_NOTIF_ASKED = "tournee.notifAsked";
  var LS_CGU = "tournee.cguAccepted";
  var LS_GEO_OPTIN = "tournee.geoOptin"; /* "1" : adresse seule envoyée à Photon, choix explicite sur ce téléphone */
  var LS_PIN_TRIES = cabLs("tournee.pinTries");
  var LS_NAME = "tournee.displayName";
  var LS_MSG_SEEN = cabLs("tournee.msgSeen");
  var LS_TX_SEEN = cabLs("tournee.txSeen");
  var LS_DRAFT = cabLs("tournee.draft");
  var LS_ORDO_BANNER = cabLs("tournee.ordoBannerHide");
  var LS_ORDO_NOTIF = cabLs("tournee.ordoNotif");
  var LS_TUTO = "tournee.tutoSeen";
  var LS_NAV_APP = "tournee-nav-app";
  var IDB_NAME = CAB_BOUND === CAB_MAIN ? "tournee-idb" : "tournee-idb." + CAB_BOUND;
  var MAX_FAMILLE = 10;
  var POLL_MS = 18000;
  var PUT_DEBOUNCE = 1400;
  var LOCK_HIDDEN_MS = 900000;
  var PBKDF2_ITERS = 100000;
  var APP_VER = "1.99.133-app";
  var CGU_VER = "13"; /* relais Vydel seul, Photon en opt-in, dictée navigateur, chiffrement sans promesse « banque » */ /* 12 (1.99.33) : photos dans la transmission rapide (y compris du patient), relevés, texte « Chiffrement » revu ; */ /* 11 (1.99.17) : chaque associé paie, y compris celui qui a créé le cabinet (abonnement du cabinet) ; essai des associés ; chaque associé paie et résilie lui-même son abonnement (1.99.13–1.99.15) */ /* 10 : « Essai gratuit et abonnement » (1.99.10) ; 9 : photos gardées en ligne, chiffrées (1.99.6) — fait relire les CGU ; 8 : section « Chiffrement de vos données » (1.91) */

  var $ = function (id) { return document.getElementById(id); };
  var meta = null;
  var key = null;
  var state = emptyState();
  var pinBuf = "";
  var NEW_CABINET_PIN_LEN = 6; /* nouveaux cabinets seulement (1.96) */
  var pinMode = "unlock"; /* setup | confirm | unlock | change-old | change-setup | change-confirm */
  var pinFirst = "";
  var editingId = null;
  var confirmFn = null;
  var putTimer = null;
  var pollTimer = null;
  var hideTimer = null;
  var lastFait = [];
  var lastFaitReady = false;
  var toastTimer = null;
  var unlocked = false;
  var currentTab = "tournee";
  var txSaveTimer = null;
  var txPendingDay = null;
  var txPendingEl = null;
  var lastTxMap = {};
  var lastTxReady = false;
  var lastMsgReady = false;
  var lastMsgT = 0;
  var txOpen = {};
  var patientDraft = null;
  var mqttHandle = null;
  var mqttTopicId = null;
  var mqttLive = false;
  var persistQuiet = false;
  var outboxSig = "";
  var shareDirty = false;
  var sessionPin = "";
  var lastPubCt = "";
  var mqttFlushTimer = null;
  /* Notifications push (1.99.3) : adresse du petit serveur d’envoi (Cloudflare Worker). Vide = réglage masqué, rien n’est envoyé. */
  var PUSH_URL = "https://vydel-push.vydel-push.workers.dev";
  var PUSH_VAPID = "BEzJLLGAPGF3UPhtqinAH9sECdXsqX-q7whaeHyYhZ1Mo9mWZvPvgIMtKnVLeElPkGOpHT3Xg-_EBY2BOpBD6HQ"; /* clé PUBLIQUE VAPID du serveur */
  var LS_PUSH = "tournee.push";
  /* 1.99.6 : stockage aveugle des photos de documents (Cloudflare Worker vydel-photos + KV, CORS https://app.vydel.fr).
     Vide = comportement d’avant (téléphone à téléphone uniquement). */
  var PH_CLOUD_URL = "https://vydel-photos.vydel-push.workers.dev";
  var LS_PUSH_ASK_RE = "tournee.pushAskRe"; /* « 1 » : choix « allow » mais abonnement absent → fenêtre déjà réaffichée une fois */
  var LS_PUSH_ASK = "tournee.pushAsk"; /* « allow » | « deny » : choix fait dans la fenêtre d’ouverture, plus jamais redemandé */
  /* Relais Vydel (Cloudflare Worker vydel-relais + Durable Objects), réservé aux téléphones du cabinet.
     MQTT_URLS = brokers publics, migration legacy bornée uniquement (ancien sujet PIN en transition,
     cabinet pas encore sécurisé, jonction par PIN et copie de récupération anciennes, en lecture ponctuelle).
     Un cabinet sécurisé n'y publie ni ne s'y connecte plus. */
  var RELAIS_URL = "wss://vydel-relais.vydel-push.workers.dev";
  var MQTT_URLS = ["wss://broker.hivemq.com:8884/mqtt", "wss://broker.emqx.io:8084/mqtt", "wss://test.mosquitto.org:8081/mqtt"];
  var RELAIS_HTTP = RELAIS_URL ? RELAIS_URL.replace(/^ws/, "http") : "";
  /* Retours (Question SAV) : envoyés par notre Worker vydel-relais (POST /retour : 5 par téléphone et par jour, rien n’est gardé). Plus de FormSubmit. */
  var RETOUR_URL = "https://vydel-relais.vydel-push.workers.dev";
  var voiceBlobs = {};
  var recMedia = null;
  var recStream = null;
  var recChunks = [];
  var recTimer = null;
  var recStarted = 0;
  var recDest = "tx";
  var VOIX_MAX_MS = 120000;
  var MSG_GONE_MS = 120000;
  var msgGoneTimer = null;
  var VOIX_MAX_BYTES = 4500000;
  var VOIX_MAX_DAY = 12;
  var pendingVoix = [];
  var geoQueue = [];
  var geoBusy = false;
  var tourneeMap = null;
  var listMode = "today"; /* today | all | inactifs */
  var tourSlot = "am"; /* am | pm — nouveaux cabinets seulement */
  try { var _ts = localStorage.getItem(cabLs("tournee.tourSlot")); if (_ts === "pm" || _ts === "am") tourSlot = _ts; } catch (eTs) {}
  var pendingPatientPhotos = [];
  var PATIENT_PHOTO_MAX = 6;
  var viewDayISO = ""; /* "" = aujourd’hui, sinon YYYY-MM-DD */
  var VIEW_DAY_RANGE = 21;
  var planYear = new Date().getFullYear();
  var planMonth = new Date().getMonth();
  var planEditingIso = "";
  var cguFromMenu = false;
  var cguNext = ""; /* 1.99.25 : suite à donner après « J’accepte » depuis l’accueil : "essai" ou "join" */
  var prenomThenSend = false;
  var prenomRequired = false;
  var MONTHS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  var JOUR_LETTERS = ["D", "L", "M", "M", "J", "V", "S"];
  var JOUR_NAMES = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
  var MONTHS_SHORT_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  var JOUR_SHORT_FR = ["Dim.", "Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam."];
  var JOUR_ORDER = [1, 2, 3, 4, 5, 6, 0];
  var DAY_QUOTES = [
    "La tournée commence, le sourire aussi.",
    "Un bonjour à la fois, une porte à la fois.",
    "Votre tournée a du sens, même les jours chargés.",
    "Aujourd’hui, la douceur fait partie du soin.",
    "Petit pas, grande présence.",
    "Le café d’abord, les kilomètres ensuite.",
    "Chaque patient mérite votre plus beau bonjour.",
    "La route est longue, votre cœur est grand.",
    "On respire, on sourit, on y va.",
    "Votre présence rassure plus qu’un long discours.",
    "Un soin bien fait, c’est aussi un mot gentil.",
    "La tournée avance au rythme de votre bienveillance.",
    "Gardez la tête haute, le carnet prêt.",
    "Derrière chaque porte, quelqu’un vous attend.",
    "Votre énergie du matin vaut de l’or.",
    "Le soleil se lève aussi pour les IDEL.",
    "Un passage, un sourire, une journée qui compte.",
    "La patience est votre super-pouvoir du jour.",
    "Vous connaissez vos patients, ils vous le rendent.",
    "Entre deux visites, pensez à vous hydrater.",
    "La bonne humeur se transmet aussi.",
    "Chaque kilomètre rapproche quelqu’un d’un soin.",
    "Votre tournée, votre rythme, votre fierté.",
    "Le calme est contagieux, profitez-en.",
    "Un geste précis, un regard doux : parfait.",
    "Aujourd’hui encore, vous faites la différence.",
    "La liste est longue, mais vous êtes plus forte.",
    "On coche, on avance, on respire.",
    "Votre bonne humeur est le premier soin du jour.",
    "Les petites attentions font les grandes journées.",
    "La route défile, votre sourire reste.",
    "Prenez le temps d’un vrai bonjour.",
    "Votre expérience parle pour vous.",
    "Un patient rassuré, c’est déjà un soin réussi.",
    "La tournée se gagne un arrêt après l’autre.",
    "Gardez une pensée douce pour vous aussi.",
    "Le matin appartient à celles et ceux qui soignent.",
    "Votre présence est un rendez-vous attendu.",
    "Chaque soin compte, chaque minute aussi.",
    "La bienveillance ne prend pas de retard.",
    "Vous êtes le rayon de soleil de la tournée.",
    "Un pas après l’autre, jusqu’au dernier passage.",
    "La confiance de vos patients est votre carburant.",
    "Aujourd’hui, faites simple, faites bien, faites doux.",
    "Le sourire est votre premier instrument.",
    "Votre tournée mérite une belle journée.",
    "On garde le cap, on garde le sourire.",
    "Les patients sentent votre bonne énergie.",
    "Une visite à la fois, sans courir après tout.",
    "Votre douceur laisse des traces, les bonnes.",
    "Le soin commence dès le pas de la porte.",
    "Belle tournée à vous, vous la méritez.",
    "La route est à vous, la journée aussi.",
    "Un mot gentil peut illuminer un passage.",
    "Votre rigueur rassure, votre sourire réconforte.",
    "Chaque matin, une nouvelle tournée à réussir.",
    "Pensez à déjeuner, vos patients y tiennent.",
    "La patience d’aujourd’hui fera la fierté de ce soir.",
    "Vous semez du réconfort à chaque adresse.",
    "Le carnet est plein, le cœur aussi.",
    "Une tournée réussie commence par un bonjour sincère.",
    "Votre présence vaut tous les remèdes du matin.",
    "Gardez votre lumière, elle éclaire les visites.",
    "Les kilomètres passent, la gratitude reste.",
    "Un soin, un échange, un petit moment humain.",
    "Votre journée compte pour beaucoup de monde.",
    "La douceur n’empêche pas l’efficacité, au contraire.",
    "Respirez l’air du matin, la tournée peut commencer.",
    "Chaque porte ouverte est une confiance renouvelée.",
    "Vous êtes attendue, et ça, c’est précieux.",
    "La fin de tournée se savoure, préparez-la bien.",
    "Votre sourire du matin donne le ton de la journée.",
    "Allez, belle tournée : on est avec vous."
  ];

  function emptyState() {
    return { patients: [], done: {}, deleted: {}, transmissions: {}, patientTx: {}, invites: [], planning: {}, peopleColors: {}, history: {}, messages: [], feedback: [], presence: {}, blocked: {}, roster: [] };
  }

  /* vydel-app : essai gratuit de 14 jours daté de la création du cabinet (state.trial = { start, end, days }).
     Statut affiché seulement (menu) : rien n’est bloqué à la fin de l’essai pour l’instant. */
  var FREE_TRIAL_DAYS = 14;
  function newTrialInfo(now) {
    now = now || Date.now();
    return { start: now, end: now + FREE_TRIAL_DAYS * 86400000, days: FREE_TRIAL_DAYS };
  }
  /* 1.99.8 : l’essai émis par le serveur (tid) l’emporte ; l’état de l’abonnement suit la vérification la plus récente (su). */
  function mergeTrialInfo(a, b) {
    var ok = function (t) { return t && typeof t === "object" && t.start > 0 && t.end > 0; };
    var cp = function (t) {
      var o = { start: t.start, end: t.end, days: t.days || FREE_TRIAL_DAYS };
      if (t.tid) { o.tid = String(t.tid); o.tok = String(t.tok || ""); o.bill = t.bill ? 1 : 0; o.paidUntil = Number(t.paidUntil) || 0; o.sub = String(t.sub || ""); o.offert = t.offert ? 1 : 0; o.su = Number(t.su) || 0; if (t.lk) o.lk = 1; }
      return o;
    };
    if (!ok(a)) return ok(b) ? cp(b) : undefined;
    if (!ok(b)) return cp(a);
    var w;
    if (!!a.tid !== !!b.tid) w = a.tid ? a : b;
    else w = a.start <= b.start ? a : b;
    var o = w === a ? b : a;
    var r = cp(w);
    if (r.tid && o.tid === r.tid) {
      if ((Number(o.su) || 0) > r.su) { r.end = o.end; r.bill = o.bill ? 1 : 0; r.paidUntil = Number(o.paidUntil) || 0; r.sub = String(o.sub || ""); r.offert = o.offert ? 1 : 0; r.su = Number(o.su) || 0; }
      if (o.lk) r.lk = 1;
    }
    return r;
  }
  function trialStatusText() {
    var t = state && state.trial;
    if (!t || !(t.end > 0)) return "";
    if (t.tid && t.offert) return "Abonnement Vydel offert.";
    if (t.tid && (Number(t.paidUntil) || 0) > Date.now()) return "Abonnement Vydel actif (" + ESSAI_PRICE + ")" + (t.sub === "canceled" ? " jusqu’au " + formatDateFr(toISODate(new Date(t.paidUntil))) : "") + ".";
    var endLbl = formatDateFr(toISODate(new Date(t.end)));
    var left = Math.ceil((t.end - Date.now()) / 86400000);
    if (left > 0) return "Essai gratuit de " + (t.days || FREE_TRIAL_DAYS) + " jours : jusqu’au " + endLbl + " (" + left + (left > 1 ? " jours restants)" : " jour restant)");
    return "Essai gratuit terminé le " + endLbl + ".";
  }
  function renderTrialStatus() {
    var el = document.getElementById("menu-trial");
    if (!el) return;
    var txt = trialStatusText();
    el.textContent = txt;
    el.hidden = !txt;
    renderEssai();
  }

  function todayISO() {
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) m = "0" + m;
    if (day.length < 2) day = "0" + day;
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function parseISODate(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return new Date();
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  function toISODate(d) {
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) m = "0" + m;
    if (day.length < 2) day = "0" + day;
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function addDaysISO(iso, n) {
    var d = parseISODate(iso);
    d.setDate(d.getDate() + n);
    return toISODate(d);
  }

  function selectedDayISO() {
    return viewDayISO || todayISO();
  }

  function isViewingToday() {
    return selectedDayISO() === todayISO();
  }

  function viewDayKind() {
    var sel = selectedDayISO();
    var tod = todayISO();
    if (sel === tod) return "today";
    return sel < tod ? "past" : "future";
  }

  function canShiftViewDay(delta) {
    var next = addDaysISO(selectedDayISO(), delta);
    var tod = todayISO();
    var min = addDaysISO(tod, -VIEW_DAY_RANGE);
    var max = addDaysISO(tod, VIEW_DAY_RANGE);
    return next >= min && next <= max;
  }

  function shiftViewDay(delta) {
    if (!canShiftViewDay(delta)) return;
    var next = addDaysISO(selectedDayISO(), delta);
    viewDayISO = next === todayISO() ? "" : next;
    listMode = "today";
    fillDayStrip();
    syncScope();
    render();
  }

  function resetViewDay() {
    if (!viewDayISO) return;
    viewDayISO = "";
    fillDayStrip();
    syncScope();
    if (carOn) renderCar();
    renderCarChip();
  }

  function formatDateFr(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return iso || "";
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  }

  function dayOfYear(d) {
    var y = d.getFullYear();
    var start = Date.UTC(y, 0, 1);
    var now = Date.UTC(y, d.getMonth(), d.getDate());
    return Math.round((now - start) / 86400000);
  }

  function fillHello() {
    var el = $("hello");
    if (!el) return;
    var n = localDisplayName();
    el.textContent = n ? ("Bonjour " + n) : "Bonjour";
    renderPresence();
  }


  function updateDayCountBadge(kind, total, doneN) {
    var badge = $("day-count-badge");
    if (badge) { badge.hidden = true; badge.textContent = ""; }
    var elHint = $("day-view-hint");
    if (!elHint) return;
    if (kind === "future") {
      elHint.hidden = false;
      elHint.innerHTML = "Planning · <span class=\"hint-count\">" + total + " prévu" + (total > 1 ? "s" : "") + "</span>";
    } else if (kind === "past") {
      elHint.hidden = false;
      elHint.innerHTML = "Historique · <span class=\"hint-count\">" + doneN + " / " + total + " faits</span>";
    } else {
      elHint.hidden = true;
      elHint.textContent = "";
    }
  }

  function fillDayStrip() {
    fillHello();
    var elDate = $("day-date");
    var elQuote = $("day-quote");
    var elHint = $("day-view-hint");
    /* 1.99.5 : sur Transmissions, Planning et Messages, la date affichée est toujours le vrai jour (non cliquable, sans flèches) ;
       les flèches ‹ › ne changeaient que le jour de la tournée (Accueil), invisible depuis ces onglets. */
    var otherTab = currentTab !== "tournee";
    var iso = otherTab ? todayISO() : selectedDayISO();
    var d = parseISODate(iso);
    if (elDate) elDate.textContent = otherTab
      ? JOUR_NAMES[d.getDay()] + " " + d.getDate() + " " + MONTHS_FR[d.getMonth()]
      : JOUR_NAMES[d.getDay()] + " " + d.getDate() + " " + MONTHS_FR[d.getMonth()] + " " + d.getFullYear();
    if (elQuote) elQuote.textContent = DAY_QUOTES[Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) % DAY_QUOTES.length];
    var kind = viewDayKind();
    if (elHint && kind === "today") {
      elHint.hidden = true;
      elHint.textContent = "";
    }
    var canPrev = !canShiftViewDay(-1);
    var canNext = !canShiftViewDay(1);
    ["btn-day-prev", "btn-day-prev-top"].forEach(function (id) {
      var b = $(id);
      if (b) b.disabled = canPrev;
    });
    ["btn-day-next", "btn-day-next-top"].forEach(function (id) {
      var b = $(id);
      if (b) b.disabled = canNext;
    });
    fitTopbarDayLabel(d);
    refreshTopbarCount();
  }

  function fitTopbarDayLabel(d) {
    var label = $("topbar-day-label");
    if (!label) return;
    var day = JOUR_NAMES[d.getDay()];
    var num = d.getDate();
    var mon = MONTHS_FR[d.getMonth()];
    var variants = [
      day + " " + num + " " + mon,
      day + " " + num + " " + MONTHS_SHORT_FR[d.getMonth()],
      JOUR_SHORT_FR[d.getDay()] + " " + num + " " + MONTHS_SHORT_FR[d.getMonth()]
    ];
    var i, chosen = variants[variants.length - 1];
    for (i = 0; i < variants.length; i++) {
      label.textContent = variants[i];
      if (label.scrollWidth <= label.clientWidth + 1) { chosen = variants[i]; break; }
    }
    if (label.textContent !== chosen) label.textContent = chosen;
  }

  function refreshTopbarCount() {
    var c = $("counter");
    var s = $("topbar-count-short");
    if (!s) return;
    var txt = c ? String(c.textContent || "").trim() : "";
    var hidden = !c || c.hidden;
    var m = txt.match(/(\d+)\s*\/\s*(\d+)/);
    if (currentTab === "tournee" && !hidden && m) {
      var next = m[1] + "/" + m[2];
      if (s.textContent !== next) s.textContent = next;
      s.setAttribute("aria-label", txt);
      s.hidden = false;
    } else {
      if (s.textContent) s.textContent = "";
      s.hidden = true;
    }
  }


  function packInvite(token, blobId) {
    return String(token || "") + "#" + String(blobId || "");
  }

  function unpackInvite(raw) {
    var s = String(raw || "").trim();
    var i = s.indexOf("#");
    if (i < 1) return null;
    return { token: s.slice(0, i).toUpperCase(), blobId: s.slice(i + 1).trim() };
  }

  function randomInvite() {
    var abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var s = "";
    var b = crypto.getRandomValues(new Uint8Array(8));
    for (var i = 0; i < 8; i++) s += abc[b[i] % abc.length];
    return s;
  }

  function ensureTx() {
    if (!state) state = emptyState();
    if (!state.transmissions) state.transmissions = {};
    if (!state.patientTx) state.patientTx = {};
    if (!state.invites) state.invites = [];
    if (!state.planning) state.planning = {};
    if (!state.peopleColors) state.peopleColors = {};
    if (!state.history) state.history = {};
    if (!state.messages) state.messages = [];
    if (!state.feedback) state.feedback = [];
    if (!state.presence) state.presence = {};
    if (!state.blocked) state.blocked = {};
    if (!state.roster) state.roster = [];
  }

  function snippet(text, n) {
    var s = String(text || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    if (s.length <= (n || 90)) return s;
    return s.slice(0, n || 90) + "…";
  }

  function patientTxText(id, day) {
    ensureTx();
    var by = state.patientTx[id];
    var rec = by && by[day];
    return rec && rec.text ? rec.text : "";
  }

  function setPatientTx(id, day, text) {
    ensureTx();
    if (!id) return;
    if (!state.patientTx[id]) state.patientTx[id] = {};
    var now = Date.now();
    state.patientTx[id][day] = { text: String(text || ""), updatedAt: now };
    lastTxMap["p:" + id + ":" + day] = now;
    lastTxReady = true;
    markTxSeen();
  }


  /* Correctif « transmission de la fiche invisible » : le champ « Transmission du jour » de la fiche (state.patientTx) n’était affiché
     dans aucun onglet depuis la 1.52. Il devient une vraie transmission de l’onglet Transmissions (même pile que la transmission rapide),
     avec un id fixe par patient et par jour : une seule ligne mise à jour sur place, sans doublon, identique sur chaque téléphone. */
  var ficheTxLoaded = "";
  var FICHE_TX_SANS_AUTEUR = "Depuis la fiche";
  function ficheTxId(pid, day) { return "ptx:" + String(pid) + ":" + String(day); }
  function postFicheTx(p, day, text) {
    if (!p) return false;
    var rec = ensureDayTx(day);
    var id = ficheTxId(p.id, day);
    var now = Date.now();
    var me = (typeof localDisplayName === "function" ? localDisplayName() : "").slice(0, 24);
    var it = null;
    for (var i = 0; i < rec.items.length; i++) { if (rec.items[i] && rec.items[i].id === id) { it = rec.items[i]; break; } }
    text = String(text || "").trim().slice(0, 800);
    if (!text) {
      if (!it || it.deletedAt) return false;
      it.deletedAt = now; it.updatedAt = now; it.text = ""; delete it.patientName;
    } else if (it) {
      if (!it.deletedAt && String(it.text || "") === text) return false;
      it.text = text; it.from = me; it.updatedAt = now; delete it.deletedAt;
      it.kind = "rapide"; it.patientId = String(p.id); it.patientName = displayName(p).slice(0, 80);
    } else {
      rec.items.push({ id: id, from: me, text: text, t: now, updatedAt: now, kind: "rapide", patientId: String(p.id), patientName: displayName(p).slice(0, 80) });
    }
    bumpDayTx(day);
    if (text && typeof pushPing === "function") pushPing(it ? "txmod" : "tx");
    return true;
  }
  /* Migration idempotente (exécutée à chaque ouverture de l’onglet, sur chaque téléphone) : tout texte de fiche non vide de state.patientTx
     qui n’a pas encore d’élément « ptx:<patient>:<jour> » en reçoit un, avec t = updatedAt d’origine (déterministe : les téléphones convergent
     au merge sans doublon). Un élément qui existe déjà (même supprimé) n’est jamais recréé. Les alertes (kind "alerte") ne sont jamais touchées.
     Pas de bumpDayTx : aucune notification « nouvelle transmission » pour de vieilles données. */
  function adoptFicheTx() {
    ensureTx();
    var changed = false;
    Object.keys(state.patientTx || {}).forEach(function (pid) {
      var p = patientById(pid);
      if (!p) return;
      if (state.deleted && state.deleted[pid] && state.deleted[pid] >= (p.updatedAt || 0)) return;
      var days = state.patientTx[pid] || {};
      Object.keys(days).forEach(function (day) {
        var r0 = days[day];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !r0 || !String(r0.text || "").trim()) return;
        var id = ficheTxId(pid, day);
        var rec = ensureDayTx(day);
        for (var i = 0; i < rec.items.length; i++) { if (rec.items[i] && rec.items[i].id === id) return; }
        var at = r0.updatedAt || 1;
        /* auteur inconnu : patientTx ne garde que { text, updatedAt } ; mention neutre, jamais déduite (ex. auteur de l’alerte du même jour) */
        rec.items.push({ id: id, from: FICHE_TX_SANS_AUTEUR, text: String(r0.text).trim().slice(0, 800), t: at, updatedAt: at, kind: "rapide", patientId: String(pid), patientName: displayName(p).slice(0, 80) });
        changed = true;
      });
    });
    return changed;
  }

  function patientHasVocalToday(pid, day) {
    var rec = state.transmissions && state.transmissions[day || todayISO()];
    if (!rec || !rec.items) return false;
    var i, j;
    for (i = 0; i < rec.items.length; i++) {
      var it = rec.items[i];
      if (!it || it.deletedAt) continue;
      if (it.kind === "reply" || it.replyTo) continue;
      if (String(it.patientId || "") !== String(pid)) continue;
      if (it.kind !== "rapide") continue;
      var linked = String(it.voiceId || "");
      if (!linked) {
        for (j = 0; j < (rec.voices || []).length; j++) {
          var v0 = rec.voices[j];
          if (v0 && !v0.deletedAt && v0.itemId === it.id) linked = v0.id;
        }
      }
      if (!linked) continue;
      var alive = false;
      for (j = 0; j < (rec.voices || []).length; j++) {
        var v = rec.voices[j];
        if (!v || v.deletedAt) continue;
        if (v.id === linked || (v.itemId && v.itemId === it.id)) { alive = true; break; }
      }
      if (alive) return true;
    }
    return false;
  }

  function liveTxItems(rec) {
    var list = (rec && rec.items) || [];
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.id || it.deletedAt) continue;
      if (!String(it.text || "").trim() && !it.voiceId) continue;
      out.push(it);
    }
    return out;
  }

  function txRecHasContent(rec) {
    if (!rec) return false;
    if (String(rec.text || "").trim()) return true;
    if (liveTxItems(rec).length) return true;
    return liveVoices(rec.voices).length > 0;
  }

  function txDayText(rec) {
    var parts = [];
    if (rec && String(rec.text || "").trim()) parts.push(String(rec.text).trim());
    liveTxItems(rec).forEach(function (it) {
      var who = it.from ? it.from + " : " : "";
      var pat = it.patientName ? ("[" + it.patientName + "] ") : "";
      parts.push(who + pat + String(it.text || "").trim());
    });
    return parts.join("\n\n");
  }

  function txStampMap() {
    var m = {};
    var tx = (state && state.transmissions) || {};
    Object.keys(tx).forEach(function (day) {
      var rec = tx[day];
      if (!txRecHasContent(rec)) return;
      m[day] = rec.updatedAt || 0;
    });
    var ptx = (state && state.patientTx) || {};
    Object.keys(ptx).forEach(function (pid) {
      var days = ptx[pid] || {};
      Object.keys(days).forEach(function (day) {
        var rec = days[day];
        if (!rec || !String(rec.text || "").trim()) return;
        m["p:" + pid + ":" + day] = rec.updatedAt || 0;
      });
    });
    return m;
  }

  function maxTxStamp() {
    var max = 0;
    var m = txStampMap();
    Object.keys(m).forEach(function (day) {
      if (m[day] > max) max = m[day];
    });
    return max;
  }

  function seedTxWatch() {
    ensureTx();
    lastTxMap = txStampMap();
    lastTxReady = true;
    lastMsgT = maxOtherMsgT();
    lastMsgReady = true;
  }

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  function b64(buf) {
    var u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf;
    var parts = [];
    var step = 8192;
    for (var i = 0; i < u8.length; i += step) {
      var slice = u8.subarray(i, i + step);
      parts.push(String.fromCharCode.apply(null, slice));
    }
    return btoa(parts.join(""));
  }

  function unb64(str) {
    var s = atob(str);
    var u8 = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  }

  function concat(a, b) {
    var o = new Uint8Array(a.length + b.length);
    o.set(a, 0);
    o.set(b, a.length);
    return o;
  }

  function rememberPin(pin) {
    sessionPin = String(pin || "");
  }

  async function pinSalt(pin) {
    var h = await sha256(new TextEncoder().encode("tournee-mg-salt-v1|" + String(pin)));
    return h.slice(0, 16);
  }

  function payloadToText(raw) {
    if (raw == null) return "";
    if (typeof raw === "string") return raw;
    try {
      if (raw instanceof ArrayBuffer) return new TextDecoder().decode(raw);
      if (raw.buffer && typeof raw.byteLength === "number") {
        return new TextDecoder().decode(new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength));
      }
    } catch (e0) {}
    if (raw.toString) {
      var s = raw.toString("utf8") || raw.toString();
      if (s && s.charAt(0) === "{") return s;
    }
    return "";
  }

  function stateSig(s) {
    if (!s) return "";
    var ids = (s.patients || []).map(function (p) {
      return String(p.id) + ":" + String(p.updatedAt || 0);
    }).sort();
    var doneKeys = Object.keys(s.done || {}).sort();
    var done = doneKeys.map(function (id) {
      var rec = s.done[id] || {};
      return id + ":" + String(rec.t || 0) + ":" + String(rec.d || "");
    });
    return ids.join(",") + "|" + done.join(",") + "|" + JSON.stringify(s.deleted || {}) + "|" + JSON.stringify(s.transmissions || {}) + "|" + JSON.stringify(s.patientTx || {}) + "|" + JSON.stringify(s.planning || {}) + "|" + JSON.stringify(s.peopleColors || {}) + "|" + JSON.stringify(s.history || {}) + "|" + JSON.stringify(s.messages || []) + "|" + JSON.stringify(s.feedback || []) + "|" + JSON.stringify(s.presence || {}) + "|" + JSON.stringify(s.blocked || {}) + "|" + JSON.stringify(s.secu || {}) + "|" + JSON.stringify(s.trials || {}) + "|" + JSON.stringify(s.trial || {}) + "|" + JSON.stringify(s.roles || {}) + "|" + JSON.stringify(s.roster || []) + "|" + JSON.stringify(s.invites || []) + "|" + (s.trialIssuer ? s.trialIssuer.kid + ":" + ((s.trialIssuer.chain || []).length) : "");
  }

  function scheduleMqttFlush() {
    clearTimeout(mqttFlushTimer);
    mqttFlushTimer = setTimeout(function () {
      mqttFlushTimer = null;
      if (!unlocked || !key || !meta) return;
      shareDirty = true;
      persist(true);
    }, 500);
  }

  function loadMeta() {
    try { return JSON.parse(localStorage.getItem(LS_META) || "null"); } catch (e) { return null; }
  }

  function saveMeta() {
    localStorage.setItem(LS_META, JSON.stringify(meta));
  }

  async function sha256(bytes) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  }

  async function pinHash(pin, salt) {
    var p = new TextEncoder().encode(pin);
    return b64(await sha256(concat(salt, p)));
  }

  async function deriveKey(pin, salt, iters) {
    var mat = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(pin),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: iters || PBKDF2_ITERS, hash: "SHA-256" },
      mat,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptState(data, aesKey, salt) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var pt = new TextEncoder().encode(JSON.stringify(data));
    var ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, aesKey, pt);
    return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  }

  async function decryptEnvelope(env, aesKey) {
    var iv = unb64(env.iv);
    var ct = unb64(env.ct);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, aesKey, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  }

  function examples() {
    var t = Date.now();
    return [
      {
        id: uid(),
        prenom: "Camille",
        nom: "Martin",
        tel: "06 12 00 00 01",
        adresse: "12 rue des Lilas, 75011 Paris",
        remarques: "Exemple — interphone 12B",
        example: true,
        updatedAt: t
      },
      {
        id: uid(),
        prenom: "Jordan",
        nom: "Bernard",
        tel: "06 12 00 00 02",
        adresse: "8 avenue du Parc, 69003 Lyon",
        remarques: "Exemple — chien à l’entrée, 3e étage",
        example: true,
        updatedAt: t
      }
    ];
  }

  function displayName(p) {
    return ((p.prenom || "") + " " + (p.nom || "")).trim() || "Sans nom";
  }

  /* 1.99.128-app : numéros du patient pour la bulle 📞 de la carte (pas de champ « fixe » dédié : Patient + famille). */
  function cardPhoneList(p) {
    var out = [];
    if (p.tel && String(p.tel).trim()) out.push({ label: "Portable", tel: String(p.tel).trim() });
    if (p.telFixe && String(p.telFixe).trim()) out.push({ label: "Fixe", tel: String(p.telFixe).trim() });
    (p.famille || []).forEach(function (f) { if (f && f.tel && String(f.tel).trim()) out.push({ label: f.label ? String(f.label) : "Famille", tel: String(f.tel).trim() }); });
    return out;
  }
  function telChoiceKey(e) { if (e.key === "Escape") closeTelChoice(); }
  function closeTelChoice() { var o = document.getElementById("tel-choice"); if (o) o.remove(); document.removeEventListener("keydown", telChoiceKey); }
  function openTelChoice(p, nums) {
    closeTelChoice();
    var ov = document.createElement("div"); ov.id = "tel-choice"; ov.className = "tel-choice"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
    var sh = document.createElement("div"); sh.className = "tel-choice-sheet";
    var t = document.createElement("p"); t.className = "tel-choice-title"; t.textContent = "Appeler · " + cardDisplayName(p); sh.appendChild(t);
    nums.forEach(function (x) {
      var it = document.createElement("a"); it.className = "tel-choice-item"; it.href = telHref(x.tel);
      var l = document.createElement("span"); l.className = "tel-choice-label"; l.textContent = x.label;
      var v = document.createElement("span"); v.className = "tel-choice-num"; v.textContent = x.tel;
      it.appendChild(l); it.appendChild(v);
      it.addEventListener("click", function (e) { e.stopPropagation(); setTimeout(closeTelChoice, 0); });
      sh.appendChild(it);
    });
    var c = document.createElement("button"); c.type = "button"; c.className = "tel-choice-close"; c.textContent = "Fermer";
    c.addEventListener("click", function (e) { e.stopPropagation(); closeTelChoice(); }); sh.appendChild(c);
    ov.appendChild(sh);
    ov.addEventListener("click", function (e) { e.stopPropagation(); if (e.target === ov) closeTelChoice(); });
    document.body.appendChild(ov); document.addEventListener("keydown", telChoiceKey);
  }
  function cardDisplayName(p) {
    return ((p.nom || "") + " " + (p.prenom || "")).trim() || "Sans nom";
  }

  function isFaitToday(id) {
    var rec = state.done[id];
    return !!(rec && rec.d === todayISO());
  }

  function faitTodayIds() {
    var day = todayISO();
    var ids = [];
    Object.keys(state.done).forEach(function (id) {
      if (state.done[id] && state.done[id].d === day) ids.push(id);
    });
    ids.sort();
    return ids;
  }

  function nameMap() {
    var m = {};
    state.patients.forEach(function (p) { m[p.id] = displayName(p); });
    return m;
  }

  function showScreen(id) {
    /* 1.99.8 : arrivée par le lien d’essai → écran unique /essai au lieu de l’accueil ; l’ancien écran « J’ai reçu un essai » aussi */
    if (id === "screen-welcome" && essaiOpenedByLink) { essaiOpenedByLink = false; if (!isStandalone() && (isIosDevice() || onbIsAndroid())) { installGatePending = "essai"; } else { essaiGo(); return; } }
    if (id === "screen-beta") { essaiOpenedByLink = false; id = "screen-essai"; }
    ["screen-welcome", "screen-essai", "screen-pin", "screen-join", "screen-existing", "screen-beta", "screen-app", "screen-cgu", "screen-cabs"].forEach(function (s) {
      if ($(s)) $(s).hidden = s !== id;
    });
    if (id === "screen-join") syncJoinRole();
    if (id === "screen-welcome") { try { renderWelcomeOnb(); } catch (eW) {} }
  }
  /* 1.99.25 : « Rejoindre » en deux temps : d’abord le PIN (et le lien), le choix du rôle apparaît ensuite */
  function syncJoinRole() {
    var f = $("join-role"), p = $("join-pin");
    if (f && p) f.hidden = String(p.value || "").replace(/\D/g, "").length < 4;
  }

  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  function setPinDots() {
    var el = $("pin-dots");
    el.innerHTML = "";
    var n = isCreatePinMode() ? NEW_CABINET_PIN_LEN : Math.max(4, pinBuf.length);
    if (pinMode === "unlock" && boundPinLen() === NEW_CABINET_PIN_LEN) n = NEW_CABINET_PIN_LEN; /* nouveau cabinet : 6 points */
    if (n > 6) n = 6;
    for (var i = 0; i < n; i++) {
      var s = document.createElement("span");
      if (i < pinBuf.length) s.className = "on";
      el.appendChild(s);
    }
    try { onbPinSync(); } catch (eO) {}
  }

  function openPin(mode, title, hint) {
    resetPinTheme();
    pinMode = mode;
    pinBuf = "";
    $("pin-title").textContent = title;
    $("pin-hint").textContent = hint;
    $("pin-error").hidden = true;
    $("pin-back").hidden = mode === "unlock";
    if ($("btn-pin-forgot")) $("btn-pin-forgot").hidden = !(mode === "unlock" && loadMeta2());
    if ($("pin-join")) $("pin-join").hidden = mode !== "unlock";
    setPinDots();
    showScreen("screen-pin");
  }

  $("keypad").addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    var k = b.getAttribute("data-k");
    if (k === "back") {
      pinBuf = pinBuf.slice(0, -1);
    } else if (k === "ok") {
      submitPin();
      return;
    } else if (pinBuf.length < 6) {
      pinBuf += k;
    }
    $("pin-error").hidden = true;
    setPinDots();
  });

  /* 1.96 : 6 chiffres exigés UNIQUEMENT à la création d’un nouveau cabinet (setup / confirm).
     Déverrouillage, jonction, changement et récupération de PIN : inchangés (4 à 6 chiffres), aucun cabinet existant n’est touché. */
  function isCreatePinMode() { return pinMode === "setup" || pinMode === "confirm"; }

  /* PIN : délai progressif après échecs (3 échecs puis 15 s, 30 s, 1 min… jusqu'à 15 min), gardé sur ce téléphone. */
  function pinTries() {
    try { var t = JSON.parse(localStorage.getItem(LS_PIN_TRIES) || "null"); return t && typeof t.n === "number" ? t : { n: 0, until: 0 }; } catch (e) { return { n: 0, until: 0 }; }
  }
  function pinFail() {
    var t = pinTries();
    t.n += 1;
    t.until = t.n >= 3 ? Date.now() + Math.min(900000, 15000 * Math.pow(2, t.n - 3)) : 0;
    try { localStorage.setItem(LS_PIN_TRIES, JSON.stringify(t)); } catch (e) {}
    return t;
  }
  function pinOkReset() { try { localStorage.removeItem(LS_PIN_TRIES); } catch (e) {} }
  function pinWaitMs() {
    var t = pinTries();
    return t.until && Date.now() < t.until ? t.until - Date.now() : 0;
  }
  function pinWaitLabel(ms) {
    var s = Math.ceil(ms / 1000);
    return s < 60 ? s + " s" : Math.ceil(s / 60) + " min";
  }

  async function submitPin() {
    if (isCreatePinMode() && pinBuf.length < NEW_CABINET_PIN_LEN) {
      $("pin-error").textContent = "Pour un nouveau cabinet, le PIN doit faire 6 chiffres.";
      $("pin-error").hidden = false;
      return;
    }
    if (pinBuf.length < 4) {
      $("pin-error").textContent = "Le PIN doit faire 4 à 6 chiffres.";
      $("pin-error").hidden = false;
      return;
    }
    if (pinMode === "unlock" || pinMode === "change-old") {
      var waitPin = pinWaitMs();
      if (waitPin > 0) {
        $("pin-error").textContent = "Trop d’essais. Réessayez dans " + pinWaitLabel(waitPin) + ".";
        $("pin-error").hidden = false;
        pinBuf = "";
        setPinDots();
        return;
      }
    }
    if (pinMode === "setup") {
      pinFirst = pinBuf;
      openPin("confirm", "Confirmez le PIN", "Retapez le même code.");
      return;
    }
    if (pinMode === "confirm") {
      if (pinBuf !== pinFirst) {
        $("pin-error").textContent = "Les codes ne correspondent pas.";
        $("pin-error").hidden = false;
        pinBuf = "";
        setPinDots();
        return;
      }
      await createCabinet(pinBuf);
      return;
    }
    if (pinMode === "change-old") {
      if (!isAdmin()) {
        toast("Seul un administrateur peut changer le PIN.");
        showScreen("screen-app");
        return;
      }
      var okOld = false;
      var m2o = loadMeta2();
      if (m2o) {
        try { await unwrapWithPin(m2o.wrap, pinBuf); okOld = true; } catch (eO) { okOld = false; }
      } else {
        okOld = (await pinHash(pinBuf, unb64(meta.salt))) === meta.pinHash;
      }
      if (!okOld) {
        pinFail();
        $("pin-error").textContent = "PIN incorrect.";
        $("pin-error").hidden = false;
        pinBuf = "";
        setPinDots();
        return;
      }
      pinOkReset();
      openPin("change-setup", "Nouveau PIN", secu ? "4 à 6 chiffres, pour ce téléphone." : "4 à 6 chiffres, commun à toutes les associées.");
      return;
    }
    if (pinMode === "rec-setup") {
      pinFirst = pinBuf;
      openPin("rec-confirm", "Confirmez le nouveau PIN", "Retapez le même code.");
      return;
    }
    if (pinMode === "rec-confirm") {
      if (pinBuf !== pinFirst) {
        $("pin-error").textContent = "Les codes ne correspondent pas.";
        $("pin-error").hidden = false;
        pinBuf = "";
        setPinDots();
        return;
      }
      await finishRecovery(pinBuf);
      return;
    }
    if (pinMode === "change-setup") {
      pinFirst = pinBuf;
      openPin("change-confirm", "Confirmez le nouveau PIN", "Retapez le même code.");
      return;
    }
    if (pinMode === "change-confirm") {
      if (pinBuf !== pinFirst) {
        $("pin-error").textContent = "Les codes ne correspondent pas.";
        $("pin-error").hidden = false;
        pinBuf = "";
        setPinDots();
        return;
      }
      await applyNewPin(pinBuf);
      return;
    }
    await unlockWithPin(pinBuf);
  }

  $("pin-back").addEventListener("click", function () {
    pinFirst = "";
    pinBuf = "";
    if (String(pinMode).indexOf("rec-") === 0) {
      recCkPending = null;
      openBoundPin();
      return;
    }
    if (String(pinMode).indexOf("change") === 0 && unlocked) {
      showScreen("screen-app");
      return;
    }
    showScreen("screen-welcome");
  });

  /* 1.99.25 : « Démarrer l’essai de 14 jours » (accueil, lien /essai, site) : CGU (si pas encore acceptées) puis PIN, sans écran intermédiaire. */
  $("btn-create").addEventListener("click", function () {
    if (!cguAccepted()) { cguNext = "essai"; openCgu(false); return; }
    essaiGo();
  });
  function essaiShowScreen() {
    if ($("essai-error")) $("essai-error").hidden = true;
    showScreen("screen-essai");
    try { if (!/\/essai\/?$/.test(location.pathname)) history.replaceState(null, "", location.pathname + location.search + "#essai"); } catch (e) {}
  }
  if ($("btn-essai-back")) $("btn-essai-back").addEventListener("click", function () {
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    $("screen-essai").hidden = true; $("screen-welcome").hidden = false;
  });
  function essaiGo() {
    if (!canCreateCabinet()) {
      toast("Pour créer un cabinet, il faut un essai offert par une IDEL qui utilise Vydel.");
      showScreen("screen-beta");
      return;
    }
    pinFirst = "";
    openPin("setup", "Choisissez un PIN à 6 chiffres", "6 chiffres, à partager seulement avec les personnes de votre cabinet. Essai gratuit de 14 jours.");
  }
  if ($("btn-essai-go")) $("btn-essai-go").addEventListener("click", essaiGo);

  function holdToReveal(el, btn, msg) {
    if (!el || !btn) return;
    var hold = null;
    function start() {
      if (hold) clearTimeout(hold);
      hold = setTimeout(function () {
        hold = null;
        if (btn && btn.id === "btn-change-pin" && !isAdmin()) {
          toast("Seul un administrateur peut changer le PIN.");
          return;
        }
        btn.hidden = false;
        toast(msg);
      }, 2800);
    }
    function stop() {
      if (hold) { clearTimeout(hold); hold = null; }
    }
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("mousedown", start);
    el.addEventListener("touchend", stop);
    el.addEventListener("touchcancel", stop);
    el.addEventListener("mouseup", stop);
    el.addEventListener("mouseleave", stop);
    el.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  // vydel-app : plus de mode urgence caché sur l’accueil (création libre)
  if (false)
  (function () {
    var el = $("welcome-title");
    if (!el) return;
    var hold = null;
    function arm() {
      if (hold) clearTimeout(hold);
      hold = setTimeout(function () {
        hold = null;
        emergencyCreate = true;
      }, 2800);
    }
    function stop() { if (hold) { clearTimeout(hold); hold = null; } }
    el.addEventListener("touchstart", arm, { passive: true });
    el.addEventListener("mousedown", arm);
    el.addEventListener("touchend", stop);
    el.addEventListener("touchcancel", stop);
    el.addEventListener("mouseup", stop);
    el.addEventListener("mouseleave", stop);
  })();
  holdToReveal($("app-title"), $("btn-change-pin"), "Mode urgence : le menu a une option de plus.");
  holdToReveal($("btn-menu"), $("btn-change-pin"), "Mode urgence : le menu a une option de plus.");

  $("btn-join").addEventListener("click", function () {
    if (!cguAccepted()) { cguNext = "join"; openCgu(false); return; }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="join-role"]'), function (x) { x.checked = false; });
    $("join-error").hidden = true;
    $("join-pin").value = "";
    showScreen("screen-join");
  });
  $("btn-join-back").addEventListener("click", function () {
    /* Multi-cabinets : depuis une invitation reçue sur un téléphone qui a déjà son cabinet, retour à ce cabinet. */
    if (joinAsExtra) { joinAsExtra = false; pendingInvite = null; continueAfterCgu(); return; }
    showScreen("screen-welcome");
  });
  $("btn-join-go").addEventListener("click", joinCabinet);

  if ($("btn-existing")) $("btn-existing").addEventListener("click", function () {
    if (typeof cguAccepted === "function" && !cguAccepted()) { cguNext = "existing"; openCgu(false); return; }
    openExistingCabinet();
  });
  if ($("btn-existing-back")) $("btn-existing-back").addEventListener("click", function () { showScreen("screen-welcome"); });
  if ($("btn-existing-go")) $("btn-existing-go").addEventListener("click", recoverExistingCabinet);
  $("join-pin").addEventListener("input", syncJoinRole);

  /* —— « Rejoindre avec une invitation » : accueil, cabinets, PIN, menu. Lien collé ou code court, puis PIN. —— */
  function openJoinInvitation() {
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if (unlocked) lockNow();
    var m0 = loadMeta();
    joinAsExtra = !!(loadMeta2() || (m0 && m0.pinHash));
    pendingInvite = null;
    Array.prototype.forEach.call(document.querySelectorAll('input[name="join-role"]'), function (x) { x.checked = false; });
    if ($("join-error")) $("join-error").hidden = true;
    if ($("join-pin")) $("join-pin").value = "";
    if ($("join-invite")) $("join-invite").value = "";
    showScreen("screen-join");
  }
  ["btn-join-menu", "pin-join", "btn-cabs-join"].forEach(function (id) {
    if ($(id)) $(id).addEventListener("click", openJoinInvitation);
  });
  /* « Coller » : le presse-papiers n’est lu qu’au toucher de ce bouton. Sinon (refus, navigateur) : collage à la main. */
  if ($("btn-join-paste")) $("btn-join-paste").addEventListener("click", function () {
    var f = $("join-invite"), er = $("join-error");
    function manual() {
      er.textContent = "Collage automatique impossible : touchez longuement le champ « Invitation », puis « Coller ». Vous pouvez aussi taper le code.";
      er.hidden = false;
      try { f.focus(); } catch (eF) {}
    }
    if (!(navigator.clipboard && navigator.clipboard.readText)) { manual(); return; }
    navigator.clipboard.readText().then(function (t) {
      t = String(t || "").trim();
      if (!t) { er.textContent = "Le presse-papiers est vide. Copiez d’abord le message d’invitation."; er.hidden = false; return; }
      f.value = t.slice(0, 2000);
      pendingInvite = (pendingInvite && pendingInvite.sc) ? null : pendingInvite;
      er.hidden = true;
    }).catch(manual);
  });
  /* Lien d’invitation de la même origine reçu pendant que l’appli est déjà ouverte (capture de lien Android) : même chemin que l’ouverture. */
  window.addEventListener("hashchange", function () {
    try {
      var h = String(location.hash || "");
      if (h.indexOf("vj=") === -1 && h.indexOf("vi=") === -1) return;
      var inv = parseInvite(h);
      if (!inv) return;
      if (!inv.vi) inv.raw = h.slice(h.indexOf("vj=") + 3);
      pendingInvite = inv;
      history.replaceState(null, "", location.pathname + location.search);
      if (!cguAccepted()) return;
      if (unlocked) lockNow();
      continueAfterCgu();
    } catch (eH) {}
  });


  function newShareId() {
    var b = crypto.getRandomValues(new Uint8Array(8));
    var s = "";
    for (var i = 0; i < 8; i++) s += ("0" + b[i].toString(16)).slice(-2);
    return s;
  }

  function stopMqtt() {
    mqttLive = false;
    if (mqttHandle) {
      try { mqttHandle.close(); } catch (e) {}
      mqttHandle = null;
    }
    mqttTopicId = null;
  }

  function markShare(ok, err) {
    if (!meta) return;
    meta.shareOk = !!ok;
    meta.shareErr = ok ? "" : (err || "");
    saveMeta();
    showShareBanner();
    render();
  }

  function handleSharePayload(raw, onEnv, src, sub) {
    try {
      var env = JSON.parse(payloadToText(raw) || "{}");
      if (!env) return;
      if (src === "old") {
        handleOldPayload(env, sub || "");
        return;
      }
      if (env.kind === "moved") {
        if (!secu && unlocked) showMovedNotice();
        return;
      }
      if (env.kind === "ph") {
        phOnMsg(env).catch(function () {});
        return;
      }
      if (env.kind === "rec") {
        handleRecEnv(env);
        return;
      }
      if (env.kind === "voix") {
        if (env.vid) mainVoiceSeen[env.vid] = true;
        applyVoiceEnv(env);
        return;
      }
      if (!env.ct) return;
      if (onEnv) onEnv(env);
      if (unlocked && key) {
        clearTimeout(mainSettleTimer); mainSettleTimer = null;
        mainEnvPending++;
        Promise.resolve(applyRemoteEnv(env, true)).catch(function (eA) { syncLog("remote-apply-failed", eA && eA.message); }).then(function () {
          mainEnvPending = Math.max(0, mainEnvPending - 1);
        });
      }
    } catch (e) { syncLog("share-payload-failed", e && e.message); }
  }

  function startMqtt(id, onEnv) {
    if (!id) return;
    /* Sécurité : un cabinet sécurisé ne parle qu'au relais Vydel (salle du cabinet).
       Les brokers publics ne servent plus qu'à la migration legacy bornée :
       l'ancien sujet dérivé du PIN, pendant la transition (14 jours max, puis vidé),
       ou le sujet d'un cabinet pas encore sécurisé (jusqu'à sa sécurisation). */
    var bridgeId = (secu && secu.old && !secu.closed && secu.topic === id) ? secu.old.topic : "";
    var legacyId = secu ? bridgeId : id;
    var handleId = id + (bridgeId ? "|" + bridgeId : "");
    if (mqttHandle && mqttTopicId === handleId) return;
    stopMqtt();
    mqttTopicId = handleId;
    resetMainGate("start");
    var topic = "tournee/" + id;
    var oldTopic = bridgeId ? "tournee/" + bridgeId : "";
    var legacyTopic = legacyId ? "tournee/" + legacyId : "";
    function route(t, payload, cb) {
      t = String(t || "");
      if (oldTopic && (t === oldTopic || t.indexOf(oldTopic + "/voix/") === 0)) {
        handleSharePayload(payload, null, "old", t === oldTopic ? "" : t.slice(oldTopic.length + 6));
        return;
      }
      handleSharePayload(payload, cb, "main");
    }
    var first = onEnv || null;
    var eatFirst = function (env) {
      if (!first) return;
      var f = first;
      first = null;
      f(env);
    };
    var client = null, rc = null, lite = null, liteLive = false;
    function anyLive() { return !!((client && client.connected) || (rc && rc.connected) || liteLive); }
    function onLive() {
      mqttLive = true;
      outboxTries = 0;
      setTimeout(refreshSyncUi, 0);
      markShare(true, "");
      shareDirty = true;
      scheduleMqttFlush();
      setTimeout(function () { touchPresence(true); }, 300);
      setTimeout(function () { checkSecuClose(); }, 5000);
      recOnConnect();
      phOnConnect();
    }
    function attachRelay(c) {
      c.on("connect", function () {
        /* 1.99.119 : réarmer le gate à CHAQUE reconnexion, pas seulement à startMqtt :
           sinon la présence/flush republie l'état local périmé par-dessus le retained
           (patients ajoutés pendant la coupure effacés, planning/messages déjà locaux intacts). */
        resetMainGate("relay-connect");
        try {
          c.subscribe(topic);
          c.subscribe(topic + "/voix/+");
          c.subscribe(topic + "/rec");
          c.subscribe(topic + "/ph");
        } catch (eS) {}
        onLive();
      });
      c.on("ready", function () { if (!mainEnvPending) noteRelayProof("relay-ready"); else syncLog("gate-ready-wait-merge", ""); });
      c.on("message", function (t, payload) { route(t, payload, eatFirst); });
      c.on("error", function () {});
      c.on("close", function () { mqttLive = anyLive(); refreshSyncUi(); });
      c.on("offline", function () { mqttLive = anyLive(); refreshSyncUi(); });
      c.on("reconnect", function () { mqttLive = anyLive(); refreshSyncUi(); });
    }
    function attachLegacy(c) {
      c.on("connect", function () {
        resetMainGate("legacy-connect");
        try {
          c.subscribe(legacyTopic, function (err) { if (!err && !mainEnvPending) noteRelayProof("legacy-suback"); });
          c.subscribe(legacyTopic + "/voix/+");
          if (!secu) { c.subscribe(legacyTopic + "/rec"); c.subscribe(legacyTopic + "/ph"); }
        } catch (eS) {}
        onLive();
      });
      c.on("message", function (t, payload) { route(t, payload, eatFirst); });
      c.on("error", function () {});
      c.on("close", function () { mqttLive = anyLive(); refreshSyncUi(); });
      c.on("offline", function () { mqttLive = anyLive(); refreshSyncUi(); });
      c.on("reconnect", function () { mqttLive = anyLive(); refreshSyncUi(); });
    }
    if (secu && RELAIS_URL && secu.topic === id && secu.ckRaw) {
      rc = relaisConnect(id, secu.ckRaw);
      attachRelay(rc);
    }
    if (legacyTopic) {
      if (window.mqtt && mqtt.connect) {
        var uidx = 0;
        var go = function () {
          if (uidx >= MQTT_URLS.length) {
            if (!anyLive()) markShare(false, "mqtt");
            return;
          }
          var url = MQTT_URLS[uidx++];
          try {
            client = mqtt.connect(url, {
              protocolVersion: 4,
              connectTimeout: 8000,
              reconnectPeriod: 5000,
              clean: true,
              clientId: "t" + Math.random().toString(16).slice(2, 10)
            });
          } catch (eC) { go(); return; }
          attachLegacy(client);
          var timer = setTimeout(function () {
            if (meta && meta.shareOk) return;
            try { client.end(true); } catch (eE) {}
            go();
          }, 9000);
          client.on("connect", function () { clearTimeout(timer); });
        };
        go();
      } else if (window.TourneeMqtt) {
        lite = window.TourneeMqtt.connect(
          MQTT_URLS,
          legacyTopic,
          function (payload) { handleSharePayload(payload, eatFirst, secu ? "old" : "main", ""); },
          function () { liteLive = true; onLive(); },
          function () { liteLive = false; if (!anyLive()) markShare(false, "mqtt"); }
        );
      }
    }
    if (!rc && !legacyTopic) markShare(false, "mqtt");
    var pubAll = function (full, text, retain, onAck) {
      var mine = full === topic || full.indexOf(topic + "/") === 0;
      var legacy = !!legacyTopic && (full === legacyTopic || full.indexOf(legacyTopic + "/") === 0);
      var ks = [];
      if (mine && secu) { if (rc && rc.connected) ks = [rc]; }
      else if (mine || legacy) { if (client && client.connected) ks = [client]; }
      if (!ks.length && lite && liteLive && (legacy || (mine && !secu))) {
        var okLite = false;
        try {
          if (full === legacyTopic) okLite = lite.publish(text, retain);
          else if (full.indexOf(legacyTopic + "/") === 0) okLite = lite.publishTo(full.slice(legacyTopic.length + 1), text, retain);
        } catch (eL) { okLite = false; }
        if (okLite && onAck) onAck(null);
        return !!okLite;
      }
      if (!ks.length) return false;
      var fired = false, errs = 0, sent = false;
      var one = function (err) {
        if (fired) return;
        if (!err) { fired = true; if (onAck) onAck(null); return; }
        if (++errs >= ks.length) { fired = true; if (onAck) onAck(err); }
      };
      ks.forEach(function (k) {
        try { k.publish(full, text, { retain: retain !== false, qos: 1 }, one); sent = true; } catch (eP) { one(eP); }
      });
      return sent;
    };
    mqttHandle = {
      acks: true,
      publish: function (text, retain, onAck) { return pubAll(topic, text, retain, onAck); },
      publishTo: function (sub, text, retain) { return pubAll(topic + "/" + sub, text, retain, null); },
      /* Ancien sujet « pont » uniquement : tout autre sujet hors cabinet est refusé. */
      publishRaw: function (full, text, retain) { return pubAll(full, text, retain, null); },
      close: function () {
        try { if (client) client.end(true); } catch (eX) {}
        try { if (rc) rc.end(true); } catch (eY) {}
        try { if (lite) lite.close(); } catch (eZ) {}
        client = null;
        rc = null;
        lite = null;
        liteLive = false;
      }
    };
  }

  function waitMqttEnv(id, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var to = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error("timeout"));
      }, ms || 12000);
      startMqtt(id, function (env) {
        if (done) return;
        done = true;
        clearTimeout(to);
        resolve(env);
      });
    });
  }


  async function pinTopicId(pin) {
    var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("tournee-mg-v1|" + String(pin)));
    var u = new Uint8Array(buf);
    var s = "";
    for (var i = 0; i < 12; i++) s += ("0" + u[i].toString(16)).slice(-2);
    return s;
  }


  /* —— Relais Vydel (1.99.13) ——
     Une salle par cabinet, ouverte avec un jeton dérivé de la clé du cabinet (SHA-256) : seuls les téléphones qui ont
     la clé peuvent lire, écrire ou effacer. Le relais ne reçoit que l’état déjà chiffré. Interface d’un client mqtt.js
     (on / subscribe / publish / end / connected), limitée aux sujets « tournee/<sujet>… » du cabinet. */
  var relaisKeys = {};
  function relaisRemember(topic, ckRaw) { if (topic && ckRaw) relaisKeys[String(topic)] = ckRaw; }
  function relaisKeyFor(topic) {
    if (secu && secu.topic === topic && secu.ckRaw) return secu.ckRaw;
    return relaisKeys[String(topic)] || null;
  }
  async function relaisToken(topic, ckRaw) {
    var h = await crypto.subtle.digest("SHA-256", concat(new TextEncoder().encode("vydel-relais-v1|" + topic + "|"), ckRaw));
    var u = new Uint8Array(h), t = "";
    for (var i = 0; i < u.length; i++) t += ("0" + u[i].toString(16)).slice(-2);
    return t;
  }
  function relaisConnect(topicId, ckRaw, opts) {
    opts = opts || {};
    var base = "tournee/" + topicId;
    var ev = {}, ws = null, closed = false, seq = 0, pend = {}, retry = 0, timer = null, ping = null;
    function emit(n, a, b) { (ev[n] || []).slice().forEach(function (f) { try { f(a, b); } catch (e) {} }); }
    function failPending() { Object.keys(pend).forEach(function (k) { var f = pend[k]; delete pend[k]; try { f(new Error("relais")); } catch (e) {} }); }
    var c = {
      relais: true,
      connected: false,
      on: function (n, f) { (ev[n] = ev[n] || []).push(f); return c; },
      subscribe: function (t, o, cb) { if (typeof o === "function") cb = o; if (cb) setTimeout(function () { cb(null); }, 0); return c; },
      publish: function (t, m, o, cb) {
        if (typeof o === "function") { cb = o; o = {}; }
        o = o || {};
        t = String(t);
        var sub;
        if (t === base) sub = "";
        else if (t.indexOf(base + "/") === 0) sub = t.slice(base.length + 1);
        else { if (cb) cb(new Error("sujet")); return c; }
        if (!c.connected || !ws) { if (cb) cb(new Error("hors ligne")); return c; }
        var i = ++seq;
        if (cb) pend[i] = cb;
        try { ws.send(JSON.stringify({ t: "p", s: sub, m: payloadToText(m) || String(m == null ? "" : m), r: o.retain === false ? 0 : 1, i: i })); } catch (eS) { delete pend[i]; if (cb) cb(eS); }
        return c;
      },
      end: function () {
        closed = true;
        clearTimeout(timer);
        clearInterval(ping);
        c.connected = false;
        failPending();
        try { if (ws) ws.close(1000); } catch (e) {}
        ws = null;
      }
    };
    function later() {
      if (closed || opts.once) { if (opts.once && !closed) emit("close"); return; }
      clearTimeout(timer);
      timer = setTimeout(open, Math.min(30000, 2000 * Math.pow(2, Math.min(retry++, 4))));
    }
    async function open() {
      if (closed) return;
      var tok;
      try { tok = await relaisToken(topicId, ckRaw); } catch (eT) { return; }
      if (closed) return;
      var me;
      try { me = new WebSocket(RELAIS_URL + "/ws", ["vydel-relais-v1", "t" + tok]); } catch (eW) { later(); return; }
      ws = me;
      me.onopen = function () {
        if (me !== ws) return;
        retry = 0;
        c.connected = true;
        emit("connect");
        clearInterval(ping);
        ping = setInterval(function () { try { if (me.readyState === 1) me.send("ping"); } catch (e) {} }, 25000);
      };
      me.onmessage = function (e) {
        if (me !== ws || e.data === "pong") return;
        var d;
        try { d = JSON.parse(e.data); } catch (eJ) { return; }
        if (d.t === "m") emit("message", d.s ? base + "/" + d.s : base, String(d.m == null ? "" : d.m));
        else if (d.t === "a" && d.i != null && pend[d.i]) { var f = pend[d.i]; delete pend[d.i]; f(d.e ? new Error(d.e) : null); }
        else if (d.t === "r") emit("ready");
      };
      me.onclose = function () {
        if (me !== ws) return;
        var was = c.connected;
        c.connected = false;
        clearInterval(ping);
        ws = null;
        failPending();
        if (was) emit("close"); else emit("error", new Error("relais"));
        emit("offline");
        later();
      };
      me.onerror = function () {};
    }
    open();
    return c;
  }

  /* —— Sécurité v2 (1.91) : clé cabinet aléatoire + sujet aléatoire ——
     Le PIN ne sert plus qu’à déverrouiller CE téléphone (il emballe la clé localement).
     Ancien sujet (dérivé du PIN) gardé en « pont » pendant la transition, puis vidé. */
  var LS_META2 = cabLs("tournee.meta2");
  var LS_ENC2 = cabLs("tournee.enc2");
  var WRAP_ITERS = 600000;
  var SECU_GRACE_MS = 14 * 86400000;
  var secu = null; /* { topic, ck, ckRaw, at, old: { topic, salt, key, raw } | null, closed } */
  var localLegacyKey = null;
  var pendingInvite = null;
  var bridgeTimer = null;
  var lastOldHadPtr = false;
  var ownCts = [];
  var secuBusy = false;
  var oldVoiceIds = {};
  var mainVoiceSeen = {};
  var legacySeq = 0;
  var movedShown = false;
  var mainSynced = false; /* preuve reçue sur CETTE connexion : retained fusionné ou preuve relais explicite */
  var mainProof = "";
  var mainConnGen = 0;
  var mainEnvPending = 0;
  var mainSyncTimer = null;
  var mainGateTimer = null;
  var mainSettleTimer = null;
  var mainRecoverGen = -1;
  var lastRemotePatients = null; /* id -> patient vivant vu (fusionné ou local), garde anti-régression */
  var LS_PATIENTS_GUARD = cabLs("tournee.patientsGuard");
  var LS_SYNC_LOG = cabLs("tournee.syncLog");
  var guardSig = "";
  var guardLoadedFor = "";
  function syncLog(event, detail) {
    try {
      var line = { t: Date.now(), v: APP_VER, e: String(event || "").slice(0, 48), d: String(detail || "").slice(0, 120), gen: mainConnGen, proof: mainProof || "" };
      if (window.console && console.warn) console.warn("[Vydel sync]", line.e, line.d);
      var arr = [];
      try { arr = JSON.parse(localStorage.getItem(LS_SYNC_LOG) || "[]"); } catch (eL) { arr = []; }
      if (!Array.isArray(arr)) arr = [];
      arr.push(line);
      localStorage.setItem(LS_SYNC_LOG, JSON.stringify(arr.slice(-30)));
    } catch (e) {}
  }
  function guardUnion(patients, deleted) {
    if (!lastRemotePatients) lastRemotePatients = {};
    (patients || []).forEach(function (p) {
      if (!p || !p.id) return;
      if (deleted && deleted[p.id] && deleted[p.id] >= (p.updatedAt || 0)) { delete lastRemotePatients[p.id]; return; }
      var prev = lastRemotePatients[p.id];
      if (!prev || (p.updatedAt || 0) >= (prev.updatedAt || 0)) {
        try { lastRemotePatients[p.id] = JSON.parse(JSON.stringify(p)); } catch (e) {}
      }
    });
    Object.keys(deleted || {}).forEach(function (id) {
      var p = lastRemotePatients[id];
      if (p && deleted[id] >= (p.updatedAt || 0)) delete lastRemotePatients[id];
    });
  }
  function persistPatientsGuard() {
    try {
      if (!key || !meta || !lastRemotePatients) return;
      var list = Object.keys(lastRemotePatients).map(function (id) { return lastRemotePatients[id]; });
      var sig = list.map(function (p) { return p.id + ":" + (p.updatedAt || 0); }).sort().join(",");
      if (sig === guardSig) return;
      guardSig = sig;
      sealState({ patients: list, at: Date.now() }).then(function (env) {
        try { localStorage.setItem(LS_PATIENTS_GUARD, JSON.stringify({ v: 1, env: env })); }
        catch (eQ) { syncLog("guard-save-failed", eQ && eQ.name); }
      }).catch(function (eS) { guardSig = ""; syncLog("guard-seal-failed", eS && eS.message); });
    } catch (e) { syncLog("guard-save-failed", e && e.message); }
  }
  function noteRemotePatients(remote) {
    guardUnion((remote && remote.patients) || [], (remote && remote.deleted) || {});
    persistPatientsGuard();
  }
  function noteLocalPatients() {
    if (!state || !Array.isArray(state.patients)) return;
    guardUnion(state.patients, state.deleted || {});
    persistPatientsGuard();
  }
  async function loadPatientsGuard() {
    var topic = (meta && meta.blobId) || "";
    if (!key || !topic || guardLoadedFor === topic) return 0;
    guardLoadedFor = topic;
    try {
      var raw = JSON.parse(localStorage.getItem(LS_PATIENTS_GUARD) || "null");
      if (!raw || !raw.env || !raw.env.ct) return 0;
      var data = await decryptEnvelope(raw.env, secu ? secu.ck : key);
      if (!data || !Array.isArray(data.patients)) { syncLog("guard-load-invalid", ""); return 0; }
      guardUnion(data.patients, (state && state.deleted) || {});
      var n = restoreRemotePatients();
      if (n) { syncLog("guard-restored", String(n)); try { render(); } catch (eR) {} }
      return n;
    } catch (e) { syncLog("guard-load-failed", e && e.message); return 0; }
  }
  function restoreRemotePatients() {
    if (!lastRemotePatients || !state || !Array.isArray(state.patients)) return 0;
    var byId = {};
    state.patients.forEach(function (p, i) { if (p && p.id) byId[p.id] = i; });
    var n = 0;
    Object.keys(lastRemotePatients).forEach(function (id) {
      if (state.deleted && state.deleted[id] && state.deleted[id] >= (lastRemotePatients[id].updatedAt || 0)) return;
      if (byId[id] == null) {
        state.patients.push(JSON.parse(JSON.stringify(lastRemotePatients[id])));
        n++;
      } else if ((lastRemotePatients[id].updatedAt || 0) > (state.patients[byId[id]].updatedAt || 0)) {
        state.patients[byId[id]] = JSON.parse(JSON.stringify(lastRemotePatients[id]));
        n++;
      }
    });
    return n;
  }
  function resetMainGate(reason) {
    mainConnGen++;
    mainSynced = false;
    mainProof = "";
    mainEnvPending = 0;
    clearTimeout(mainSettleTimer); mainSettleTimer = null;
    clearTimeout(mainSyncTimer); mainSyncTimer = null;
    armMainSyncDiagnostic();
    syncLog("gate-reset", reason || "");
  }
  function markMainSynced(proof) {
    if (!proof) { syncLog("gate-proof-refused", "sans preuve"); return false; }
    if (mainSynced) return true;
    mainSynced = true;
    mainProof = String(proof);
    clearTimeout(mainSyncTimer); mainSyncTimer = null;
    clearTimeout(mainSettleTimer); mainSettleTimer = null;
    syncLog("gate-open", mainProof);
    if (shareDirty && unlocked && key && meta) scheduleMqttFlush();
    return true;
  }
  /* Preuve relais : « ready » (relais) ou suback (legacy) ne suffit pas seul.
     On laisse une fenêtre d'apaisement : tout retained qui arrive l'annule et
     devra être fusionné ; sans retained pendant cette fenêtre, le relais a
     prouvé un retained vide pour cette connexion. Jamais de timeout seul. */
  function noteRelayProof(kind) {
    if (mainSynced) return;
    var gen = mainConnGen;
    clearTimeout(mainSettleTimer);
    mainSettleTimer = setTimeout(function () {
      mainSettleTimer = null;
      if (gen !== mainConnGen || mainSynced) return;
      if (mainEnvPending) { syncLog("gate-proof-wait-merge", kind); return; }
      markMainSynced(kind + "-empty");
    }, 1500);
  }
  function armMainSyncDiagnostic() {
    clearTimeout(mainSyncTimer);
    var gen = mainConnGen;
    mainSyncTimer = setTimeout(function () {
      mainSyncTimer = null;
      if (gen !== mainConnGen || mainSynced) return;
      /* Diagnostic seulement : le timeout n'ouvre JAMAIS le gate. */
      syncLog("gate-timeout-no-proof", "pending=" + mainEnvPending);
      recoverMainGate(gen);
    }, 10000);
  }
  function armMainSyncTimeout() { armMainSyncDiagnostic(); }
  async function recoverMainGate(gen) {
    if (mainSynced || gen !== mainConnGen || mainRecoverGen === gen) return;
    mainRecoverGen = gen;
    try {
      if (secu && secu.topic && secu.ckRaw && typeof peekAllRelays === "function") {
        var got = await peekAllRelays(secu.topic, 12000, secu.ckRaw);
        if (got && got.env) { await applyRemoteEnv(got.env, true); if (!mainSynced) syncLog("gate-recover-merge-failed", ""); return; }
      }
    } catch (e) {
      if (e && e.code === "empty" && gen === mainConnGen && !mainEnvPending) { markMainSynced("relay-peek-empty"); return; }
      syncLog("gate-recover-failed", (e && (e.code || e.message)) || "");
    }
  }

  function loadMeta2() {
    try { var m = JSON.parse(localStorage.getItem(LS_META2) || "null"); return m && m.v === 2 && m.topic && m.wrap ? m : null; } catch (e) { return null; }
  }
  function saveMeta2(m) { localStorage.setItem(LS_META2, JSON.stringify(m)); }

  /* —— Multi-cabinets, étape 1 : fondations (aucun écran nouveau) ——
     Le cabinet déjà présent sur ce téléphone (« principal ») garde ses clés actuelles
     (tournee.meta / tournee.meta2 / tournee.enc2 / tournee.enc) : aucune migration, aucun déplacement.
     Tout AUTRE cabinet (invitation, création, ancien lien PIN) est rangé à part, sur des clés suffixées
     (tournee.meta.<id>, tournee.meta2.<id>, tournee.enc2.<id>, tournee.enc.<id>), et inscrit dans
     tournee.cabinets. tournee.active désigne le cabinet ouvert (toujours « principal » tant que l’écran
     de liste n’existe pas). Aucun chemin n’écrit un autre cabinet sur les clés du cabinet principal,
     et aucun chemin ne les efface. */
  var LS_CABS = "tournee.cabinets";
  var LS_ACTIVE = "tournee.active";
  /* Noms de base (sans suffixe) : clés du cabinet principal ; « <base>.<id> » pour les autres. */
  var CAB_BASES = ["tournee.meta", "tournee.meta2", "tournee.enc2", "tournee.enc"];
  var CAB_ARCHIVE_MAX = 4;

  function cabKey(base, id) { return (!id || id === CAB_MAIN) ? base : base + "." + id; }
  function loadCabs() {
    try {
      var r = JSON.parse(localStorage.getItem(LS_CABS) || "null");
      if (r && r.v === 1 && Array.isArray(r.list)) return r;
    } catch (e) {}
    return { v: 1, list: [] };
  }
  function saveCabs(r) { localStorage.setItem(LS_CABS, JSON.stringify(r)); }
  function slotJson(base, id) { try { return JSON.parse(localStorage.getItem(cabKey(base, id)) || "null"); } catch (e) { return null; } }
  /* Un cabinet (clé, PIN ou données) est présent dans l’emplacement id. */
  function slotOccupied(id) {
    try {
      if (localStorage.getItem(cabKey("tournee.meta2", id)) || localStorage.getItem(cabKey("tournee.enc2", id)) || localStorage.getItem(cabKey("tournee.enc", id))) return true;
      var mm = slotJson("tournee.meta", id);
      return !!(mm && mm.pinHash);
    } catch (e) { return true; }
  }
  function slotTopic(id) {
    var m2 = slotJson("tournee.meta2", id);
    if (m2 && m2.topic) return String(m2.topic);
    var mm = slotJson("tournee.meta", id);
    return (mm && mm.blobId) ? String(mm.blobId) : "";
  }
  /* Le téléphone contient déjà un cabinet : le nouveau va à part. */
  function mainSlotOccupied() { return slotOccupied(CAB_BOUND) || slotOccupied(CAB_MAIN); }
  function mainTopic() { return slotTopic(CAB_BOUND); }
  /* Cabinet déjà présent sur ce téléphone pour ce sujet (archives exclues). */
  function cabIdByTopic(t) {
    if (!t) return "";
    if (slotTopic(CAB_MAIN) === t) return CAB_MAIN;
    if (slotTopic(CAB_BOUND) === t) return CAB_BOUND;
    var hit = "";
    loadCabs().list.forEach(function (c) { if (c && c.kind !== "archive" && !c.refused && c.topic === t) hit = hit || c.id; });
    return hit;
  }
  /* Inscrit le cabinet principal dans le registre (sans toucher à ses clés) et suit le sujet du cabinet ouvert. */
  function ensureCabRegistry() {
    try {
      var r = loadCabs();
      var dirty = false;
      if (slotOccupied(CAB_MAIN)) {
        var t = slotTopic(CAB_MAIN);
        var main = null;
        r.list.forEach(function (c) { if (c && c.id === CAB_MAIN) main = c; });
        if (!main) { r.list.unshift({ id: CAB_MAIN, kind: "principal", topic: t, color: "teal", at: Date.now() }); dirty = true; }
        else if (t && main.topic !== t) { main.topic = t; dirty = true; }
      }
      if (CAB_BOUND !== CAB_MAIN) {
        var tb = slotTopic(CAB_BOUND);
        r.list.forEach(function (c) { if (c && c.id === CAB_BOUND && tb && c.topic !== tb) { c.topic = tb; dirty = true; } });
      }
      /* Récupération registre : si tournee.cabinets a été perdu/corrompu mais que
         les clés suffixées d’un cabinet secondaire existent encore, le réinscrire.
         Sans cela, après fermeture/mise à jour, CAB_BOUND repart sur « principal »
         vide et l’écran d’accueil fait croire que le cabinet a disparu. */
      var seen = {};
      r.list.forEach(function (c) { if (c && c.id) seen[c.id] = true; });
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || "";
        var m = k.match(/^tournee\.(?:meta2|meta|enc2|enc)\.([0-9a-f]{12})$/);
        if (!m || seen[m[1]] || !slotOccupied(m[1])) continue;
        r.list.push({ id: m[1], kind: "invitation", topic: slotTopic(m[1]), color: "violet", at: Date.now(), recovered: 1 });
        seen[m[1]] = true; dirty = true;
      }
      if (dirty) saveCabs(r);
      if (slotOccupied(CAB_MAIN) && !localStorage.getItem(LS_ACTIVE)) localStorage.setItem(LS_ACTIVE, CAB_MAIN);
    } catch (e) {}
  }
  function newCabId() {
    var ids = {};
    loadCabs().list.forEach(function (c) { if (c && c.id) ids[c.id] = true; });
    var id;
    do { id = randHex(6); } while (ids[id] || id === CAB_MAIN);
    return id;
  }
  /* Range un cabinet à part (clés suffixées) et l’inscrit, sans le rendre actif. Tout ou rien.
     items : { "tournee.meta": …, "tournee.meta2": …, "tournee.enc2": …, "tournee.enc": … } (objets ou textes). */
  function addSideCabinet(info, items) {
    ensureCabRegistry();
    var r = loadCabs();
    var id = "";
    if (info.topic && info.kind !== "archive") {
      r.list.forEach(function (c) { if (c && c.id !== CAB_MAIN && c.kind !== "archive" && c.topic === info.topic) id = c.id; });
    }
    if (!id) id = newCabId();
    if (id === CAB_MAIN) throw new Error("slot");
    var written = [];
    var before = {};
    try {
      CAB_BASES.forEach(function (base) {
        if (items[base] == null) return;
        var k = cabKey(base, id);
        if (k === base || CAB_BASES.indexOf(k) !== -1) throw new Error("slot");
        before[k] = localStorage.getItem(k);
        localStorage.setItem(k, typeof items[base] === "string" ? items[base] : JSON.stringify(items[base]));
        written.push(k);
      });
      var entry = null;
      r.list.forEach(function (c) { if (c && c.id === id) entry = c; });
      if (!entry) { entry = { id: id }; r.list.push(entry); }
      entry.kind = info.kind || "invitation";
      entry.topic = info.topic || "";
      if (entry.kind !== "archive" && !entry.color) entry.color = nextCabColor(r.list);
      if (info.pinLen) entry.pinLen = info.pinLen;
      entry.at = Date.now();
      if (info.name) entry.name = String(info.name).slice(0, 40);
      if (info.inviteCode) entry.inviteCode = info.inviteCode;
      if (info.from) entry.from = info.from;
      entry.keys = written.slice();
      /* Archives (copies d’avant bascule) : on n’en garde que les plus récentes, jamais le cabinet principal. */
      var arch = r.list.filter(function (c) { return c && c.kind === "archive" && c.id !== CAB_MAIN; });
      var drop = arch.length > CAB_ARCHIVE_MAX ? arch.slice(0, arch.length - CAB_ARCHIVE_MAX) : [];
      saveCabs({ v: 1, list: r.list.filter(function (c) { return drop.indexOf(c) === -1; }) });
      drop.forEach(function (c) {
        CAB_BASES.forEach(function (base) {
          var k = cabKey(base, c.id);
          if (k !== base && CAB_BASES.indexOf(k) === -1) { try { localStorage.removeItem(k); } catch (eD) {} }
        });
      });
      if (!localStorage.getItem(LS_ACTIVE) && slotOccupied(CAB_MAIN)) localStorage.setItem(LS_ACTIVE, CAB_MAIN);
    } catch (e) {
      written.forEach(function (k) {
        try { if (before[k] == null) localStorage.removeItem(k); else localStorage.setItem(k, before[k]); } catch (eR) {}
      });
      throw e;
    }
    return id;
  }
  /* Copie octet pour octet des clés du cabinet principal (avant une bascule du même cabinet). */
  function archiveMainSlot(from, withData) {
    var items = {};
    var any = false;
    CAB_BASES.forEach(function (base) {
      if (!withData && (base === "tournee.enc2" || base === "tournee.enc")) return;
      var v = localStorage.getItem(cabKey(base, CAB_BOUND));
      if (v != null) { items[base] = v; any = true; }
    });
    if (!any) return "";
    return addSideCabinet({ kind: "archive", topic: mainTopic(), from: from || "" }, items);
  }
  function sideCabErr(code) {
    var e = new Error(code);
    e.code = code;
    return e;
  }
  var SIDE_CAB_MSG = "Ce téléphone est déjà dans un cabinet. Le nouveau cabinet est gardé à part sur ce téléphone, sans rien changer au vôtre.";
  var SAME_CAB_MSG = "Ce téléphone est déjà dans ce cabinet.";
  var joinAsExtra = false; /* écran « Rejoindre » ouvert par une invitation sur un téléphone qui a déjà un cabinet */

  /* —— Multi-cabinets, étapes 2 et 3 : « Vos cabinets » avant le PIN, un PIN par cabinet ——
     Un seul cabinet sur le téléphone : rien ne change (PIN direct, écran d’aujourd’hui).
     Le PIN du cabinet principal n’est jamais modifié ici (longueur, clé, dérivation) : seul l’habillage change. */
  var CAB_COLORS = {
    teal: { c: "#2c7a73", d: "#1f5a55", s: "#e6f3f1", bg: "#e7f2ef" },
    violet: { c: "#6b4c9a", d: "#4e3574", s: "#efe8f7", bg: "#efeaf6" },
    brique: { c: "#a8553a", d: "#7a3a25", s: "#f7e9e3", bg: "#f6ece7" },
    bleu: { c: "#2f6aa3", d: "#214c75", s: "#e5eef8", bg: "#e9f0f7" },
    olive: { c: "#6d7a2c", d: "#4d5720", s: "#eff2e0", bg: "#f1f3e6" }
  };
  var CAB_COLOR_ORDER = ["violet", "brique", "bleu", "olive", "teal"];
  function nextCabColor(list) {
    var used = {};
    (list || []).forEach(function (c) { if (c && c.color && c.kind !== "archive") used[c.color] = true; });
    used.teal = true; /* réservée au cabinet principal */
    for (var i = 0; i < CAB_COLOR_ORDER.length; i++) if (!used[CAB_COLOR_ORDER[i]]) return CAB_COLOR_ORDER[i];
    return CAB_COLOR_ORDER[(list || []).length % 4];
  }
  /* Nom affiché : « Cabinet » + prénom de la première administratrice (jamais de donnée patient). */
  function cabNameOf(st) {
    var n = "";
    ((st && st.roster) || []).forEach(function (rec) {
      if (n || !rec || !rec.name || rec.role !== "admin") return;
      if (typeof isHiddenPresence === "function" && isHiddenPresence(rec.name)) return;
      n = String(rec.name).trim().slice(0, 24);
    });
    return n ? "Cabinet " + n : "";
  }
  /* Cabinets que l’on peut ouvrir sur ce téléphone (principal d’abord). */
  function cabChoices() {
    var out = [];
    loadCabs().list.forEach(function (c) {
      if (!c || !c.id || c.kind === "archive" || c.refused) return;
      if (!slotOccupied(c.id)) return;
      if (c.id === CAB_MAIN) out.unshift(c); else out.push(c);
    });
    return out;
  }
  function cabEntry(id) {
    var hit = null;
    loadCabs().list.forEach(function (c) { if (c && c.id === id) hit = c; });
    return hit;
  }
  function cabLabel(c) {
    if (c && c.nick) return c.nick; /* 1.99.54 : nom choisi sur ce téléphone (« Renommer ») */
    if (c && c.name) return c.name;
    if (c && c.id === CAB_MAIN) return "Votre cabinet";
    return c && c.kind === "creation" ? "Nouveau cabinet" : "Autre cabinet";
  }
  function cabColor(c) {
    return CAB_COLORS[(c && c.color) || (c && c.id === CAB_MAIN ? "teal" : "violet")] || CAB_COLORS.violet;
  }
  function multiCab() { return cabChoices().length >= 2; }
  function updateCabEntry(id, fn) {
    try {
      var r = loadCabs();
      var hit = null;
      r.list.forEach(function (c) { if (c && c.id === id) hit = c; });
      if (!hit) return;
      if (fn(hit) !== false) saveCabs(r);
    } catch (e) {}
  }
  /* Après ouverture : nom du cabinet tenu à jour dans le registre (texte affiché sur la liste). */
  function noteCabOpened() {
    var nm = cabNameOf(state);
    updateCabEntry(CAB_BOUND, function (c) {
      if (!nm || c.name === nm) return false;
      c.name = nm;
    });
    try { localStorage.setItem(LS_ACTIVE, CAB_BOUND); } catch (e) {}
    try { renderCabPill(); } catch (eP) {}
  }

  function renderCabList() {
    var box = $("cabs-list");
    if (!box) return;
    box.innerHTML = "";
    cabChoices().forEach(function (c) {
      var col = cabColor(c);
      var b = document.createElement("button");
      b.type = "button";
      b.className = "choix-item";
      b.setAttribute("data-cab", c.id);
      b.style.background = col.c;
      b.style.boxShadow = "0 12px 28px " + col.c + "47";
      var sw = document.createElement("span");
      sw.className = "choix-swatch";
      sw.setAttribute("aria-hidden", "true");
      var tx = document.createElement("span");
      var h = document.createElement("h2");
      h.textContent = cabLabel(c);
      var p = document.createElement("p");
      p.textContent = c.id === CAB_MAIN ? "Votre tournée" : "Sur ce téléphone";
      tx.appendChild(h);
      tx.appendChild(p);
      b.appendChild(sw);
      b.appendChild(tx);
      b.addEventListener("click", function () { pickCab(c.id); });
      box.appendChild(onbCabRow(b, c));
    });
  }
  function showCabList() {
    resetPinTheme();
    renderCabList();
    showScreen("screen-cabs");
  }
  /* Choisir un cabinet : même page s’il est déjà lié à cette page, sinon rechargement propre sur ce cabinet. */
  function pickCab(id) {
    try { sessionStorage.setItem(SS_CAB_PICK, id); } catch (e) {}
    try { localStorage.setItem(LS_ACTIVE, id); } catch (e2) {}
    if (id === CAB_BOUND) {
      CAB_PICKED = true;
      meta = loadMeta();
      openBoundPin();
      return;
    }
    location.reload();
  }
  function changeCabinet() {
    try { sessionStorage.removeItem(SS_CAB_PICK); } catch (e) {}
    CAB_PICKED = false;
    if (unlocked) lockNow();
    showCabList();
  }
  function resetPinTheme() {
    var scr = $("screen-pin");
    if (!scr) return;
    scr.classList.remove("cab-themed");
    ["--teal", "--teal-d", "--teal-s", "--cab-bg"].forEach(function (v) { scr.style.removeProperty(v); });
    if ($("pin-cab-name")) $("pin-cab-name").textContent = "Vydel";
    if ($("pin-switch")) $("pin-switch").hidden = true;
  }
  /* PIN du cabinet lié à cette page. Plusieurs cabinets : couleurs et nom du cabinet + « Changer de cabinet ». */
  function openBoundPin(hint) {
    openPin("unlock", "Code PIN", hint || "Saisissez le PIN du cabinet.");
    if (!multiCab()) return;
    var c = cabEntry(CAB_BOUND) || { id: CAB_BOUND };
    var col = cabColor(c);
    var scr = $("screen-pin");
    scr.classList.add("cab-themed");
    scr.style.setProperty("--teal", col.c);
    scr.style.setProperty("--teal-d", col.d);
    scr.style.setProperty("--teal-s", col.s);
    scr.style.setProperty("--cab-bg", col.bg);
    var nm = cabLabel(c);
    if ($("pin-cab-name")) $("pin-cab-name").textContent = nm;
    $("pin-title").textContent = "PIN du " + (/^Cabinet /.test(nm) ? nm : "cabinet");
    if (!hint && boundPinLen() === NEW_CABINET_PIN_LEN) $("pin-hint").textContent = "6 chiffres, choisi pour ce cabinet.";
    if ($("pin-switch")) $("pin-switch").hidden = false;
    setPinDots();
  }
  /* Longueur connue du PIN (nouveaux cabinets créés ici : 6). Le principal : affichage d’aujourd’hui. */
  function boundPinLen() {
    if (CAB_BOUND === CAB_MAIN) return 0;
    var c = cabEntry(CAB_BOUND);
    return (c && c.pinLen) || 0;
  }
  /* Ouverture (avant le PIN) : liste si plusieurs cabinets et aucun choix dans cette session. */
  function openCabEntry(hint) {
    if (multiCab() && !CAB_PICKED) { showCabList(); return; }
    openBoundPin(hint);
  }

  /* Invitation rangée à part (étape 1) : consommée sur le relais à la première ouverture.
     Rien n’est affiché tant que le relais n’a pas confirmé qu’elle est encore valable. */
  async function consumeSideInvite() {
    var c = cabEntry(CAB_BOUND);
    if (CAB_BOUND === CAB_MAIN || !c || !c.inviteCode || c.inviteUsedAt) return { ok: true };
    var env;
    try { env = await peekMqttEnv(secu.topic, 15000); } catch (e) { return { ok: false, why: "net" }; }
    var remote;
    try { remote = normState(await decryptEnvelope(env, secu.ck)); } catch (e2) { return { ok: false, why: "net" }; }
    if (!findLiveInvite(remote, c.inviteCode)) {
      updateCabEntry(CAB_BOUND, function (x) { x.refused = Date.now(); delete x.inviteCode; });
      return { ok: false, why: "used" };
    }
    markInviteUsed(remote, c.inviteCode);
    return { ok: true, remote: remote, code: c.inviteCode };
  }
  function randHex(n) {
    var b = crypto.getRandomValues(new Uint8Array(n));
    var s = "";
    for (var i = 0; i < n; i++) s += ("0" + b[i].toString(16)).slice(-2);
    return s;
  }
  function noteOwnCt(ct) {
    if (!ct) return;
    ownCts.push(ct);
    if (ownCts.length > 24) ownCts.shift();
  }
  function isOwnCt(ct) { return !!ct && ownCts.indexOf(ct) !== -1; }

  async function pinWrapKey(pin, salt, iters) {
    var mat = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pin)), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: iters || WRAP_ITERS, hash: "SHA-256" },
      mat, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  }
  async function sealBytes(bytes, k) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, k, bytes);
    return { i: b64(iv), c: b64(ct) };
  }
  async function openBytes(o, k) {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(o.i) }, k, unb64(o.c)));
  }
  async function wrapWithPin(raw, pin) {
    var s = crypto.getRandomValues(new Uint8Array(16));
    var o = await sealBytes(raw, await pinWrapKey(pin, s, WRAP_ITERS));
    o.s = b64(s);
    o.n = WRAP_ITERS;
    return o;
  }
  async function unwrapWithPin(o, pin) {
    return openBytes(o, await pinWrapKey(pin, unb64(o.s), o.n || WRAP_ITERS));
  }
  function importAes(raw) {
    return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  }
  /* Mêmes octets que deriveKey(pin, salt) des versions ≤ 1.90 (PBKDF2 100 000, SHA-256). */
  async function legacyRawKey(pin, salt) {
    var mat = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt, iterations: PBKDF2_ITERS, hash: "SHA-256" }, mat, 256));
  }
  async function encV2(data, k) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var pt = new TextEncoder().encode(JSON.stringify(data));
    var ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, k, pt);
    return { v: 2, iv: b64(iv), ct: b64(ct) };
  }
  function sealState(data) {
    if (secu) return encV2(data, secu.ck);
    return encryptState(data, key, unb64(meta.salt));
  }
  function saveLocalEnv(env) {
    if (!secu) {
      localStorage.setItem(LS_ENC, JSON.stringify(env));
      return;
    }
    try {
      localStorage.setItem(LS_ENC2, JSON.stringify(env));
    } catch (eQ) {
      /* quota : on libère la copie de secours ancienne, puis on réessaie */
      try { localStorage.removeItem(LS_ENC); } catch (eR) {}
      localLegacyKey = null;
      localStorage.setItem(LS_ENC2, JSON.stringify(env));
    }
    /* Pendant la transition : copie locale lisible par la 1.90 (retour arrière possible). Jamais publiée. */
    if (localLegacyKey && !secu.closed && meta && meta.salt) {
      var seq = ++legacySeq;
      encryptState(state, localLegacyKey, unb64(meta.salt)).then(function (le) {
        if (seq !== legacySeq) return;
        try { localStorage.setItem(LS_ENC, JSON.stringify(le)); } catch (eL) {}
      }).catch(function () {});
    }
  }

  function mergeSecu(a, b) {
    if (!a && !b) return undefined;
    a = a || {};
    b = b || {};
    var ats = [Number(a.at) || 0, Number(b.at) || 0].filter(function (x) { return x > 0; });
    var out = {
      at: ats.length ? Math.min.apply(null, ats) : 0,
      closedAt: Math.max(Number(a.closedAt) || 0, Number(b.closedAt) || 0),
      acks: {}
    };
    [a.acks, b.acks].forEach(function (m) {
      Object.keys(m || {}).forEach(function (k) {
        var n = String(k).trim().slice(0, 24);
        var t = Number(m[k]) || 0;
        if (n && t > (out.acks[n] || 0)) out.acks[n] = t;
      });
    });
    return out;
  }

  function secuAck() {
    if (!secu || !unlocked) return false;
    var me = localDisplayName();
    if (!state.secu) state.secu = { at: secu.at || Date.now(), closedAt: 0, acks: {} };
    if (!state.secu.acks) state.secu.acks = {};
    if (!state.secu.at) state.secu.at = secu.at || Date.now();
    if (!me) return false;
    var f = foldName(me);
    var has = Object.keys(state.secu.acks).some(function (n) { return foldName(n) === f; });
    if (has) return false;
    state.secu.acks[me] = Date.now();
    return true;
  }

  async function activateSecu(m2, ckRaw) {
    var ck = await importAes(ckRaw);
    var old = null;
    if (m2.old && m2.old.wk && m2.old.topic && m2.old.salt) {
      try {
        var oraw = await openBytes(m2.old.wk, ck);
        old = { topic: m2.old.topic, salt: m2.old.salt, raw: oraw, key: await importAes(oraw) };
      } catch (eO) { old = null; }
    }
    secu = { topic: m2.topic, ck: ck, ckRaw: ckRaw, at: m2.at || 0, old: old, closed: !!m2.closed };
    key = ck;
    if (!meta) meta = {};
    if (!meta.salt) meta.salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    meta.blobId = m2.topic;
    meta.blobUrl = "mqtt:" + m2.topic;
    saveMeta();
  }


  /* 1.99.128-app : réparation accès remplaçant, parcours réel Marion/Laetitia.
     L’ancienne beta perdait roles à la fusion et mergeBlocked effaçait en plus
     Marion/Cédric (administrateurs codés en dur de leur propre cabinet) : la
     preuve blocked.on=false de la validation disparaissait aussi. Il ne reste
     alors que l’invitation nominative utilisée. On la reconnaît même si elle a
     expiré puis été réactivée 48 h (revokedAt/expAt/live48At), si elle a été
     masquée de l’historique, ou si usedBy n’a pas été rempli. Un retrait après
     la création/utilisation ou un refus postérieur reste bloquant. */
  function reconcileValidatedAccess(s) {
    if (!s || typeof s !== "object") return s;
    if (!s.blocked) s.blocked = {};
    if (!s.roles) s.roles = {};
    if (!s.invites) s.invites = [];
    (s.invites || []).forEach(function (inv) {
      if (!inv || !inv.usedAt || inv.role === "assoc") return;
      var usedBy = String(inv.usedBy || "").trim().slice(0, 24);
      var label = String(inv.label || "").trim().slice(0, 24);
      var who = usedBy || label;
      if (!who || (label && foldName(who) !== foldName(label))) return;
      var createdAt = Number(inv.createdAt) || 0;
      var usedAt = Number(inv.usedAt) || 0;
      if (!createdAt || usedAt < createdAt) return;
      var reactivated = !!(inv.expAt && inv.live48At && Number(inv.live48At) >= Number(inv.expAt));
      if (inv.revokedAt && Number(inv.revokedAt) < usedAt && !reactivated && !inv.reinvAt) return;
      var f = foldName(who), b = s.blocked[f], r = s.roles[f];
      if (b && b.on && (Number(b.t) || 0) > createdAt) return; /* retrait après invitation */
      if (r && r.st === "no" && (Number(r.t) || 0) > createdAt &&
          !(b && !b.on && (Number(b.t) || 0) > (Number(r.t) || 0))) return; /* refus postérieur */
      var explicitAt = inv.rempOk ? (Number(inv.rempOkAt) || createdAt) : 0;
      var blockedOffAt = (!inv.rempOk && b && !b.on && (Number(b.t) || 0) > 0 &&
        (Number(b.t) || 0) <= usedAt) ? (Number(b.t) || 0) : 0;
      /* Preuve effacée par l’ancienne beta pour ses administrateurs codés en dur. */
      var droppedAt = (!inv.rempOk && !b && label && (f === "marion" || f === "cedric")) ? createdAt : 0;
      var validAt = explicitAt || blockedOffAt || droppedAt;
      if (!validAt) return;
      if (r && (Number(r.t) || 0) > validAt && r.role === "assoc") return;
      if (!r || !(r.role === "remp" && r.st === "ok")) {
        s.roles[f] = { name: who, role: "remp", st: "ok", decl: "remp", t: validAt,
          by: String((b && b.by) || "").slice(0, 24), mid: "", paidUntil: 0, sub: "" };
      }
    });
    Object.keys(s.roles || {}).forEach(function (k) {
      var r = s.roles[k];
      if (!r || r.role !== "remp" || r.st !== "ok" || !r.name) return;
      var b = s.blocked[foldName(r.name)];
      if (b && b.on && (Number(r.t) || 0) >= (Number(b.t) || 0)) {
        b.on = false;
        b.t = Math.max(Number(r.t) || 0, Number(b.t) || 0);
        b.by = String(r.by || b.by || "").slice(0, 24);
      }
    });
    return s;
  }

  function normState(s) {
    s = s && typeof s === "object" ? s : emptyState();
    if (!s.patients) s.patients = [];
    if (!s.done) s.done = {};
    if (!s.deleted) s.deleted = {};
    if (!s.transmissions) s.transmissions = {};
    if (!s.patientTx) s.patientTx = {};
    if (!s.invites) s.invites = [];
    if (!s.planning) s.planning = {};
    if (!s.peopleColors) s.peopleColors = {};
    if (!s.history) s.history = {};
    if (!s.messages) s.messages = [];
    if (!s.presence) s.presence = {};
    if (!s.blocked) s.blocked = {};
    reconcileValidatedAccess(s);
    delete s.secuPtr;
    return s;
  }

  function secuPtrOf() {
    return { t: secu.topic, k: b64(secu.ckRaw), at: secu.at || 0 };
  }

  /* Publie, sur l’ancien sujet, l’état chiffré à l’ancienne + le pointeur vers le nouveau cabinet. */
  async function bridgePublish() {
    if (!secu || !secu.old || secu.closed || !mqttHandle || !mqttHandle.publishRaw) return false;
    if (!mainSynced) return false;
    var closeAt = secuCloseAt();
    if (closeAt && Date.now() >= closeAt) { checkSecuClose(); return false; }
    restoreRemotePatients(); noteLocalPatients();
    var copy = JSON.parse(JSON.stringify(state));
    copy.secuPtr = secuPtrOf();
    var env = await encryptState(copy, secu.old.key, unb64(secu.old.salt));
    noteOwnCt(env.ct);
    var ok = mqttHandle.publishRaw("tournee/" + secu.old.topic, JSON.stringify(env), true);
    if (ok) lastOldHadPtr = true;
    return ok;
  }

  function scheduleBridgeRepair() {
    clearTimeout(bridgeTimer);
    lastOldHadPtr = false;
    bridgeTimer = setTimeout(function () {
      bridgeTimer = null;
      if (!secu || !secu.old || !unlocked || !mqttHandle || !mqttHandle.publishRaw) return;
      if (secu.closed) {
        /* Transition finie : on revide l’ancien sujet et on prévient un ancien téléphone resté en ligne. */
        mqttHandle.publishRaw("tournee/" + secu.old.topic, "", true);
        mqttHandle.publishRaw("tournee/" + secu.old.topic, JSON.stringify({ kind: "moved", v: 2 }), false);
        return;
      }
      if (!lastOldHadPtr) bridgePublish();
    }, 1500 + Math.floor(Math.random() * 2500));
  }

  /* Bascule ce téléphone vers le cabinet sécurisé décrit par ptr. remote = données reçues (fusionnées). */
  async function adoptPointer(ptr, remote, opts) {
    if (secuBusy || !unlocked || !sessionPin || !ptr || !ptr.t || !ptr.k) return false;
    if (!/^[0-9a-f]{32}$/.test(String(ptr.t))) return false;
    secuBusy = true;
    try {
      var ckRaw = unb64(ptr.k);
      if (ckRaw.length !== 32) return false;
      var ck = await importAes(ckRaw);
      var oldInfo = null;
      var prev = secu;
      if (!prev) {
        oldInfo = { topic: meta.blobId, salt: meta.salt, raw: await legacyRawKey(sessionPin, unb64(meta.salt)) };
        localLegacyKey = key;
      } else if (prev.old) {
        oldInfo = { topic: prev.old.topic, salt: prev.old.salt, raw: prev.old.raw };
      }
      var m2 = {
        v: 2,
        topic: String(ptr.t),
        at: Number(ptr.at) || 0,
        wrap: await wrapWithPin(ckRaw, sessionPin),
        old: null,
        closed: prev ? !!prev.closed : false
      };
      if (oldInfo && oldInfo.topic && oldInfo.salt) {
        m2.old = { topic: oldInfo.topic, salt: oldInfo.salt, wk: await sealBytes(oldInfo.raw, ck) };
      } else {
        m2.closed = true;
      }
      if (remote) state = normState(mergeState(state, normState(remote)));
      /* Cas rare (deux sécurisations en même temps) : on laisse un renvoi sur l’ancien sujet sécurisé. */
      if (prev && prev.topic !== m2.topic && prev.ckRaw && RELAIS_URL) {
        try {
          var fwd = JSON.parse(JSON.stringify(state));
          fwd.secuPtr = { t: m2.topic, k: b64(ckRaw), at: m2.at };
          var fenv = await encV2(fwd, prev.ck);
          noteOwnCt(fenv.ct);
          var frc = relaisConnect(prev.topic, prev.ckRaw, { once: true });
          frc.on("connect", function () {
            frc.publish("tournee/" + prev.topic, JSON.stringify(fenv), { retain: true, qos: 1 }, function () { try { frc.end(); } catch (eE) {} });
          });
          setTimeout(function () { try { frc.end(); } catch (eE2) {} }, 15000);
        } catch (eF) {}
      }
      /* Multi-cabinets (étape 1) : bascule du MÊME cabinet (pointeur reçu chiffré sur son propre canal,
         ou invitation vérifiée). Avant de réécrire meta/meta2, on en garde une copie octet pour octet. */
      if (!(opts && opts.archived)) { try { archiveMainSlot("bascule", false); } catch (eA) {} }
      saveMeta2(m2);
      await activateSecu(m2, ckRaw);
      ensureCabRegistry();
      secuAck();
      if (m2.at && (!state.secu.at || state.secu.at > m2.at)) state.secu.at = m2.at;
      stopMqtt();
      startMqtt(meta.blobId);
      await persist(true);
      render();
      renderTransmissions();
      syncWatchToIdb();
      toast("Sécurité renforcée activée sur ce téléphone.");
      return true;
    } catch (e) {
      return false;
    } finally {
      secuBusy = false;
    }
  }

  /* Message reçu sur l’ancien sujet (dérivé du PIN) par un téléphone déjà sécurisé. */
  async function handleOldPayload(env, sub) {
    if (!secu || !secu.old || !unlocked) return;
    if (sub) {
      oldVoiceIds[sub] = true;
      if (env && env.kind === "voix" && env.ct) bridgeVoiceFromOld(env);
      return;
    }
    if (!env || !env.ct) return;
    if (isOwnCt(env.ct)) { lastOldHadPtr = true; return; }
    var remote;
    try { remote = await decryptEnvelope(env, secu.old.key); } catch (eD) { return; }
    if (!remote || typeof remote !== "object") return;
    var ptr = remote.secuPtr;
    if (ptr && ptr.t && ptr.t !== secu.topic) {
      await resolveConflict(ptr, remote);
      return;
    }
    if (ptr) lastOldHadPtr = true;
    delete remote.secuPtr;
    await mergeRemote(remote, true);
    /* Écriture d’un téléphone resté en 1.90 : récupérée, puis on remet le pointeur (ou on revide). */
    if (!ptr || secu.closed) scheduleBridgeRepair();
  }

  async function resolveConflict(ptr, remote) {
    if (!secu) return;
    var mineAt = secu.at || Infinity;
    var theirAt = Number(ptr.at) || Infinity;
    var theirsWins = theirAt < mineAt || (theirAt === mineAt && String(ptr.t) < secu.topic);
    if (!theirsWins) {
      if (secu.old && !secu.closed) scheduleBridgeRepair();
      return;
    }
    await adoptPointer(ptr, remote);
  }

  async function bridgeVoiceFromOld(env) {
    try {
      var data = await decryptEnvelope(env, secu.old.key);
      if (!data || !data.id || !data.audio) return;
      var had = !!voiceBlobs[data.id];
      if (!had) await applyVoiceData(data);
      var vid = data.id;
      setTimeout(function () {
        if (!secu || !unlocked || mainVoiceSeen[vid] || !voiceBlobs[vid]) return;
        mainVoiceSeen[vid] = true;
        publishVoice(vid);
      }, 4000 + Math.floor(Math.random() * 3000));
    } catch (e) {}
  }

  function allVoiceIds() {
    var ids = {};
    Object.keys(state.transmissions || {}).forEach(function (day) {
      var rec = state.transmissions[day] || {};
      (rec.voices || []).forEach(function (v) { if (v && v.id) ids[v.id] = true; });
      (rec.items || []).forEach(function (it) { if (it && it.voiceId) ids[it.voiceId] = true; });
    });
    (state.messages || []).forEach(function (m) { if (m && m.voiceId) ids[m.voiceId] = true; });
    Object.keys(oldVoiceIds).forEach(function (k) { ids[k] = true; });
    return Object.keys(ids);
  }

  function secuCloseAt() {
    var st = state && state.secu;
    if (!st || !st.at) return 0;
    if (st.closedAt) return st.closedAt;
    return st.at + SECU_GRACE_MS;
  }

  /* Fin de transition : on vide l’ancien sujet (données + vocaux) et la copie locale ancienne. */
  function checkSecuClose() {
    if (!secu || !secu.old || secu.closed || !unlocked || !mqttLive || !mqttHandle || !mqttHandle.publishRaw) return false;
    var at = secuCloseAt();
    if (!at || Date.now() < at) return false;
    var base = "tournee/" + secu.old.topic;
    if (!mqttHandle.publishRaw(base, "", true)) return false;
    allVoiceIds().forEach(function (id) { mqttHandle.publishRaw(base + "/voix/" + id, "", true); });
    secu.closed = true;
    var m2 = loadMeta2();
    if (m2) { m2.closed = true; saveMeta2(m2); }
    localLegacyKey = null;
    legacySeq++;
    try { localStorage.removeItem(LS_ENC); } catch (eR) {}
    if (meta) { meta.pinHash = ""; saveMeta(); }
    return true;
  }

  async function secureCabinetNow() {
    if (secu) { toast("Ce cabinet est déjà sécurisé."); return; }
    if (!unlocked || !sessionPin || !meta || !meta.salt) { toast("Déverrouillez d’abord."); return; }
    if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur."); return; }
    if (!mqttLive || !mqttHandle || !mqttHandle.publishRaw) { toast("Connexion Internet nécessaire. Réessayez dans un instant."); return; }
    if (secuBusy) return;
    secuBusy = true;
    try {
      var oldTopic = await pinTopicId(sessionPin);
      if (meta.blobId !== oldTopic) { toast("Sécurisation impossible sur ce téléphone."); return; }
      var oldRaw = await legacyRawKey(sessionPin, unb64(meta.salt));
      var oldKey = await importAes(oldRaw);
      var test = null;
      try { test = JSON.parse(localStorage.getItem(LS_ENC) || "null"); } catch (eT) { test = null; }
      if (test && test.ct) await decryptEnvelope(test, oldKey); /* vérifie qu’on a bien la clé actuelle */
      var ckRaw = crypto.getRandomValues(new Uint8Array(32));
      var ck = await importAes(ckRaw);
      var now = Date.now();
      var m2 = {
        v: 2,
        topic: randHex(16),
        at: now,
        wrap: await wrapWithPin(ckRaw, sessionPin),
        old: { topic: oldTopic, salt: meta.salt, wk: await sealBytes(oldRaw, ck) },
        closed: false
      };
      ensureTx();
      state.secu = mergeSecu(state.secu, { at: now, closedAt: 0, acks: {} });
      localLegacyKey = key;
      saveMeta2(m2);
      await activateSecu(m2, ckRaw);
      secuAck();
      stopMqtt();
      startMqtt(meta.blobId);
      markMainSynced("new-topic");
      await persist(true);
      toast("Cabinet sécurisé. Les autres téléphones suivent tout seuls.");
      renderSecuModal();
    } catch (e) {
      toast("Sécurisation impossible. Rien n’a changé.");
    } finally {
      secuBusy = false;
    }
  }

  function closeTransitionNow() {
    if (!secu || !isAdmin() || isKicked()) return;
    ensureTx();
    if (!state.secu) state.secu = { at: secu.at || Date.now(), closedAt: 0, acks: {} };
    state.secu.closedAt = Date.now();
    persist(true);
    setTimeout(function () { checkSecuClose(); renderSecuModal(); }, 600);
  }

  var VYDEL_APP_URL = "https://app.vydel.fr/";
  function appBaseUrl() {
    var h = location.hostname;
    if (h === "localhost" || h === "127.0.0.1") return location.origin + location.pathname.replace(/index\.html$/, "");
    return VYDEL_APP_URL;
  }

  /* —— Invitations à usage unique côté serveur (1.99.13) ——
     Le lien « #vi=<id>.<a> » ne contient ni le sujet ni la clé : seulement un identifiant et un sel aléatoires.
     La clé du cabinet (avec le sujet et le code) est chiffrée avec une clé tirée du PIN ET du sel « a » du lien, et
     déposée sur le relais Vydel avec un vérificateur du PIN. Le relais ne la rend qu’une fois, au bon PIN, 5 essais
     au plus, 48 h au plus. Un lien volé ne permet donc plus d’essayer des PIN hors ligne ; le relais seul ne peut
     rien ouvrir (il n’a pas « a »). Les liens « #vj= » déjà envoyés restent acceptés (usage unique dans le cabinet). */
  var INV_ITERS = 600000;
  var INV_TTL_MS = 48 * 3600000;
  /* 1.99.54 : une invitation non utilisée s’annule toute seule 48 heures après son envoi (création du lien).
     Le relais reçoit la même durée (ttl) : passé ce délai, il ne rend plus la clé, même avec le bon PIN.
     Côté téléphone qui rejoint, une marge de 2 minutes couvre les horloges un peu décalées. */
  var INV_LIVE_MS = 48 * 3600000;
  var INV_SKEW_MS = 2 * 60000;
  var LS_INV_CLAIM = "tournee.invClaim";
  function hexOf(bytes) {
    var u = new Uint8Array(bytes), t = "";
    for (var i = 0; i < u.length; i++) t += ("0" + u[i].toString(16)).slice(-2);
    return t;
  }
  async function invParts(pin, a) {
    var te = new TextEncoder();
    var mat = await crypto.subtle.importKey("raw", te.encode(String(pin)), "PBKDF2", false, ["deriveBits"]);
    var pk = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: concat(te.encode("vydel-inv-v1|"), a), iterations: INV_ITERS, hash: "SHA-256" }, mat, 256));
    var v = hexOf(await crypto.subtle.digest("SHA-256", concat(te.encode("vydel-inv-v1|v|"), pk)));
    var kraw = new Uint8Array(await crypto.subtle.digest("SHA-256", concat(te.encode("vydel-inv-v1|k|"), pk)));
    return { v: v, k: await importAes(kraw) };
  }
  function invClaimClear() { try { localStorage.removeItem(LS_INV_CLAIM); } catch (e) {} }
  function invPost(path, body) {
    return fetch(RELAIS_HTTP + path, {
      method: "POST", mode: "cors", credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  }
  /* Ouvre une invitation (« vj= » ancienne ou « vi= » nouvelle) avec le PIN. Rend { ckRaw, inv: { topic, code } }. */
  async function inviteOpen(inv, pin) {
    var ep;
    if (!inv.vi) {
      var ck0;
      try { ck0 = await unwrapWithPin(inv.w, pin); } catch (eW) { ep = new Error("pin"); ep.code = "pin"; throw ep; }
      return { ckRaw: ck0, inv: inv, at: Date.now() };
    }
    var h = hexOf(await crypto.subtle.digest("SHA-256", inv.id));
    var ip = await invParts(pin, inv.a);
    var b = null, cached = null;
    try { cached = JSON.parse(localStorage.getItem(LS_INV_CLAIM) || "null"); } catch (eC) { cached = null; }
    var claimAt = Date.now();
    if (cached && cached.h === h && Date.now() - (cached.at || 0) < INV_TTL_MS) { b = cached.b; claimAt = Number(cached.at) || claimAt; }
    if (!b) {
      if (!RELAIS_HTTP) throw joinErr("net");
      var r, j = null;
      try {
        r = await invPost("/inv/claim", { h: h, v: ip.v });
        try { j = await r.json(); } catch (eJ) { j = null; }
      } catch (eN) { throw joinErr("net"); }
      if (r.status === 403) { ep = new Error("pin"); ep.code = "pin"; ep.left = j && j.left; throw ep; }
      if (r.status === 410) throw inviteRefused();
      if (!r.ok || !j || !j.b) throw joinErr(r.status === 429 ? "other" : "net");
      b = j.b;
      /* Gardée ici (illisible sans le PIN) : un nouvel essai sur CE téléphone ne redemande pas le serveur. */
      try { localStorage.setItem(LS_INV_CLAIM, JSON.stringify({ h: h, b: b, at: Date.now() })); } catch (eS) {}
    }
    var o;
    try { o = JSON.parse(new TextDecoder().decode(await openBytes(JSON.parse(b), ip.k))); } catch (eD) { ep = new Error("pin"); ep.code = "pin"; throw ep; }
    if (!o || !/^[0-9a-f]{32}$/.test(String(o.t || "")) || !o.k) throw joinErr("key");
    var ckRaw = unb64(o.k);
    relaisRemember(String(o.t), ckRaw);
    return { ckRaw: ckRaw, inv: { topic: String(o.t), code: normInviteCode(o.c), vi: true }, at: claimAt };
  }

  async function makeInviteLink(code) {
    if (!secu || !sessionPin) return "";
    if (RELAIS_HTTP) {
      var id = crypto.getRandomValues(new Uint8Array(16));
      var a = crypto.getRandomValues(new Uint8Array(32));
      var ip = await invParts(sessionPin, a);
      var blob = await sealBytes(new TextEncoder().encode(JSON.stringify({ t: secu.topic, k: b64(secu.ckRaw), c: normInviteCode(code) })), ip.k);
      var res = await invPost("/inv/new", { h: hexOf(await crypto.subtle.digest("SHA-256", id)), v: ip.v, b: JSON.stringify(blob), ttl: INV_LIVE_MS });
      if (!res.ok) throw joinErr("net");
      var linkVi = appBaseUrl() + "#vi=" + b64url(id) + "." + b64url(a);
      var scNew = "";
      try { scNew = await shortCodeRegister(id, a, normInviteCode(code)); } catch (eSc) { scNew = ""; }
      invShortByLink[linkVi] = scNew;
      return linkVi;
    }
    var w = await wrapWithPin(secu.ckRaw, sessionPin);
    var parts = [secu.topic, b64url(unb64(w.s)), b64url(unb64(w.i)), b64url(unb64(w.c))];
    var c = normInviteCode(code);
    if (c) parts.push(c);
    return appBaseUrl() + "#vj=" + parts.join(".");
  }

  /* —— Code court d’invitation (1.99.20 / 1.99.31) ——
     Même invitation que le lien, sous une forme qu’on tape : 8 caractères sans ambiguïté (pas de I, O, 0, 1), 48 heures (anciens codes de 6 caractères acceptés), usage unique
     (l’usage unique et les 5 essais de PIN restent ceux de /inv/claim). Le relais ne voit jamais le code : il garde
     « identifiant + sel du lien » chiffrés avec une clé tirée du code (PBKDF2 600 000 tours), rangés sous l’empreinte de ce même code. */
  var SC_ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var invShortByLink = {};
  function normShortCode(c) {
    c = String(c || "").toUpperCase().replace(/[\s\-_.]/g, "");
    return /^[A-HJ-NP-Z2-9]{6}$|^[A-HJ-NP-Z2-9]{8}$/.test(c) ? c : "";
  }
  function fmtShortCode(c) { return c.length === 8 ? c.slice(0, 4) + "-" + c.slice(4) : c; }
  function randomShortCode() {
    var b = crypto.getRandomValues(new Uint8Array(8)), s = "";
    for (var i = 0; i < 8; i++) s += SC_ALPHA.charAt(b[i] & 31);
    return s;
  }
  async function scParts(code) {
    var te = new TextEncoder();
    var mat = await crypto.subtle.importKey("raw", te.encode(code), "PBKDF2", false, ["deriveBits"]);
    var bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: te.encode("vydel-sc-v1"), iterations: INV_ITERS, hash: "SHA-256" }, mat, 256));
    var s = hexOf(await crypto.subtle.digest("SHA-256", concat(te.encode("vydel-sc-v1|s|"), bits)));
    var kraw = new Uint8Array(await crypto.subtle.digest("SHA-256", concat(te.encode("vydel-sc-v1|k|"), bits)));
    return { s: s, k: await importAes(kraw) };
  }
  /* Dépose le code court d’une invitation. Rend le code, ou "" si le relais ne sait pas (ancien relais) : le lien seul reste valable. */
  async function shortCodeRegister(id, a, wanted) {
    if (!RELAIS_HTTP) return "";
    var code = normShortCode(wanted) || randomShortCode();
    var sp = await scParts(code);
    var w = await sealBytes(concat(id, a), sp.k);
    var res = await invPost("/inv/sc/new", { s: sp.s, w: JSON.stringify(w), ttl: INV_LIVE_MS });
    return res.ok ? code : "";
  }
  async function scResolve(codeNorm) {
    if (!RELAIS_HTTP) throw joinErr("net");
    var sp = await scParts(codeNorm), r, j = null, eg;
    try {
      r = await invPost("/inv/sc/get", { s: sp.s });
      try { j = await r.json(); } catch (eJ) { j = null; }
    } catch (eN) { throw joinErr("net"); }
    if (r.status === 410) { eg = new Error("scgone"); eg.code = "scgone"; throw eg; }
    if (r.status === 429) { eg = new Error("sclimit"); eg.code = "sclimit"; throw eg; }
    if (!r.ok || !j || !j.w) throw joinErr("net");
    var o;
    try { o = await openBytes(JSON.parse(j.w), sp.k); } catch (eD) { eg = new Error("scgone"); eg.code = "scgone"; throw eg; }
    if (!o || o.length !== 48) { eg = new Error("scgone"); eg.code = "scgone"; throw eg; }
    var id = o.slice(0, 16), a = o.slice(16);
    return { vi: true, id: id, a: a, code: "", raw: b64url(id) + "." + b64url(a), sc: codeNorm };
  }
  /* Ce que Marion colle ou tape : le message d’invitation entier, le lien seul, ou le code seul. */
  function extractShortCode(raw) {
    var s = String(raw || "");
    var m = s.match(/(?:code|invitation)\s*:?\s*([A-Za-z0-9]{4})[\s\-–]*([A-Za-z0-9]{4})(?![A-Za-z0-9])/i);
    if (m) { var c1 = normShortCode(m[1] + m[2]); if (c1) return c1; }
    var m6 = s.match(/(?:code|invitation)\s*:?\s*([A-Za-z0-9]{6})(?![A-Za-z0-9])/i);
    if (m6) { var c6 = normShortCode(m6[1]); if (c6) return c6; }
    return normShortCode(s);
  }
  async function resolveJoinInvite(raw) {
    raw = String(raw || "");
    var inv = parseInvite(raw);
    if (inv) return inv;
    var cd = extractShortCode(raw);
    if (cd) {
      if (pendingInvite && pendingInvite.sc === cd) return pendingInvite;
      var er = $("join-error");
      if (er) { er.textContent = "Vérification du code…"; er.hidden = false; }
      inv = await scResolve(cd);
      pendingInvite = inv;
      return inv;
    }
    if (raw.trim()) throw joinErr("badinv");
    if (pendingInvite && pendingInvite.sc) return null;
    return pendingInvite;
  }
  function joinInviteErrMsg(e) {
    var c = e && e.code;
    if (c === "scgone") return "Ce code n’est plus valable : 48 heures dépassées ou déjà utilisé. Demandez-en un nouveau à la personne qui vous a invité(e).";
    if (c === "sclimit") return "Trop d’essais de code depuis ce réseau aujourd’hui. Collez plutôt le lien d’invitation, ou réessayez demain.";
    if (c === "badinv") return "Invitation non reconnue. Collez le lien complet, ou tapez le code à 6 ou 8 caractères (lettres et chiffres) du message d’invitation.";
    return JOIN_MSG[c] || JOIN_MSG.other;
  }

  /* Code d’invitation : 8 caractères désormais, anciens codes de 6 acceptés. */
  function normInviteCode(c) {
    c = String(c || "").trim().toUpperCase();
    return /^[A-HJ-NP-Z2-9]{6}$|^[A-HJ-NP-Z2-9]{8}$/.test(c) ? c : "";
  }

  function parseInvite(text) {
    var s = String(text || "");
    var mv = s.match(/vi=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})/);
    if (mv) {
      try { return { vi: true, id: unb64url(mv[1]), a: unb64url(mv[2]), code: "", raw: mv[1] + "." + mv[2] }; } catch (eV) { return null; }
    }
    var m = s.match(/vj=([0-9a-f]{32})\.([A-Za-z0-9_-]{16,32})\.([A-Za-z0-9_-]{12,24})\.([A-Za-z0-9_-]{40,80})(?:\.([A-Za-z0-9]{6}|[A-Za-z0-9]{8}))?(?![A-Za-z0-9_-])/);
    if (!m) return null;
    var code = normInviteCode(m[5]);
    /* Lien sans code (1.91 avant usage unique) : on tente « Invitation : CODE » s’il a été collé avec le texte. */
    if (!code) {
      var mc = s.match(/(?:Invitation|Code)\s*:\s*([A-Za-z0-9]{6}|[A-Za-z0-9]{8})(?![A-Za-z0-9])/i);
      if (mc) code = normInviteCode(mc[1]);
    }
    try {
      return { topic: m[1], code: code, w: { s: b64(unb64url(m[2])), i: b64(unb64url(m[3])), c: b64(unb64url(m[4])), n: WRAP_ITERS } };
    } catch (e) { return null; }
  }

  /* Usage unique : l’invitation doit exister dans l’état du cabinet, ni utilisée ni révoquée. */
  function findLiveInvite(data, code) {
    code = normInviteCode(code);
    if (!code || !data || !data.invites) return null;
    var hit = null;
    data.invites.forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code) hit = hit || x;
    });
    if (!hit) return null;
    if (isLegacyInvite(hit)) return null; /* ancien code d’avant la 1.91 : jamais une invitation valable */
    /* Doublons éventuels : si l’un est utilisé/révoqué, l’invitation l’est. */
    var dead = data.invites.some(function (x) {
      if (!x || String(x.code || "").toUpperCase() !== code) return false;
      if (x.usedAt) return true;
      if (!x.revokedAt) return false;
      return !(x.expAt && x.live48At && x.live48At >= x.expAt && x.revokedAt <= x.expAt && !x.reinvAt && !x.hidAt);
    });
    return dead ? null : hit;
  }

  function markInviteUsed(data, code) {
    code = normInviteCode(code);
    var now = Date.now();
    var who = localDisplayName();
    (data.invites || []).forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code && !x.usedAt) {
        x.usedAt = now;
        if (who) x.usedBy = who.slice(0, 24);
      }
    });
  }

  function inviteExpiredErr() { var e = new Error("expired"); e.code = "expired"; return e; }
  /* Invitation (état du cabinet) ouverte trop tard : plus de 48 heures entre son envoi et l’ouverture du lien. */
  function inviteTooLate(inv, at) {
    if (!inv || inv.usedAt) return false;
    var t = Math.max(inviteLinkAt(inv), Number(inv.linkAt) || 0, Number(inv.lastSentAt) || 0, Number(inv.createdAt) || 0);
    return t > 0 && (Number(at) - t) > INV_LIVE_MS + INV_SKEW_MS;
  }
  var INVITE_EXPIRED_MSG = "Cette invitation n’est plus valable : une invitation vaut 48 heures après son envoi, puis elle s’annule toute seule. Demandez à la personne qui vous a invité(e) de vous réinviter : c’est un seul geste de son côté.";
  function inviteRefused() {
    var e = new Error("used");
    e.code = "used";
    return e;
  }

  var INVITE_REFUSED_MSG = "Cette invitation a déjà servi ou n’est plus valable (une invitation vaut 48 heures après son envoi, une seule fois). Demandez à la personne qui vous a invité(e) de vous réinviter. Si le lien vient d’être créé : la personne qui l’a envoyé ouvre Vydel avec Internet quelques secondes, puis réessayez.";
  /* 1.99.4 : causes distinguées quand on rejoint avec une invitation */
  var JOIN_MSG = {
    net: "Impossible de rejoindre : aucun relais Vydel joignable depuis ce téléphone. Vérifiez Internet (essayez en 4G si vous êtes en Wi-Fi), puis réessayez.",
    empty: "Impossible de rejoindre : le cabinet n’est pas encore visible sur les relais. Demandez à la personne qui vous a invité(e) d’ouvrir Vydel avec Internet, puis réessayez dans une minute.",
    key: "Impossible de rejoindre : ce lien ne correspond plus au cabinet (il a peut-être été re-sécurisé). Demandez un nouveau lien d’invitation.",
    other: "Impossible de rejoindre. Vérifiez Internet, puis réessayez."
  };
  function joinErr(code) { var e = new Error(code); e.code = code; return e; }

  /* 1.99.4 : lit l’état chiffré sur TOUS les relais en parallèle (et non plus l’un après l’autre, 9 s chacun).
     Rejette avec code "net" (aucun relais joint) ou "empty" (relais joints, mais aucun état du cabinet). */
  function peekAllRelays(id, ms, ckRaw) {
    if (ckRaw) relaisRemember(id, ckRaw);
    /* Cabinet sécurisé : relais Vydel seul, jamais de broker public. */
    return new Promise(function (resolve, reject) {
      var rk = RELAIS_URL ? relaisKeyFor(id) : null;
      if (!rk) { reject(joinErr("net")); return; }
      var full = "tournee/" + id, done = false, connected = false;
      var rcl = relaisConnect(id, rk, { once: true });
      function finish(err, res) {
        if (done) return;
        done = true;
        clearTimeout(to);
        try { rcl.end(); } catch (eE) {}
        if (err) reject(err); else resolve(res);
      }
      var to = setTimeout(function () { finish(joinErr(connected ? "empty" : "net")); }, ms || 25000);
      rcl.on("connect", function () { connected = true; });
      rcl.on("message", function (t, payload) {
        if (String(t) !== full) return;
        try {
          var env = JSON.parse(payloadToText(payload) || "{}");
          if (env && env.ct && !env.kind) finish(null, { env: env, relay: "vydel" });
        } catch (eP) {}
      });
      rcl.on("error", function () { if (!connected) finish(joinErr("net")); });
      rcl.on("close", function () { if (!connected) finish(joinErr("net")); });
    });
  }

  /* Après une invitation, copie l’état chiffré (retained) sur chaque relais, pour que l’invité(e)
     le trouve même si son réseau n’atteint pas le même relais que ce téléphone. */
  function fanoutRetained() {
    if (!mainSynced) return Promise.resolve(0); /* jamais d'état périmé en retained, même par la copie d'invitation */
    restoreRemotePatients(); noteLocalPatients();
    if (!secu || !RELAIS_URL || !secu.ckRaw) return Promise.resolve(0);
    return sealState(state).then(function (env) {
      var text = JSON.stringify(env), full = "tournee/" + secu.topic;
      return new Promise(function (res) {
        var over = false, rcl = relaisConnect(secu.topic, secu.ckRaw, { once: true });
        var end = function (ok) { if (over) return; over = true; clearTimeout(tm); try { rcl.end(); } catch (eE) {} res(ok ? 1 : 0); };
        var tm = setTimeout(function () { end(false); }, 15000);
        rcl.on("connect", function () { rcl.publish(full, text, { retain: true, qos: 1 }, function (err) { end(!err); }); });
        rcl.on("close", function () { end(false); });
        rcl.on("error", function () { end(false); });
      });
    }).catch(function () { return 0; });
  }

  /* Lit une fois l’état chiffré d’un sujet, sur une connexion à part (ne touche pas la connexion en cours). */
  function peekMqttEnv(id, ms, sub, want) {
    return new Promise(function (resolve, reject) {
      var done = false, h = null;
      function finish(err, env) {
        if (done) return;
        done = true;
        clearTimeout(to);
        try { if (h && h.close) h.close(); } catch (eC) {}
        if (err) reject(err); else resolve(env);
      }
      var to = setTimeout(function () { finish(new Error("timeout")); }, ms || 15000);
      function onText(raw) {
        try {
          var env = JSON.parse(payloadToText(raw) || "{}");
          if (want ? want(env) : (env && env.ct && !env.kind)) finish(null, env);
        } catch (eP) {}
      }
      var full = "tournee/" + id + (sub ? "/" + sub : "");
      var rk = RELAIS_URL ? relaisKeyFor(id) : null;
      if ((window.mqtt && mqtt.connect) || rk) {
        var uidx = 0, client = null, rcl = null, pubDead = !(window.mqtt && mqtt.connect) || !MQTT_URLS.length, relDead = !rk;
        h = { close: function () { try { if (client) client.end(true); } catch (eE) {} client = null; try { if (rcl) rcl.end(); } catch (eR) {} rcl = null; } };
        /* Clé du cabinet connue : relais Vydel seul. Sans clé (jonction PIN legacy, ancienne copie de
           récupération) : lecture ponctuelle bornée sur l'ancien sujet, aucune publication. */
        if (rk) {
          rcl = relaisConnect(id, rk, { once: true });
          rcl.on("message", function (t, payload) { if (String(t) === full) onText(payload); });
          var relGone = function () { relDead = true; if (pubDead) finish(new Error("mqtt")); };
          rcl.on("error", relGone);
          rcl.on("close", relGone);
        }
        var go = function () {
          if (done) return;
          if (uidx >= MQTT_URLS.length) { pubDead = true; if (relDead) finish(new Error("mqtt")); return; }
          var url = MQTT_URLS[uidx++];
          var c;
          try {
            c = mqtt.connect(url, { protocolVersion: 4, connectTimeout: 8000, reconnectPeriod: 0, clean: true, clientId: "t" + Math.random().toString(16).slice(2, 10) });
          } catch (eC) { go(); return; }
          client = c;
          var tm = setTimeout(function () {
            try { c.end(true); } catch (eT) {}
            if (client === c) go();
          }, 9000);
          c.on("connect", function () { clearTimeout(tm); try { c.subscribe(full); } catch (eS) {} });
          c.on("message", function (t, payload) { if (String(t) === full) onText(payload); });
          c.on("error", function () {});
        };
        if (!rk && !pubDead) go(); else if (relDead) finish(new Error("mqtt"));
        return;
      }
      if (!window.TourneeMqtt || sub) { finish(new Error("mqtt")); return; }
      h = window.TourneeMqtt.connect(MQTT_URLS, full, onText, null, null);
    });
  }

  async function joinWithInvite(pin, inv) {
    var opened = await inviteOpen(inv, pin);
    var ckRaw = opened.ckRaw;
    inv = opened.inv;
    var ck = await importAes(ckRaw);
    /* Multi-cabinets (étape 1) : un téléphone qui a déjà un cabinet ne le perd jamais.
       Même cabinet : rien n’est réécrit (ni clé ni PIN). Autre cabinet : rangé à part, sans devenir actif. */
    var occupied = mainSlotOccupied();
    if (occupied && cabIdByTopic(inv.topic)) throw sideCabErr("same");
    var got = await peekAllRelays(inv.topic, 25000, ckRaw);
    var env = got.env;
    if (!env || !env.ct) throw joinErr("empty");
    var data;
    try { data = normState(await decryptEnvelope(env, ck)); } catch (eD) { throw joinErr("key"); }
    /* Usage unique : rien n’est enregistré sur ce téléphone si l’invitation est absente, utilisée ou révoquée. */
    var liveHit = findLiveInvite(data, inv.code);
    if (!liveHit) { invClaimClear(); throw inviteRefused(); }
    /* 1.99.54 : invitation ouverte plus de 48 heures après son envoi → refusée ici aussi (le relais la refuse déjà). */
    if (inviteTooLate(liveHit, opened.at || Date.now())) { invClaimClear(); throw inviteExpiredErr(); }
    if (occupied) {
      var m2side = { v: 2, topic: inv.topic, at: (data.secu && data.secu.at) || Date.now(), wrap: await wrapWithPin(ckRaw, pin), old: null, closed: true };
      var metaSide = { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: inv.topic, blobUrl: "mqtt:" + inv.topic, shareOk: true };
      /* L’invitation n’est pas encore marquée utilisée : elle le sera à la première ouverture de ce cabinet (étape 2). */
      addSideCabinet({ kind: "invitation", topic: inv.topic, inviteCode: normInviteCode(inv.code), name: cabNameOf(data), pinLen: String(pin).length === NEW_CABINET_PIN_LEN ? NEW_CABINET_PIN_LEN : 0 }, { "tournee.meta": metaSide, "tournee.meta2": m2side, "tournee.enc2": JSON.stringify(env) });
      pendingInvite = null;
      invClaimClear();
      throw sideCabErr("added");
    }
    markInviteUsed(data, inv.code);
    meta = { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: inv.topic, blobUrl: "mqtt:" + inv.topic, shareOk: true };
    saveMeta();
    var m2 = { v: 2, topic: inv.topic, at: (data.secu && data.secu.at) || Date.now(), wrap: await wrapWithPin(ckRaw, pin), old: null, closed: true };
    saveMeta2(m2);
    localLegacyKey = null;
    await activateSecu(m2, ckRaw);
    state = data;
    backfillHistory();
    lastFait = faitTodayIds();
    lastFaitReady = true;
    seedTxWatch();
    rememberPin(pin);
    unlocked = true;
    pendingInvite = null;
    try { await persist(true); } catch (eP) {} /* publie tout de suite : les autres téléphones voient l’invitation utilisée */
    invClaimClear();
    ensureCabRegistry();
    enterApp(false);
  }

  async function unlockV2(pin, m2) {
    var ckRaw;
    try { ckRaw = await unwrapWithPin(m2.wrap, pin); } catch (eW) {
      pinFail();
      $("pin-error").textContent = "PIN incorrect.";
      $("pin-error").hidden = false;
      pinBuf = "";
      setPinDots();
      return;
    }
    pinOkReset();
    meta = loadMeta() || {};
    rememberPin(pin);
    localLegacyKey = null;
    if (!m2.closed && meta.pinHash && meta.salt) {
      try {
        if ((await pinHash(pin, unb64(meta.salt))) === meta.pinHash) localLegacyKey = await deriveKey(pin, unb64(meta.salt));
      } catch (eL) { localLegacyKey = null; }
    }
    await activateSecu(m2, ckRaw);
    var loaded = null;
    try {
      var env2 = JSON.parse(localStorage.getItem(LS_ENC2) || "null");
      if (env2 && env2.ct) loaded = await decryptEnvelope(env2, secu.ck);
    } catch (e2) { loaded = null; }
    if (!loaded && localLegacyKey) {
      try {
        var env1 = JSON.parse(localStorage.getItem(LS_ENC) || "null");
        if (env1 && env1.ct) loaded = await decryptEnvelope(env1, localLegacyKey);
      } catch (e1) { loaded = null; }
    }
    state = normState(loaded || emptyState());
    /* Multi-cabinets : invitation rangée à part → consommée sur le relais avant toute ouverture. */
    var sideInv = await consumeSideInvite();
    if (!sideInv.ok) {
      secu = null;
      key = null;
      sessionPin = "";
      localLegacyKey = null;
      state = emptyState();
      pinBuf = "";
      if (sideInv.why === "used") {
        changeCabinet();
        askConfirm("Invitation refusée", INVITE_REFUSED_MSG, null);
        return;
      }
      $("pin-error").textContent = "Connexion Internet nécessaire pour ouvrir ce cabinet la première fois.";
      $("pin-error").hidden = false;
      setPinDots();
      return;
    }
    if (sideInv.remote) state = normState(mergeState(state, sideInv.remote));
    lastFait = faitTodayIds();
    lastFaitReady = true;
    seedTxWatch();
    unlocked = true;
    if (backfillHistory()) persist(false);
    enterApp(false);
    if (sideInv.code) {
      try { await persist(true); } catch (eP) {}
      updateCabEntry(CAB_BOUND, function (x) { x.inviteUsedAt = Date.now(); delete x.inviteCode; });
    }
  }

  /* Téléphone encore à l’ancienne (ex. resté éteint après la fin de transition) : rejoint via une invitation. */
  async function useInviteOnLegacy(inv) {
    if (!inv || secu || !unlocked || !sessionPin) return false;
    var ckRaw;
    try {
      var opened = await inviteOpen(inv, sessionPin);
      ckRaw = opened.ckRaw;
      inv = opened.inv;
    } catch (e) {
      if (e && e.code === "used") { askConfirm("Invitation refusée", INVITE_REFUSED_MSG, null); return false; }
      toast(e && e.code === "pin" ? "Invitation : le PIN ne correspond pas." : "Invitation : connexion impossible. Vérifiez Internet, puis réessayez.");
      return false;
    }
    var remote = null;
    var env = null;
    try {
      relaisRemember(inv.topic, ckRaw);
      env = await peekMqttEnv(inv.topic, 25000);
      remote = normState(await decryptEnvelope(env, await importAes(ckRaw)));
    } catch (eR) {
      toast("Invitation : connexion impossible. Vérifiez Internet, puis réessayez.");
      return false;
    }
    if (!findLiveInvite(remote, inv.code)) {
      askConfirm("Invitation refusée", INVITE_REFUSED_MSG, null);
      return false;
    }
    /* Multi-cabinets (étape 1) : on ne bascule ce téléphone que vers la suite de SON cabinet
       (au moins un patient en commun). Un autre cabinet est rangé à part : rien n’est fusionné ni écrasé. */
    if (!sameCabinetData(state, remote)) {
      try {
        addSideCabinet({ kind: "invitation", topic: inv.topic, inviteCode: normInviteCode(inv.code), name: cabNameOf(remote), pinLen: String(sessionPin).length === NEW_CABINET_PIN_LEN ? NEW_CABINET_PIN_LEN : 0 }, {
          "tournee.meta": { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: inv.topic, blobUrl: "mqtt:" + inv.topic, shareOk: true },
          "tournee.meta2": { v: 2, topic: inv.topic, at: (remote.secu && remote.secu.at) || Date.now(), wrap: await wrapWithPin(ckRaw, sessionPin), old: null, closed: true },
          "tournee.enc2": JSON.stringify(env)
        });
        toast(SIDE_CAB_MSG);
      } catch (eS) {
        toast("Espace insuffisant sur ce téléphone : l’invitation n’est pas utilisée. Rien n’a changé.");
      }
      return false;
    }
    /* Même cabinet : copie octet pour octet de l’ancien état avant la bascule (rien n’est perdu). */
    try { archiveMainSlot("invitation-ancien-telephone", true); } catch (eA) {
      toast("Espace insuffisant sur ce téléphone : l’invitation n’est pas utilisée. Rien n’a changé.");
      return false;
    }
    markInviteUsed(remote, inv.code);
    invClaimClear();
    return adoptPointer({ t: inv.topic, k: b64(ckRaw), at: 0 }, remote, { archived: true });
  }

  /* Deux états du même cabinet partagent leurs patients (identifiants aléatoires, gardés par la sécurisation). */
  function sameCabinetData(a, b) {
    function ids(s) {
      var o = {};
      ((s && s.patients) || []).forEach(function (p) { if (p && p.id) o[p.id] = true; });
      Object.keys((s && s.deleted) || {}).forEach(function (k) { o[k] = true; });
      return o;
    }
    var ia = ids(a), ib = ids(b);
    return Object.keys(ia).some(function (k) { return !!ib[k]; });
  }

  /* —— Code de récupération (1.91) ——
     24 caractères aléatoires, jamais stockés. On garde la clé du cabinet emballée par une clé dérivée du code
     (PBKDF2-SHA-256, 600 000 tours, sel aléatoire) : sur chaque téléphone (meta2.rec) et en copie retained « …/rec » sur les relais. */
  var REC_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var LS_REC_TRIES = cabLs("tournee.recTries");
  var LS_REC_SEEN = cabLs("tournee.recSeen");
  var recShownCode = "";
  var recCkPending = null;
  var recPubPending = false;
  var recRelaySeenId = "";
  var recPubTimer = null;

  function randomRecCode() {
    var b = crypto.getRandomValues(new Uint8Array(24));
    var s = "";
    for (var i = 0; i < 24; i++) s += REC_ABC[b[i] % 32];
    return s;
  }
  function normRecCode(s) {
    return String(s || "").toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "");
  }
  function fmtRecCode(c) {
    return String(c || "").replace(/(.{4})(?=.)/g, "$1 ");
  }
  function validRec(r) {
    return !!(r && r.id && r.s && r.i && r.c && Number(r.at) > 0);
  }
  function recFields(r) {
    return { id: String(r.id), at: Number(r.at) || 0, s: r.s, i: r.i, c: r.c, n: r.n || WRAP_ITERS };
  }

  function mergeRecMeta(a, b) {
    if (!a && !b) return undefined;
    if (!a || !a.id) return b && b.id ? { id: b.id, at: Number(b.at) || 0 } : undefined;
    if (!b || !b.id) return { id: a.id, at: Number(a.at) || 0 };
    return (Number(b.at) || 0) > (Number(a.at) || 0) ? { id: b.id, at: Number(b.at) || 0 } : { id: a.id, at: Number(a.at) || 0 };
  }

  function mergeSecLog(a, b) {
    var map = {};
    (a || []).concat(b || []).forEach(function (e) {
      if (!e || e.kind !== "recovery" || !e.at) return;
      var k = e.kind + "|" + e.at + "|" + String(e.by || "");
      if (!map[k]) map[k] = { kind: "recovery", at: Number(e.at) || 0, by: String(e.by || "").slice(0, 24), id: String(e.id || "").slice(0, 32) };
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (x, y) { return x.at - y.at; }).slice(-50);
  }

  async function makeRecWrap(ckRaw, code) {
    var w = await wrapWithPin(ckRaw, code);
    return { id: randHex(8), at: Date.now(), s: w.s, i: w.i, c: w.c, n: w.n };
  }

  function publishRec() {
    var m2 = loadMeta2();
    if (!secu || !m2 || !validRec(m2.rec)) return false;
    if (state && state.rec && state.rec.id && state.rec.id !== m2.rec.id) return false;
    var msg = recFields(m2.rec);
    msg.kind = "rec";
    msg.v = 1;
    if (mqttHandle && mqttHandle.publishTo && mqttLive && mqttHandle.publishTo("rec", JSON.stringify(msg), true)) {
      recPubPending = false;
      recRelaySeenId = msg.id;
      return true;
    }
    recPubPending = true;
    clearTimeout(recPubTimer);
    recPubTimer = setTimeout(function () { if (recPubPending && unlocked) publishRec(); }, 3000);
    return false;
  }

  /* Copie de secours reçue des relais. */
  var pendingRecEnv = null;
  function handleRecEnv(env) {
    if (!validRec(env)) return;
    var m2 = loadMeta2();
    if (!secu || !m2 || !unlocked) { pendingRecEnv = env; return; } /* reçu pendant la jonction : appliqué après */
    pendingRecEnv = null;
    recRelaySeenId = String(env.id);
    var cur = m2.rec;
    var auth = state && state.rec;
    if (auth && auth.id && auth.id !== env.id && (auth.at || 0) > (Number(env.at) || 0)) {
      /* Copie périmée sur les relais (code remplacé) : on republie la bonne si on l’a. */
      if (cur && cur.id === auth.id) setTimeout(publishRec, 1500);
      return;
    }
    if (!validRec(cur) || (Number(env.at) || 0) > (cur.at || 0)) {
      m2.rec = recFields(env);
      saveMeta2(m2);
    } else if (cur.id !== env.id && (cur.at || 0) > (Number(env.at) || 0) && (!auth || auth.id === cur.id)) {
      setTimeout(publishRec, 1500);
    }
  }

  /* Un code remplacé ailleurs n’est plus accepté ici (copie locale effacée). */
  function syncRecLocal() {
    if (!secu || !state || !state.rec || !state.rec.id) return;
    var m2 = loadMeta2();
    if (!m2 || !m2.rec) return;
    if (m2.rec.id !== state.rec.id && (m2.rec.at || 0) < (state.rec.at || 0)) {
      delete m2.rec;
      saveMeta2(m2);
    }
  }

  function recOnConnect() {
    setTimeout(function () {
      if (!secu || !unlocked) return;
      var m2 = loadMeta2();
      if (!m2 || !validRec(m2.rec)) return;
      if (recPubPending || recRelaySeenId !== m2.rec.id) publishRec();
    }, 4000);
  }


  /* 1.99.104/106 : récupération après réinstallation. Le code de récupération (24 caractères, ~120 bits)
     désigne une salle relais dérivée par empreinte ; elle ne contient que le sujet et la clé du cabinet
     emballée par ce même code. Aucun code cabinet + PIN seul n’ouvre un cabinet sécurisé. */
  async function recoveryRoomParts(code) {
    var te = new TextEncoder();
    var roomHash = await sha256(te.encode("vydel-rec-room-v1|" + code));
    var keyRaw = await sha256(te.encode("vydel-rec-key-v1|" + code));
    return { room: hexOf(roomHash.slice(0, 16)), keyRaw: keyRaw };
  }
  function recoveryRoomPublish(code, payload) {
    return recoveryRoomParts(code).then(function (p) {
      return new Promise(function (resolve) {
        var done = false, rcl = relaisConnect(p.room, p.keyRaw, { once: true });
        var to = setTimeout(function () { finish(false); }, 9000);
        function finish(ok) { if (done) return; done = true; clearTimeout(to); try { rcl.end(); } catch (e) {} resolve(ok); }
        rcl.on("connect", function () {
          rcl.publish("tournee/" + p.room + "/rec", payload, { retain: true, qos: 1 }, function (e) { finish(!e); });
        });
        rcl.on("error", function () { finish(false); });
        rcl.on("close", function () { if (!done) finish(false); });
      });
    }).catch(function () { return false; });
  }
  async function publishRecoveryRoom(code, rec) {
    if (!secu || !validRec(rec)) return false;
    return recoveryRoomPublish(code, JSON.stringify({ kind: "recroom", v: 1, topic: secu.topic, rec: recFields(rec), at: rec.at }));
  }
  async function fetchRecoveryRoom(code) {
    var p = await recoveryRoomParts(code);
    relaisRemember(p.room, p.keyRaw);
    var env = await peekMqttEnv(p.room, 15000, "rec", function (e) { return e && e.kind === "recroom" && /^[0-9a-f]{32}$/.test(String(e.topic || "")) && validRec(e.rec); });
    return env;
  }
  function existingKnownName(data, name) {
    var f = foldName(name), known = false, any = false;
    ((data && data.roster) || []).forEach(function (r) { if (r && r.name) { any = true; if (foldName(r.name) === f) known = true; } });
    Object.keys((data && data.roles) || {}).forEach(function (k) { var r = data.roles[k]; any = true; if (k === f || (r && foldName(r.name) === f)) known = true; });
    Object.keys((data && data.presence) || {}).forEach(function (n) { any = true; if (foldName(n) === f) known = true; });
    return known || !any;
  }
  async function joinWithRecoveryCode(pin, name, code) {
    var room = await fetchRecoveryRoom(code);
    var ckRaw = await unwrapWithPin(room.rec, code);
    if (!ckRaw || ckRaw.length !== 32) throw joinErr("key");
    var occupied = mainSlotOccupied();
    if (occupied && cabIdByTopic(room.topic)) throw sideCabErr("same");
    var got = await peekAllRelays(room.topic, 25000, ckRaw);
    var data = normState(await decryptEnvelope(got.env, await importAes(ckRaw)));
    if (!data.rec || data.rec.id !== room.rec.id) throw joinErr("used");
    if (!existingKnownName(data, name)) throw joinErr("name");
    var blocked = data.blocked && data.blocked[foldName(name)];
    if (blocked && blocked.on) throw joinErr("blocked");
    var m2 = { v: 2, topic: room.topic, at: (data.secu && data.secu.at) || Date.now(), wrap: await wrapWithPin(ckRaw, pin), old: null, closed: true, rec: recFields(room.rec) };
    if (occupied) {
      addSideCabinet({ kind: "recuperation", topic: room.topic, name: cabNameOf(data), pinLen: String(pin).length === NEW_CABINET_PIN_LEN ? NEW_CABINET_PIN_LEN : 0 }, {
        "tournee.meta": { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: room.topic, blobUrl: "mqtt:" + room.topic, shareOk: true },
        "tournee.meta2": m2,
        "tournee.enc2": JSON.stringify(got.env)
      });
      throw sideCabErr("added");
    }
    meta = { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: room.topic, blobUrl: "mqtt:" + room.topic, shareOk: true };
    saveMeta(); saveMeta2(m2);
    try { localStorage.setItem(LS_ENC2, JSON.stringify(got.env)); } catch (e) {}
    setLocalDisplayName(name);
    localLegacyKey = null;
    await activateSecu(m2, ckRaw);
    state = data;
    backfillHistory(); lastFait = faitTodayIds(); lastFaitReady = true; seedTxWatch();
    rememberPin(pin); unlocked = true;
    ensureTx(); state.secLog = mergeSecLog(state.secLog, [{ kind: "recovery", at: Date.now(), by: name }]);
    try { await persist(true); } catch (eP) {}
    ensureCabRegistry(); enterApp(false);
    /* Code utilisé : on le remplace et on efface l’ancien dépôt de récupération. */
    recoveryRoomPublish(code, "");
    setTimeout(function () { createRecoveryCode(true); }, 600);
  }
  function openExistingCabinet() {
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if (unlocked) lockNow();
    if ($("existing-error")) $("existing-error").hidden = true;
    if ($("existing-name")) $("existing-name").value = localDisplayName() || "";
    if ($("existing-pin")) $("existing-pin").value = "";
    if ($("existing-code")) $("existing-code").value = "";
    showScreen("screen-existing");
  }
  async function recoverExistingCabinet() {
    var name = String(($("existing-name") || {}).value || "").trim().slice(0, 24);
    var pin = String(($("existing-pin") || {}).value || "").replace(/\D/g, "");
    var raw = String(($("existing-code") || {}).value || "").trim();
    var err = $("existing-error");
    function fail(msg) { err.textContent = msg; err.hidden = false; }
    if (!name) return fail("Indiquez le prénom déjà connu du cabinet.");
    if (pin.length < 4 || pin.length > 6) return fail("PIN : 4 à 6 chiffres.");
    var recCode = normRecCode(raw);
    err.textContent = "Récupération…"; err.hidden = false;
    try {
      if (recCode.length === 24 && !/vi=|vj=/.test(raw)) {
        await joinWithRecoveryCode(pin, name, recCode);
        return;
      }
      if (raw) {
        /* Invitation : même chemin sûr, rôle déjà membre présélectionné. */
        setLocalDisplayName(name);
        if ($("join-invite")) $("join-invite").value = raw;
        if ($("join-pin")) $("join-pin").value = pin;
        Array.prototype.forEach.call(document.querySelectorAll('input[name="join-role"]'), function (x) { x.checked = x.value === "membre"; });
        showScreen("screen-join");
        await joinCabinet();
        return;
      }
      fail("Il manque le code de récupération ou une invitation. Le PIN seul ne peut pas rouvrir un cabinet sécurisé. Depuis un téléphone déjà connecté, créez une invitation ou un nouveau code de récupération (Menu → Sécurité).");
    } catch (e) {
      if (e && e.code === "added") { err.hidden = true; showCabList(); toast("Cabinet récupéré sur ce téléphone. Touchez-le pour l’ouvrir."); return; }
      if (e && e.code === "same") return fail(SAME_CAB_MSG);
      if (e && e.code === "name") return fail("Ce prénom n’est pas connu de ce cabinet. Tapez exactement le prénom déjà utilisé.");
      if (e && e.code === "blocked") return fail("Cet accès a été retiré par un administrateur.");
      if (e && e.code === "used") return fail("Ce code de récupération a été remplacé. Utilisez le dernier code ou une invitation.");
      fail("Récupération impossible avec ce code. S’il date d’avant cette version, il n’est pas encore déposé pour la réinstallation : depuis un téléphone déjà connecté, créez une invitation ou un nouveau code de récupération, puis réessayez ici.");
    }
  }

  async function createRecoveryCode(force) {
    if (!secu || !unlocked) { toast("Disponible une fois le cabinet sécurisé."); return; }
    if (!force && (!isAdmin() || isKicked())) { toast("Réservé à un administrateur."); return; }
    var code = randomRecCode();
    var rec = await makeRecWrap(secu.ckRaw, code);
    var m2 = loadMeta2();
    if (!m2) return;
    m2.rec = rec;
    saveMeta2(m2);
    ensureTx();
    state.rec = { id: rec.id, at: rec.at };
    await persist(true);
    publishRec();
    try { await publishRecoveryRoom(code, rec); } catch (eRoom) {}
    showRecCode(code);
    renderSecuModal();
  }

  function showRecCode(code) {
    recShownCode = code;
    $("rec-code").textContent = fmtRecCode(code);
    $("rec-step-show").hidden = false;
    $("rec-step-check").hidden = true;
    $("rec-check-input").value = "";
    $("rec-check-error").hidden = true;
    $("rec-mail-error").hidden = true;
    if ($("modal-tuto") && !$("modal-tuto").hidden) {
      $("modal-tuto").hidden = true;
      tutoHeldByRec = true;
    }
    $("modal-rec").hidden = false;
  }

  function recMailHref(addr, code) {
    var body = "Code de récupération Vydel :\n\n" + fmtRecCode(code) +
      "\n\nGardez ce mail, ne le transférez pas. Il permet de choisir un nouveau PIN sur un téléphone du cabinet si le PIN est oublié." +
      "\nRangez-le à part du PIN. N’ajoutez aucune autre information à ce mail.";
    return "mailto:" + encodeURIComponent(addr) + "?subject=" + encodeURIComponent("Vydel — code de récupération") + "&body=" + encodeURIComponent(body);
  }

  if ($("btn-rec-mail")) $("btn-rec-mail").addEventListener("click", function () {
    var addr = String($("rec-mail").value || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
      $("rec-mail-error").textContent = "Adresse e-mail non valable.";
      $("rec-mail-error").hidden = false;
      return;
    }
    $("rec-mail-error").hidden = true;
    var a = document.createElement("a");
    a.href = recMailHref(addr, recShownCode);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });
  function recCodeText() { return "Code de récupération Vydel :\n\n" + fmtRecCode(recShownCode) + "\n\nGardez-le précieusement, à part du PIN. Ne le transférez à personne."; }
  if ($("btn-rec-copy")) $("btn-rec-copy").addEventListener("click", function () { if (navigator.clipboard) navigator.clipboard.writeText(recCodeText()).then(function(){toast("Code copié.");}).catch(function(){toast("Copie impossible.");}); });
  if ($("btn-rec-share")) $("btn-rec-share").addEventListener("click", function () { if (navigator.share) navigator.share({title:"Vydel — code de récupération",text:recCodeText()}).catch(function(){}); else if (navigator.clipboard) navigator.clipboard.writeText(recCodeText()).then(function(){toast("Code copié.");}); });
  if ($("btn-rec-download")) $("btn-rec-download").addEventListener("click", function () { var a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([recCodeText()],{type:"text/plain"})); a.download="vydel-code-recuperation.txt"; document.body.appendChild(a); a.click(); a.remove(); });
  if ($("btn-rec-noted")) $("btn-rec-noted").addEventListener("click", function () {
    $("rec-step-show").hidden = true;
    $("rec-step-check").hidden = false;
    $("rec-check-error").hidden = true;
    setTimeout(function () { try { $("rec-check-input").focus(); } catch (e) {} }, 100);
  });
  if ($("btn-rec-back")) $("btn-rec-back").addEventListener("click", function () {
    $("rec-step-show").hidden = false;
    $("rec-step-check").hidden = true;
  });
  if ($("btn-rec-check")) $("btn-rec-check").addEventListener("click", function () {
    var v = normRecCode($("rec-check-input").value);
    if (!$("rec-check-saved") || !$("rec-check-saved").checked) { $("rec-check-error").textContent = "Cochez d’abord : je l’ai noté ou pris en photo."; $("rec-check-error").hidden = false; return; }
    if (v.length !== 4 || v !== recShownCode.slice(-4)) {
      $("rec-check-error").textContent = "Ce ne sont pas les 4 derniers caractères. Revoyez le code.";
      $("rec-check-error").hidden = false;
      return;
    }
    recShownCode = "";
    $("rec-code").textContent = "";
    $("rec-mail").value = "";
    $("modal-rec").hidden = true;
    try { localStorage.setItem("tournee.recRemind", cabTopic() + "|" + (Date.now() + 3*86400000)); } catch(eR) {}
    toast("Code de récupération enregistré. Il ne sera plus affiché.");
    if (tutoHeldByRec && unlocked) {
      tutoHeldByRec = false;
      setTimeout(function () { showTutoStep(); }, 300);
    }
  });

  /* Essais : délai progressif après 3 échecs (30 s, 1 min, 2 min… jusqu’à 1 h). */
  function recTries() {
    try { var t = JSON.parse(localStorage.getItem(LS_REC_TRIES) || "null"); return t && typeof t.n === "number" ? t : { n: 0, until: 0 }; } catch (e) { return { n: 0, until: 0 }; }
  }
  function recFail() {
    var t = recTries();
    t.n += 1;
    t.until = t.n >= 3 ? Date.now() + Math.min(3600000, 30000 * Math.pow(2, t.n - 3)) : 0;
    try { localStorage.setItem(LS_REC_TRIES, JSON.stringify(t)); } catch (e) {}
    return t;
  }
  function recWaitLabel(ms) {
    var s = Math.ceil(ms / 1000);
    return s < 60 ? s + " s" : Math.ceil(s / 60) + " min";
  }

  function openRecUse() {
    $("rec-use-input").value = "";
    $("rec-use-error").hidden = true;
    $("modal-rec-use").hidden = false;
    setTimeout(function () { try { $("rec-use-input").focus(); } catch (e) {} }, 100);
  }

  async function submitRecUse() {
    var err = $("rec-use-error");
    var t = recTries();
    if (t.until && Date.now() < t.until) {
      err.textContent = "Trop d’essais. Réessayez dans " + recWaitLabel(t.until - Date.now()) + ".";
      err.hidden = false;
      return;
    }
    var code = normRecCode($("rec-use-input").value);
    if (code.length !== 24) {
      err.textContent = "Le code fait 24 caractères (6 groupes de 4).";
      err.hidden = false;
      return;
    }
    var m2 = loadMeta2();
    if (!m2) { err.textContent = "Ce téléphone n’a pas de cabinet sécurisé."; err.hidden = false; return; }
    err.textContent = "Vérification…";
    err.hidden = false;
    var rec = validRec(m2.rec) ? m2.rec : null;
    if (!rec) {
      /* Téléphone verrouillé sans copie locale : la copie du cabinet sur le relais n’est lisible
         qu’avec la clé du cabinet. On lit d’abord la salle de récupération dérivée du code,
         acceptée seulement si elle désigne CE cabinet (même sujet). */
      try {
        var room = await fetchRecoveryRoom(code);
        if (room && m2.topic && room.topic === m2.topic && validRec(room.rec)) rec = room.rec;
      } catch (eR) { rec = null; }
      /* Ancienne copie (avant 1.99.80) : lecture ponctuelle comme avant. */
      if (!rec && m2.topic) {
        try {
          rec = await peekMqttEnv(m2.topic, 20000, "rec", function (e) { return e && e.kind === "rec" && validRec(e); });
        } catch (eP) { rec = null; }
      }
      if (!rec) { err.textContent = "Copie de secours introuvable. Vérifiez Internet, puis réessayez."; return; }
    }
    var ckRaw = null;
    try { ckRaw = await unwrapWithPin(rec, code); } catch (eU) { ckRaw = null; }
    if (!ckRaw) {
      var tf = recFail();
      err.textContent = "Code incorrect." + (tf.until ? " Prochain essai dans " + recWaitLabel(tf.until - Date.now()) + "." : "");
      return;
    }
    /* Code remplacé entre-temps (état local plus récent) : refusé. */
    try {
      var envL = JSON.parse(localStorage.getItem(LS_ENC2) || "null");
      if (envL && envL.ct) {
        var stL = await decryptEnvelope(envL, await importAes(ckRaw));
        if (stL && stL.rec && stL.rec.id && stL.rec.id !== rec.id && (stL.rec.at || 0) > (rec.at || 0)) {
          recFail();
          err.textContent = "Ce code a été remplacé. Utilisez le dernier code remis.";
          return;
        }
      }
    } catch (eS) {}
    try { localStorage.removeItem(LS_REC_TRIES); } catch (eT) {}
    recCkPending = ckRaw;
    $("modal-rec-use").hidden = true;
    openPin("rec-setup", "Nouveau PIN", "Code accepté. Choisissez un nouveau PIN (4 à 6 chiffres) pour ce téléphone.");
  }

  async function finishRecovery(newPin) {
    var ckRaw = recCkPending;
    recCkPending = null;
    var m2 = loadMeta2();
    if (!ckRaw || !m2) { showScreen("screen-welcome"); return; }
    /* Nouveau verrou PIN (nouveau sel) ; l’ancien verrou et la copie liée à l’ancien code disparaissent. */
    m2.wrap = await wrapWithPin(ckRaw, newPin);
    delete m2.rec;
    saveMeta2(m2);
    meta = loadMeta() || {};
    if (meta.pinHash) { meta.pinHash = ""; saveMeta(); }
    try { localStorage.removeItem(LS_ENC); } catch (eE) {}
    localLegacyKey = null;
    rememberPin(newPin);
    await activateSecu(m2, ckRaw);
    var loaded = null;
    try {
      var env2 = JSON.parse(localStorage.getItem(LS_ENC2) || "null");
      if (env2 && env2.ct) loaded = await decryptEnvelope(env2, secu.ck);
    } catch (e2) { loaded = null; }
    state = normState(loaded || emptyState());
    lastFait = faitTodayIds();
    lastFaitReady = true;
    seedTxWatch();
    unlocked = true;
    pinFirst = "";
    pinBuf = "";
    var now = Date.now();
    ensureTx();
    state.secLog = mergeSecLog(state.secLog, [{ kind: "recovery", at: now, by: localDisplayName() || "?" }]);
    try { localStorage.setItem(LS_REC_SEEN, String(now)); } catch (eS) {}
    enterApp(false);
    /* L’ancien code est annulé : nouveau code tout de suite (copie locale + relais remplacées). */
    await createRecoveryCode(true);
    toast("Nouveau PIN enregistré. Notez le nouveau code de récupération.");
  }

  /* Rappel d’ordonnance : à partir de 7 jours avant la date de fin (bandeau + repère sur la fiche). */
  function ordoVeillePatients() {
    return ((state && state.patients) || []).filter(function (p) { return !isPatientGone(p) && isPatientActif(p) && ordoVeille(p); });
  }
  function ordoAlertWhen(d) {
    var days = ordoDaysLeft(d);
    if (days === 0) return "aujourd’hui";
    if (days === 1) return "demain";
    return "dans " + days + " jours";
  }
  function renderOrdoBanner() {
    var b = $("ordo-banner");
    if (!b || !unlocked) return;
    /* 5 améliorations (30/12/2026) : bandeau tournée « ordonnances qui
       expirent cette semaine », un appui = écran Ordonnances. Rien
       n'expire dans les 7 jours = pas de bandeau. */
    var n = 0;
    ordoVeillePatients().forEach(function (p) {
      n += ordoDateList(p).filter(ordoInAlertWindow).length;
    });
    if (!n) { b.hidden = true; return; }
    var text = "⚠️ " + n + " ordonnance" + (n > 1 ? "s expirent" : " expire") +
      " cette semaine — Touchez ici pour les voir et demander le renouvellement";
    $("ordo-banner-text").textContent = text;
    $("ordo-banner-text").title = text;
    b.hidden = false;
    maybeOrdoNotif(n);
  }
  /* Notification locale seulement si l’appli est ouverte et les notifications déjà autorisées (une fois par jour, sans nom). */
  function maybeOrdoNotif(n) {
    try {
      if (!("Notification" in window) || Notification.permission !== "granted") return;
      if (localStorage.getItem(LS_ORDO_NOTIF) === todayISO()) return;
      localStorage.setItem(LS_ORDO_NOTIF, todayISO());
      var body = "Ordonnance à renouveler dans les 7 jours pour " + n + " patient" + (n > 1 ? "s" : "") + ". Ouvrez Vydel pour voir.";
      if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then(function (reg) { reg.showNotification("Vydel", { body: body, tag: "ordo-" + todayISO(), icon: "./icons/icon-192.png" }); }).catch(function () {});
      }
    } catch (e) {}
  }
  if ($("ordo-banner-x")) $("ordo-banner-x").addEventListener("click", function () {
    try { localStorage.setItem(LS_ORDO_BANNER, todayISO()); } catch (e) {}
    $("ordo-banner").hidden = true;
  });

  function renderRecBanner() {
    var b = $("rec-banner");
    if (!b) return;
    var seen = 0;
    try { seen = Number(localStorage.getItem(LS_REC_SEEN) || 0) || 0; } catch (e) {}
    var list = ((state && state.secLog) || []).filter(function (e) { return e && e.kind === "recovery" && e.at > seen; });
    if (!list.length) { b.hidden = true; return; }
    var last = list[list.length - 1];
    var d = new Date(last.at);
    $("rec-banner-text").textContent = "PIN réinitialisé par code de récupération le " +
      d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) + " à " +
      d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) +
      " sur le téléphone de " + (last.by && last.by !== "?" ? last.by : "(prénom non indiqué)") + ".";
    b.setAttribute("data-at", String(last.at));
    b.hidden = false;
  }
  if ($("rec-banner-x")) $("rec-banner-x").addEventListener("click", function () {
    var at = $("rec-banner").getAttribute("data-at") || "0";
    try { localStorage.setItem(LS_REC_SEEN, at); } catch (e) {}
    $("rec-banner").hidden = true;
  });

  /* 1.99.25 : bandeau « Notez votre code de récupération » (nouveau cabinet), à la place de la fenêtre imposée avant le prénom. */
  var LS_REC_TODO = "tournee.recTodo";
  var recTodoHidden = false;
  function renderRecTodo() {
    var b = $("rec-todo-banner");
    if (!b) return;
    var t = (meta && meta.blobId) || "";
    var rem = ""; try { rem = localStorage.getItem("tournee.recRemind") || ""; } catch(eR) {}
    var parts = rem.split("|");
    var due = parts[0] === t && Number(parts[1] || 0) > 0 && Date.now() >= Number(parts[1]) && unlocked && !!secu && !!(state && state.rec && state.rec.id) && !recTodoHidden && !isKicked();
    var on = !!t && lsGet(LS_REC_TODO) === t && unlocked && !!secu && !!(state && !(state.rec && state.rec.id)) && !recTodoHidden && !isKicked();
    if (due) { $("rec-todo-text").textContent = "Vérifiez que vous retrouvez votre code de récupération (papier ou photo), à part du PIN."; $("btn-rec-todo").textContent = "Je l’ai retrouvé"; }
    b.hidden = !(due || on);
  }
  if ($("btn-rec-todo")) $("btn-rec-todo").addEventListener("click", function () {
    if (state && state.rec && state.rec.id) { try { localStorage.removeItem("tournee.recRemind"); } catch(eR) {} $("rec-todo-banner").hidden = true; toast("Parfait, gardez-le à part du PIN."); return; }
    $("rec-todo-banner").hidden = true;
    createRecoveryCode(true);
  });
  if ($("rec-todo-x")) $("rec-todo-x").addEventListener("click", function () {
    recTodoHidden = true;
    $("rec-todo-banner").hidden = true;
  });

  if ($("btn-pin-forgot")) $("btn-pin-forgot").addEventListener("click", openRecUse);
  if ($("btn-rec-use-go")) $("btn-rec-use-go").addEventListener("click", function () { submitRecUse(); });
  if ($("btn-rec-use-cancel")) $("btn-rec-use-cancel").addEventListener("click", function () { $("modal-rec-use").hidden = true; });
  if ($("btn-secu-rec")) $("btn-secu-rec").addEventListener("click", function () {
    var has = state && state.rec && state.rec.id;
    if (!has) { if ($("modal-secu")) $("modal-secu").hidden = true; createRecoveryCode(false); return; }
    askConfirm("Remplacer le code de récupération ?", "L’ancien code ne marchera plus. Le nouveau code s’affiche une seule fois.", function () {
      if ($("modal-secu")) $("modal-secu").hidden = true;
      createRecoveryCode(false);
    });
  });

  function showMovedNotice() {
    if (movedShown || secu) return;
    movedShown = true;
    askConfirm(
      "Cabinet sécurisé",
      "Le cabinet est passé à la nouvelle protection. Mettez l’appli à jour (Menu → Mettre à jour). Si ça ne suffit pas, demandez un lien d’invitation à un administrateur du cabinet.",
      null
    );
  }

  function renderSecuModal() {
    var box = $("modal-secu");
    if (!box) return;
    var text = $("secu-text");
    var list = $("secu-list");
    var go = $("btn-secu-go");
    var closeBtn = $("btn-secu-close-old");
    var inv = $("btn-secu-invite");
    var admin = isAdmin() && !isKicked();
    if ($("secu-paste")) $("secu-paste").hidden = !!secu;
    if (!secu) {
      if (text) text.textContent = "Ce cabinet utilise encore l’ancienne protection : le PIN sert aussi de clé. Sécuriser crée une vraie clé secrète sur ce téléphone et l’envoie tout seul aux autres téléphones du cabinet. Même PIN, mêmes patients, rien à refaire.";
      if (list) list.textContent = "";
      if (go) go.hidden = !admin;
      if (closeBtn) closeBtn.hidden = true;
      if (inv) inv.hidden = true;
      return;
    }
    if (go) go.hidden = true;
    if (inv) inv.hidden = !admin;
    var st = state.secu || {};
    var since = st.at ? formatDateFr(toISODate(new Date(st.at))) : "";
    var acks = Object.keys(st.acks || {});
    var ackF = acks.map(foldName);
    var cutoff = Date.now() - 30 * 86400000;
    var pending = Object.keys(state.presence || {}).filter(function (n) {
      var f = foldName(n);
      return (state.presence[n] || 0) > cutoff && ackF.indexOf(f) === -1 && f !== "developpeur" && f !== "pepper";
    });
    var done = secu.closed || !secu.old;
    if (text) {
      text.textContent = done
        ? "Cabinet sécurisé" + (since ? " depuis le " + since : "") + ". Pour un nouveau téléphone : Inviter un téléphone (le PIN se donne en personne)."
        : "Cabinet sécurisé" + (since ? " depuis le " + since : "") + ". Transition en cours : les téléphones pas encore à jour continuent de marcher. Fin automatique le " + formatDateFr(toISODate(new Date(secuCloseAt()))) + ".";
    }
    if (list) {
      list.textContent = "Téléphones passés : " + (acks.length ? acks.join(", ") : "—")
        + (pending.length ? "\nPas encore passés : " + pending.join(", ") : "");
    }
    if (closeBtn) closeBtn.hidden = !admin || done;
    var recBtn = $("btn-secu-rec");
    var recSt = $("secu-rec-status");
    var hasRec = !!(state.rec && state.rec.id);
    if (recBtn) {
      recBtn.hidden = !admin;
      recBtn.textContent = hasRec ? "Remplacer le code de récupération" : "Créer un code de récupération";
    }
    if (recSt) {
      recSt.hidden = false;
      recSt.textContent = hasRec
        ? "Code de récupération : créé le " + formatDateFr(toISODate(new Date(state.rec.at))) + ". Il n’est plus affichable ; en cas de perte, un admin en crée un nouveau."
        : "Pas encore de code de récupération. Sans lui, un PIN oublié sans autre téléphone du cabinet = données perdues.";
    }
  }

  /* 1.97 — « X/Y téléphones sécurisés » dans le menu, sous « Sécurité du cabinet ».
     Chaque téléphone qui détient la clé du cabinet s’inscrit lui-même dans state.secu.acks (secuAck) ;
     cet état ne circule que chiffré avec la clé du cabinet. Y = membres connus (liste du cabinet si
     elle existe, sinon téléphones vus depuis 30 jours), hors personnes retirées et comptes techniques. */
  function secuStatus() {
    if (!secu || !state) return null;
    ensureTx();
    var st = state.secu || {};
    var acks = st.acks || {};
    var cutoff = Date.now() - 30 * 86400000;
    var map = {};
    function add(n) {
      n = String(n || "").trim().slice(0, 24);
      var f = foldName(n);
      if (!f || isHiddenPresence(n) || isBlockedName(n)) return;
      if (!map[f]) map[f] = { name: n, ok: false };
    }
    if (seatPlanOn()) {
      (state.roster || []).forEach(function (rec) { if (rec && rec.name) add(rec.name); });
    } else {
      Object.keys(state.presence || {}).forEach(function (n) { if ((state.presence[n] || 0) > cutoff) add(n); });
      Object.keys(acks).forEach(add);
    }
    var me = localDisplayName();
    if (me) add(me);
    Object.keys(acks).forEach(function (n) { var f = foldName(n); if (map[f]) map[f].ok = true; });
    var all = Object.keys(map).map(function (k) { return map[k]; });
    var pending = all.filter(function (x) { return !x.ok; }).map(function (x) { return x.name; });
    pending.sort(function (a, b) { return a.localeCompare(b, "fr"); });
    return { n: all.length - pending.length, total: all.length, pending: pending };
  }

  function renderMenuSecuStatus() {
    var el = $("menu-secu-status");
    if (!el) return;
    var s = (unlocked && !isKicked()) ? secuStatus() : null;
    if (!s || !s.total) { el.hidden = true; el.textContent = ""; return; }
    el.textContent = s.pending.length
      ? s.n + "/" + s.total + " · en attente : " + s.pending.join(", ")
      : s.n + "/" + s.total + " téléphone" + (s.total > 1 ? "s" : "") + " sécurisé" + (s.total > 1 ? "s" : "") + " ✅";
    el.hidden = false;
  }

  function openSecuModal() {
    if ($("modal-menu")) $("modal-menu").hidden = true;
    renderSecuModal();
    if ($("modal-secu")) $("modal-secu").hidden = false;
  }

  async function tryCreateBlob() { return startShare(); }
  async function startShare() {
    if (!meta) return;
    if (!meta.blobId) meta.blobId = newShareId();
    meta.blobUrl = "mqtt:" + meta.blobId;
    saveMeta();
    startMqtt(meta.blobId);
  }

  async function createCabinet(pin) {
    if (String(pin || "").length < NEW_CABINET_PIN_LEN) {
      toast("Pour un nouveau cabinet, le PIN doit faire 6 chiffres.");
      return;
    }
    if (!canCreateCabinet()) {
      toast("Pour créer un cabinet, il faut un essai offert par une IDEL qui utilise Vydel.");
      showScreen("screen-beta");
      return;
    }
    /* 1.98 : essai — vérifié (signature, annulation) puis premier usage inscrit sur le relais AVANT de créer quoi que ce soit. */
    var trialRes = pendingTrialRes;
    var trialCode = "";
    try { trialCode = sessionStorage.getItem(SS_TRIAL_CODE) || ""; } catch (eT) {}
    var childIss = null;
    if (trialCode && !emergencyCreate && !isDevPhone()) {
      if (!trialRes || trialRes.code !== trialCode) trialRes = await parseAndVerifyBeta(trialCode);
      var trialFail = function (msg) {
        clearBetaSession();
        showScreen("screen-beta");
        if ($("beta-error")) { $("beta-error").hidden = false; $("beta-error").textContent = msg; }
      };
      if (!trialRes || !trialRes.ok) { trialFail((trialRes && trialRes.err) || TRIAL_BAD); return; }
      toast("Vérification de l’essai…");
      if (!trialRes.legacy) childIss = await newIssuerKeys();
      var claim = await trialClaim(trialRes, childIss ? childIss.pub : "");
      if (!claim.ok) { trialFail(claim.err); return; }
    } else trialRes = null;
    /* 1.99.8 : l’essai est émis par le serveur maintenant (un par téléphone), avant de créer quoi que ce soit. */
    toast("Démarrage de l’essai…");
    var essai = await essaiStart();
    if (!essai.ok) {
      clearBetaSession();
      showScreen("screen-essai");
      if ($("essai-error")) { $("essai-error").hidden = false; $("essai-error").textContent = essai.err; }
      toast(essai.err);
      return;
    }
    /* Multi-cabinets (étape 1) : un téléphone qui a déjà un cabinet le garde tel quel ;
       le nouveau cabinet est créé à part (clés suffixées), sans devenir actif ni être publié. */
    if (mainSlotOccupied()) {
      var ckSide = crypto.getRandomValues(new Uint8Array(32));
      var topicSide = randHex(16);
      var atSide = Date.now();
      var stSide = emptyState();
      stSide.cabinetMode = "split";
      stSide.roster = [];
      stSide.secu = { at: atSide, closedAt: 0, acks: {} };
      stSide.trial = essai.trial; /* 1.99.10 : essai émis par le serveur, aussi pour un cabinet ajouté à côté */
      if (childIss && trialRes) stSide.trialIssuer = { kid: childIss.kid, pub: childIss.pub, jwk: childIss.jwk, chain: null, at: Date.now(), req: trialRes.h };
      var sideId = addSideCabinet({ kind: "creation", topic: topicSide, pinLen: NEW_CABINET_PIN_LEN }, {
        "tournee.meta": { salt: b64(crypto.getRandomValues(new Uint8Array(16))), pinHash: "", blobId: topicSide, blobUrl: "mqtt:" + topicSide, shareOk: false },
        "tournee.meta2": { v: 2, topic: topicSide, at: atSide, wrap: await wrapWithPin(ckSide, pin), old: null, closed: true },
        "tournee.enc2": JSON.stringify(await encV2(stSide, await importAes(ckSide)))
      });
      var burnSide = pendingBetaId;
      try { burnSide = burnSide || sessionStorage.getItem(SS_BETA_ID) || ""; } catch (eB2) {}
      if (burnSide) markBetaUsed(burnSide);
      if (trialRes && trialRes.id) markBetaUsed(trialRes.id);
      clearBetaSession();
      emergencyCreate = false;
      pinFirst = "";
      pinBuf = "";
      /* 1.99.128-app : l’essai du cabinet ajouté est rattaché au serveur dès sa création (g/pg calculés avec SA clé),
         sans attendre sa première ouverture : sinon le /start suivant était pris pour une reprise (3e cabinet possible).
         Puis le nouveau cabinet s’ouvre directement, sans repasser par « Mes cabinets » ni redemander son PIN. */
      await linkSideTrial(essai.trial, ckSide);
      pinFirst = "";
      pinBuf = "";
      var opened = false;
      try {
        sessionStorage.setItem(SS_CAB_OPEN_ONCE, JSON.stringify({ id: sideId, pin: String(pin), at: Date.now() }));
        sessionStorage.setItem(SS_CAB_PICK, sideId);
        opened = true;
      } catch (eO) { opened = false; }
      if (opened) { location.reload(); return; }
      toast(SIDE_CAB_MSG);
      continueAfterCgu();
      return;
    }
    rememberPin(pin);
    /* 1.91 : nouveau cabinet directement en mode sécurisé (clé et sujet aléatoires). */
    var ckRaw = crypto.getRandomValues(new Uint8Array(32));
    var topicNew = randHex(16);
    meta = {
      salt: b64(crypto.getRandomValues(new Uint8Array(16))),
      pinHash: "",
      blobId: topicNew,
      blobUrl: "mqtt:" + topicNew,
      shareOk: false
    };
    var m2c = { v: 2, topic: topicNew, at: Date.now(), wrap: await wrapWithPin(ckRaw, pin), old: null, closed: true };
    saveMeta2(m2c);
    localLegacyKey = null;
    await activateSecu(m2c, ckRaw);
    state = emptyState();
    state.cabinetMode = "split";
    state.roster = [];
    state.secu = { at: m2c.at, closedAt: 0, acks: {} };
    state.trial = essai.trial;
    if (childIss && trialRes) state.trialIssuer = { kid: childIss.kid, pub: childIss.pub, jwk: childIss.jwk, chain: null, at: Date.now(), req: trialRes.h };
    lastFait = [];
    lastFaitReady = true;
    seedTxWatch();
    saveMeta();
    await persist(true);
    unlocked = true;
    var burnId = pendingBetaId;
    try { burnId = burnId || sessionStorage.getItem(SS_BETA_ID) || ""; } catch (eB) {}
    if (burnId) markBetaUsed(burnId);
    if (trialRes && trialRes.id) markBetaUsed(trialRes.id);
    clearBetaSession();
    emergencyCreate = false;
    markNewCabinetOnboarding(); /* 1.99.25 : carte « Ajouter un patient » ; plus de tutoriel ni de code affiché à l’arrivée */
    ensureCabRegistry();
    try { $("toast").hidden = true; } catch (eT2) {}
    skipNotifOnce = true;
    enterApp(true);
    startShare();
    /* 1.99.25 : le code de récupération n’est plus imposé avant le prénom : bandeau « Notez votre code de récupération » ; le code se crée au toucher (ou Menu → Sécurité). */
    lsSet(LS_REC_TODO, cabTopic());
    renderRecTodo();
    setTimeout(function () { essaiSync(true); }, 1500);
  }

  async function applyNewPin(newPin) {
    clearTimeout(putTimer);
    if (secu) {
      var m2p = loadMeta2();
      if (!m2p) return;
      rememberPin(newPin);
      m2p.wrap = await wrapWithPin(secu.ckRaw, newPin);
      saveMeta2(m2p);
      if (localLegacyKey && meta && meta.pinHash) {
        var saltL = await pinSalt(newPin);
        meta.salt = b64(saltL);
        meta.pinHash = await pinHash(newPin, saltL);
        localLegacyKey = await deriveKey(newPin, saltL);
        saveMeta();
      }
      await persist(true);
      pinFirst = "";
      pinBuf = "";
      showScreen("screen-app");
      render();
      renderTransmissions();
      toast("PIN modifié sur ce téléphone. Les autres téléphones gardent leur PIN.");
      syncWatchToIdb();
      return;
    }
    rememberPin(newPin);
    var salt = await pinSalt(newPin);
    key = await deriveKey(newPin, salt);
    meta.salt = b64(salt);
    meta.pinHash = await pinHash(newPin, salt);
    meta.blobId = await pinTopicId(newPin);
    meta.blobUrl = "mqtt:" + meta.blobId;
    saveMeta();
    stopMqtt();
    startMqtt(meta.blobId);
    await persist(true);
    pinFirst = "";
    pinBuf = "";
    showScreen("screen-app");
    render();
    renderTransmissions();
    toast("PIN modifié. L’autre téléphone doit saisir le nouveau.");
    syncWatchToIdb();
  }

  async function tryUnlockWithRemote(pin) {
    if (!meta || !meta.blobId) return false;
    try {
      /* PIN changé par un autre téléphone (cabinet legacy) : lecture ponctuelle de l'ancien sujet. */
      env = await peekMqttEnv(await pinTopicId(pin), 12000, "", function (e) { return e && e.iv && e.ct && e.salt && !e.kind; });
      if (!env || !env.iv || !env.ct || !env.salt) return false;
      var salt = unb64(env.salt);
      var k = await deriveKey(pin, salt);
      var data = await decryptEnvelope(env, k);
      key = k;
      state = data;
      if (!state.patients) state.patients = [];
      if (!state.done) state.done = {};
      if (!state.deleted) state.deleted = {};
      if (!state.transmissions) state.transmissions = {};
      if (!state.patientTx) state.patientTx = {};
      if (!state.invites) state.invites = [];
      if (!state.planning) state.planning = {};
      if (!state.history) state.history = {};
      if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
      meta.salt = env.salt;
      meta.pinHash = await pinHash(pin, salt);
      saveMeta();
      localStorage.setItem(LS_ENC, JSON.stringify(env));
      if (backfillHistory()) persist(false);
      lastFait = faitTodayIds();
      lastFaitReady = true;
      seedTxWatch();
      rememberPin(pin);
      unlocked = true;
      var ptrU = data && data.secuPtr;
      if (state.secuPtr) delete state.secuPtr;
      enterApp(false);
      if (ptrU) adoptPointer(ptrU, null);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function unlockWithPin(pin) {
    var m2u = loadMeta2();
    if (m2u) { await unlockV2(pin, m2u); return; }
    meta = loadMeta();
    if (!meta || !meta.salt || !meta.pinHash) {
      showScreen("screen-welcome");
      return;
    }
    var salt = unb64(meta.salt);
    var h = await pinHash(pin, salt);
    if (h !== meta.pinHash) {
      if (meta.blobId) {
        var remoteOk = await tryUnlockWithRemote(pin);
        if (remoteOk) return;
      }
      pinFail();
      $("pin-error").textContent = "PIN incorrect.";
      $("pin-error").hidden = false;
      pinBuf = "";
      setPinDots();
      return;
    }
    pinOkReset();
    rememberPin(pin);
    key = await deriveKey(pin, salt);
    try {
      var env = JSON.parse(localStorage.getItem(LS_ENC) || "null");
      if (env) state = await decryptEnvelope(env, key);
      else state = emptyState();
    } catch (e) {
      state = emptyState();
    }
    if (!state.patients) state.patients = [];
    if (!state.done) state.done = {};
    if (!state.deleted) state.deleted = {};
    if (!state.transmissions) state.transmissions = {};
    if (!state.patientTx) state.patientTx = {};
    if (!state.planning) state.planning = {};
    if (!state.history) state.history = {};
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    lastFait = faitTodayIds();
    lastFaitReady = true;
    seedTxWatch();
    unlocked = true;
    try {
      meta.blobId = await pinTopicId(pin);
      meta.blobUrl = "mqtt:" + meta.blobId;
      saveMeta();
    } catch (eT) {}
    await pullRemote(false);
    if (!unlocked) return;
    if (!state.history) state.history = {};
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    if (backfillHistory()) persist(false);
    enterApp(false);
  }

  async function joinCabinet() {
    var pin = ($("join-pin").value || "").replace(/\D/g, "");
    var err = $("join-error");
    /* Invitation d’abord (lien collé, message entier ou code court) : reconnue même sans PIN, puis on passe au PIN. */
    var inv0 = null;
    var invRaw0 = $("join-invite") ? $("join-invite").value : "";
    if (invRaw0.trim() || pendingInvite) {
      try { inv0 = await resolveJoinInvite(invRaw0); } catch (eR) { err.textContent = joinInviteErrMsg(eR); err.hidden = false; return; }
    }
    if (pin.length < 4 || pin.length > 6) {
      if (inv0 && pin.length === 0) {
        err.textContent = "Invitation reconnue ✓ Tapez maintenant le PIN du cabinet, puis Rejoindre.";
        err.hidden = false;
        try { $("join-pin").focus(); } catch (eFo) {}
        return;
      }
      err.textContent = "PIN : 4 à 6 chiffres.";
      err.hidden = false;
      return;
    }
    var jrEl = document.querySelector('input[name="join-role"]:checked');
    if ($("join-role") && !jrEl) {
      err.textContent = "Indiquez si vous êtes associé(e), remplaçant(e) ou déjà membre du cabinet.";
      err.hidden = false;
      return;
    }
    setJoinRolePending(jrEl ? jrEl.value : "");
    err.hidden = true;
    err.textContent = "Connexion…";
    err.hidden = false;
    var inv = inv0 || pendingInvite;
    try { if (inv && inv.code) sessionStorage.setItem(SS_JOIN_INV, String(inv.code)); else sessionStorage.removeItem(SS_JOIN_INV); } catch (eJI) {}
    if (inv) {
      try {
        await joinWithInvite(pin, inv);
      } catch (eI) {
        if (eI && eI.code === "added") {
          /* Cabinet ajouté à côté du cabinet existant : retour à « Vos cabinets ». */
          joinAsExtra = false;
          err.hidden = true;
          if ($("join-invite")) $("join-invite").value = "";
          if ($("join-pin")) $("join-pin").value = "";
          try { sessionStorage.removeItem(SS_CAB_PICK); } catch (eS) {}
          CAB_PICKED = false;
          showCabList();
          toast("Cabinet ajouté sur ce téléphone. Touchez-le pour l’ouvrir.");
          return;
        }
        if (!(eI && (eI.code === "same" || eI.code === "added"))) stopMqtt();
        err.textContent = (eI && eI.code === "pin")
          ? "PIN incorrect pour cette invitation." + (eI.left ? " Encore " + eI.left + " essai" + (eI.left > 1 ? "s" : "") + " avec ce lien." : "")
          : (eI && eI.code === "expired")
            ? INVITE_EXPIRED_MSG
          : (eI && eI.code === "used")
            ? INVITE_REFUSED_MSG
            : (eI && eI.code === "same")
              ? SAME_CAB_MSG
              : (eI && eI.code === "added")
                ? SIDE_CAB_MSG
                : (JOIN_MSG[eI && eI.code] || JOIN_MSG.other);
        err.hidden = false;
      }
      return;
    }
    try {
      var blobId = await pinTopicId(pin);
      /* Multi-cabinets (étape 1) : jamais sur les clés d’un cabinet déjà présent. */
      var occupiedL = mainSlotOccupied();
      if (occupiedL && cabIdByTopic(blobId)) { err.textContent = SAME_CAB_MSG; err.hidden = false; return; }
      var env = occupiedL
        ? await peekMqttEnv(blobId, 12000, "", function (e) { return e && e.iv && e.ct && e.salt && !e.kind; })
        : await waitMqttEnv(blobId, 12000);
      if (!env || !env.iv || !env.ct || !env.salt) throw new Error("format");
      var salt = unb64(env.salt);
      var k = await deriveKey(pin, salt);
      var data = await decryptEnvelope(env, k);
      if (occupiedL) {
        addSideCabinet({ kind: "ancien-lien", topic: blobId, name: cabNameOf(normState(data)) }, {
          "tournee.meta": { salt: env.salt, pinHash: await pinHash(pin, salt), blobId: blobId, blobUrl: "mqtt:" + blobId, shareOk: true },
          "tournee.enc": JSON.stringify(env)
        });
        data = null;
        err.textContent = SIDE_CAB_MSG;
        err.hidden = false;
        return;
      }
      key = k;
      state = data;
      if (!state.patients) state.patients = [];
      if (!state.done) state.done = {};
      if (!state.deleted) state.deleted = {};
      if (!state.transmissions) state.transmissions = {};
      if (!state.patientTx) state.patientTx = {};
      if (!state.invites) state.invites = [];
      if (!state.planning) state.planning = {};
      if (!state.history) state.history = {};
      if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
      backfillHistory();
      meta = {
        salt: env.salt,
        pinHash: await pinHash(pin, salt),
        blobId: blobId,
        blobUrl: "mqtt:" + blobId,
        shareOk: true
      };
      saveMeta();
      localStorage.setItem(LS_ENC, JSON.stringify(env));
      lastFait = faitTodayIds();
      lastFaitReady = true;
      seedTxWatch();
      rememberPin(pin);
      unlocked = true;
      var ptrJ = data && data.secuPtr;
      if (state.secuPtr) delete state.secuPtr;
      ensureCabRegistry();
      if (ptrJ) {
        enterApp(false);
        adoptPointer(ptrJ, null);
        return;
      }
      persist(true);
      enterApp(false);
    } catch (e) {
      err.textContent = "Impossible de rejoindre. Vérifiez le PIN. Si le cabinet a été sécurisé, demandez un lien d’invitation à un administrateur du cabinet.";
      err.hidden = false;
    }
  }

  function flushPendingVoix() {
    var list = pendingVoix;
    pendingVoix = [];
    list.forEach(function (e) { applyVoiceEnv(e); });
  }


  function purgeCedricVocals() {
    return; /* vydel-app : purge propre à l’ancien cabinet, inutile ici */
    if (!unlocked || !state || !state.transmissions) return;
    try { if (localStorage.getItem("tournee-voix-purge-cedric-174")) return; } catch (eFlag) { return; }
    var now = Date.now();
    var changed = false;
    Object.keys(state.transmissions).forEach(function (day) {
      var rec = state.transmissions[day];
      if (!rec || !rec.items) return;
      rec.items.forEach(function (it) {
        if (!it || it.deletedAt) return;
        if (!samePerson(it.from, "Cédric") && !samePerson(it.from, "Cedric")) return;
        var txt = String(it.text || "").trim();
        if (!(it.voiceId || txt === "Vocal")) return;
        it.deletedAt = now;
        it.updatedAt = now;
        changed = true;
        (rec.voices || []).forEach(function (v) {
          if (!v || v.deletedAt) return;
          if (v.id === it.voiceId || (v.itemId && v.itemId === it.id)) {
            v.deletedAt = now;
            delete voiceBlobs[v.id];
            if (mqttHandle && mqttHandle.publishTo) mqttHandle.publishTo("voix/" + v.id, "{}", true);
          }
        });
      });
      if (changed) {
        rec.updatedAt = now;
        lastTxMap[day] = now;
      }
    });
    try { localStorage.setItem("tournee-voix-purge-cedric-174", "1"); } catch (eSet) {}
    if (changed) persist(true);
  }

  function purgeEmptyVocals() {
    if (!unlocked || !state || !state.transmissions) return;
    try { if (localStorage.getItem("tournee-voix-purge-167")) return; } catch (eFlag) { return; }
    var cutoff = Date.UTC(2026, 8, 8, 19, 0, 0);
    var now = Date.now();
    var changed = false;
    Object.keys(state.transmissions).forEach(function (day) {
      var rec = state.transmissions[day];
      if (!rec || !rec.items) return;
      rec.items.forEach(function (it) {
        if (!it || it.deletedAt) return;
        if (String(it.text || "").trim() !== "Vocal") return;
        if ((it.t || 0) >= cutoff) return;
        it.deletedAt = now;
        it.updatedAt = now;
        changed = true;
        (rec.voices || []).forEach(function (v) {
          if (!v || v.deletedAt) return;
          if (v.id === it.voiceId || (v.itemId && v.itemId === it.id)) {
            v.deletedAt = now;
            delete voiceBlobs[v.id];
            if (mqttHandle && mqttHandle.publishTo) mqttHandle.publishTo("voix/" + v.id, "{}", true);
          }
        });
      });
      if (changed) {
        rec.updatedAt = now;
        lastTxMap[day] = now;
      }
    });
    try { localStorage.setItem("tournee-voix-purge-167", "1"); } catch (eSet) {}
    if (changed) persist(true);
  }

  function stripPatientPhotos() {
    if (!unlocked || !state || !state.patients) return;
    try { if (localStorage.getItem("tournee-photos-off-176")) return; } catch (eFlag) { return; }
    var changed = false;
    state.patients.forEach(function (p) {
      if (!p) return;
      if (p.photos && p.photos.length) {
        p.photos = [];
        changed = true;
      }
    });
    try { localStorage.setItem("tournee-photos-off-176", "1"); } catch (eSet) {}
    if (changed) persist(true);
  }

  function enterApp(fresh) {
    viewDayISO = "";
    noteCabOpened();
    setTimeout(function () { tryTrialActivation().then(function () { trialSync(); }); }, 2500);
    renderEssai();
    setTimeout(function () { if (aboWaiting()) aboStartPolling(); else essaiSync(true); }, 1200);
    outboxSig = outboxSigOf(state);
    setTimeout(refreshSyncUi, 0);
    showScreen("screen-app");
    flushPendingVoix();
    purgeGhostInvites();
    expireStaleInvites(); /* NOTE-LAETITIA */
    stripPatientPhotos(); /* anciennes photos synchronisées (1.76) uniquement : les photos 1.91 sont dans IndexedDB */
    purgePhotos().then(phAdoptLocal).catch(function () {});
    phStartSweep();
    healReplyKinds();
    setTab("tournee");
    if (restoreMorningFaits()) persist(true);
    fillDayStrip();
    render();
    armOpenScroll(2500);
    purgeEmptyVocals();
    purgeCedricVocals();
    renderTransmissions();
    showInstallBanner();
    showShareBanner();
    startPolling();
    loadPatientsGuard().catch(function () {});
    if (meta && meta.blobId) startMqtt(meta.blobId);
    syncWatchToIdb();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(function (reg) {
        try { reg.active && reg.active.postMessage({ type: "START_WATCH" }); } catch (e) {}
      });
    }
    if (!localDisplayName()) setTimeout(maybeAskPrenom, 400);
    else {
      try { registerJoinRole(); } catch (eJR2) {}
      ensureSeatForMe();
      setTimeout(maybeAskTuto, fresh ? 700 : 500);
    }
    restorePatientDraft();
    queueMissingGeocodes();
    ensureMsgSeen();
    ensureTxSeen();
    updateMsgBadge();
    startPresencePulse();
    applyAccessGate();
    if (secu && secuAck()) persist(false);
    if (pendingRecEnv) { var pre = pendingRecEnv; setTimeout(function () { handleRecEnv(pre); }, 50); }
    if (!secu && pendingInvite) {
      var invP = pendingInvite;
      pendingInvite = null;
      setTimeout(function () { useInviteOnLegacy(invP); }, 800);
    }
    /* Cabinet pas encore sécurisé : un administrateur le sécurise tout seul à l'ouverture
       (pointeur sur l'ancien sujet pendant la transition bornée, puis relais Vydel seul). */
    if (!secu && !pendingInvite && isAdmin() && !isKicked()) {
      setTimeout(function () {
        if (!secu && unlocked && isAdmin() && !isKicked() && mqttLive) secureCabinetNow();
      }, 6000);
    }
  }

  function lockNow() {
    snapshotPatientDraft();
    closeCarMode();
    recShownCode = "";
    recCkPending = null;
    phRevokeGrid($("ph-grid"));
    phRevokeGrid($("ordo-ph-grid"));
    phStopSweep();
    if ($("modal-ph-view")) { $("modal-ph-view").hidden = true; $("ph-view-img").removeAttribute("src"); }
    clearTimeout(recPubTimer);
    if ($("modal-rec")) $("modal-rec").hidden = true;
    if ($("rec-code")) $("rec-code").textContent = "";
    stopVoixRec(true);
    voiceBlobs = {};
    if ($("btn-change-pin")) $("btn-change-pin").hidden = true;
    sessionPin = "";
    lastPubCt = "";
    clearTimeout(mqttFlushTimer);
    mqttFlushTimer = null;
    shareDirty = false;
    mqttLive = false;
    stopMqtt();
    if ($("modal-patient")) $("modal-patient").hidden = true;
    if ($("modal-nav")) $("modal-nav").hidden = true;
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-confirm")) $("modal-confirm").hidden = true;
    if ($("modal-planning")) $("modal-planning").hidden = true;
    if ($("modal-prenom")) $("modal-prenom").hidden = true;
    if ($("modal-feedback")) $("modal-feedback").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
    if ($("modal-staff")) $("modal-staff").hidden = true;
    if ($("modal-kicked")) $("modal-kicked").hidden = true;
    prenomThenSend = false;
    prenomRequired = false;
    stopPresencePulse();
    unlocked = false;
    key = null;
    secu = null;
    localLegacyKey = null;
    legacySeq++;
    clearTimeout(bridgeTimer);
    bridgeTimer = null;
    state = emptyState();
    lastTxMap = {};
    lastTxReady = false;
    txOpen = {};
    clearTimeout(txSaveTimer);
    txSaveTimer = null;
    txPendingDay = null;
    txPendingEl = null;
    stopPolling();
    clearWatchKey();
    if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "STOP_WATCH" });
    }
    $("list").innerHTML = "";
    if ($("tx-history")) $("tx-history").innerHTML = "";
    if ($("msg-input")) $("msg-input").value = "";
    if ($("msg-list")) $("msg-list").innerHTML = "";
    pinBuf = "";
    currentTab = "tournee";
    openBoundPin();
  }

  /* Verrouiller à la main = retour à l’accueil : plusieurs cabinets → la liste. */
  function lockToHome() {
    lockNow();
    if (multiCab()) changeCabinet();
  }
  if ($("btn-lock")) $("btn-lock").addEventListener("click", lockToHome);
  if ($("btn-lock-2")) $("btn-lock-2").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    lockToHome();
  });
  if ($("pin-switch")) $("pin-switch").addEventListener("click", changeCabinet);
  /* 1.99.35 : « Changer de cabinet » dans le menu (liste « Vos cabinets », avec Créer / Rejoindre). */
  if ($("btn-switch-cab")) $("btn-switch-cab").addEventListener("click", function () {
    if ($("modal-menu")) $("modal-menu").hidden = true;
    changeCabinet();
  });
  if ($("btn-menu")) $("btn-menu").addEventListener("click", function () {
    if ($("btn-switch-cab")) $("btn-switch-cab").hidden = !unlocked;
  });
  if ($("btn-cabs-create")) $("btn-cabs-create").addEventListener("click", function () {
    /* 1.99.35 : créer un autre cabinet sur ce téléphone (nouvel essai de 14 jours ; 2 essais au plus par téléphone, le serveur tranche). */
    if (!cguAccepted()) { cguNext = "essai"; openCgu(false); return; }
    essaiGo();
  });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      snapshotPatientDraft();
      if (patientFormOpen()) return;
      hideTimer = setTimeout(function () {
        if (unlocked && !patientFormOpen()) lockNow();
      }, LOCK_HIDDEN_MS);
    } else {
      clearTimeout(hideTimer);
      if (unlocked) {
        pullRemote(true);
        touchPresence(true);
        phKickedPid = "";
        phCloudKick();
      }
      checkAppUpdate();
    }
  });

  function patientById(id) {
    for (var i = 0; i < state.patients.length; i++) {
      if (state.patients[i].id === id) return state.patients[i];
    }
    return null;
  }

  /* 1.99.128-app : rotation des passages tous les X jours (demande Marion).
     patient.rotation = { n: intervalle en jours, start: "AAAA-MM-JJ" premier passage }.
     Sans rotation, les jours fixes (patient.jours) fonctionnent exactement comme avant. */
  function rotationOf(p) {
    var r = p && p.rotation;
    if (!r) return null;
    var n = Math.floor(Number(r.n));
    var start = String(r.start || "");
    if (!(n >= 2 && n <= 31)) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
    return { n: n, start: start };
  }
  function isoDayNumber(iso) {
    var a = String(iso || "").split("-");
    return Math.round(Date.UTC(Number(a[0]), Number(a[1]) - 1, Number(a[2])) / 86400000);
  }
  function visitsOnRotation(p, iso) {
    var r = rotationOf(p);
    if (!r) return false;
    var diff = isoDayNumber(iso) - isoDayNumber(r.start);
    return diff >= 0 && diff % r.n === 0;
  }
  function rotationNextDates(r, count) {
    var out = [];
    if (!r) return out;
    var startN = isoDayNumber(r.start), todayN = isoDayNumber(todayISO());
    var first = startN;
    if (first < todayN) first = startN + Math.ceil((todayN - startN) / r.n) * r.n;
    for (var i = 0; i < (count || 6); i++) {
      var d = new Date((first + i * r.n) * 86400000);
      out.push(isoFromParts(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    }
    return out;
  }
  function rotationLabel(p) {
    var r = rotationOf(p);
    return r ? ("Tous les " + r.n + " jours") : "";
  }

  function visitsOnDow(p, dow) {
    if (!p) return false;
    if (!p.jours || !p.jours.length) return true;
    var d = Number(dow);
    for (var i = 0; i < p.jours.length; i++) {
      if (Number(p.jours[i]) === d) return true;
    }
    return false;
  }

  function visitsToday(p) {
    return visitsOnISO(p, todayISO());
  }

  function visitsOnISO(p, iso) {
    if (rotationOf(p)) return visitsOnRotation(p, iso);
    return visitsOnDow(p, parseISODate(iso).getDay());
  }

  function splitToursOn() {
    return !!(state && state.cabinetMode === "split");
  }

  function patientOnSlot(p) {
    if (!splitToursOn()) return true;
    var s = p && p.tourSlot;
    if (!s || s === "both") return true;
    return s === tourSlot;
  }

  function ordoDateList(p) {
    var out = [];
    function add(d) {
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && out.indexOf(d) === -1) out.push(d);
    }
    add(p && p.ordoExp);
    add(p && p.ordoExp2);
    return out;
  }
  function ordoDaysLeft(d) {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    var exp = parseISODate(d);
    var today = parseISODate(todayISO());
    return Math.round((exp.getTime() - today.getTime()) / 86400000);
  }
  function ordoInAlertWindow(d) {
    var days = ordoDaysLeft(d);
    return days != null && days >= 0 && days <= 7;
  }
  function ordoMetaOne(d, label) {
    var days = ordoDaysLeft(d);
    if (days == null) return null;
    var pretty = d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4);
    var cls = "";
    var text;
    if (label) {
      text = label + " jusqu’au " + pretty;
      if (days < 0) { cls = "late"; text = label + " expirée le " + pretty; }
      else if (days === 0) { cls = "late veille"; text = label + " expire aujourd’hui"; }
      else if (days === 1) { cls = "late veille"; text = label + " : fin demain · " + pretty; }
      else if (days <= 7) { cls = "late veille"; text = label + " : fin dans " + days + " j · " + pretty; }
      else if (days <= 14) { cls = "warn"; text = label + " dans " + days + " j · " + pretty; }
    } else {
      text = "Ordo jusqu’au " + pretty;
      if (days < 0) { cls = "late"; text = "Ordo expirée le " + pretty; }
      else if (days === 0) { cls = "late veille"; text = "Ordo expire aujourd’hui"; }
      else if (days === 1) { cls = "late veille"; text = "Fin d’ordo demain · " + pretty; }
      else if (days <= 7) { cls = "late veille"; text = "Fin d’ordo dans " + days + " j · " + pretty; }
      else if (days <= 14) { cls = "warn"; text = "Ordo dans " + days + " j · " + pretty; }
    }
    return { text: text, cls: cls, days: days, date: d };
  }
  /* Ordonnances BSI / médicaments : catégorie synchronisée sur la fiche (ordoCat / ordoCat2)
     et sur chaque photo (cat). Absente = ancienne ordonnance « non classée », toujours visible. */
  function ordoCatOf(v) { return v === "bsi" || v === "med" ? v : ""; }
  function ordoCatLabel(cat) { return cat === "bsi" ? "BSI" : cat === "med" ? "Médicaments" : "Non classée"; }
  function ordoEntries(p) {
    var out = [];
    if (p && p.ordoExp && /^\d{4}-\d{2}-\d{2}$/.test(p.ordoExp)) out.push({ date: p.ordoExp, cat: ordoCatOf(p.ordoCat), slot: 1 });
    if (p && p.ordoExp2 && /^\d{4}-\d{2}-\d{2}$/.test(p.ordoExp2)) out.push({ date: p.ordoExp2, cat: ordoCatOf(p.ordoCat2), slot: 2 });
    return out;
  }
  function ordoMetas(p) {
    var entries = ordoEntries(p);
    return entries.map(function (e) {
      var m = ordoMetaOne(e.date, e.cat ? ordoCatLabel(e.cat) : (entries.length > 1 ? "Ordo " + e.slot : ""));
      if (m) m.cat = e.cat;
      return m;
    }).filter(Boolean);
  }
  function ordoMeta(p) {
    var list = ordoMetas(p);
    if (!list.length) return null;
    list = list.slice().sort(function (a, b) { return a.days - b.days; });
    return list[0];
  }

  function syncTourUi() {
    var on = splitToursOn();
    if ($("btn-slot-am")) $("btn-slot-am").hidden = !on;
    if ($("btn-slot-pm")) $("btn-slot-pm").hidden = !on;
    if ($("f-tour-wrap")) $("f-tour-wrap").hidden = !on;
    if ($("btn-slot-am")) $("btn-slot-am").classList.toggle("on", on && tourSlot === "am");
    if ($("btn-slot-pm")) $("btn-slot-pm").classList.toggle("on", on && tourSlot === "pm");
  }

  function isFaitOnDay(id, iso) {
    if (!id || !iso) return false;
    if (iso === todayISO()) {
      var rec = state.done[id];
      return !!(rec && rec.d === iso);
    }
    var hist = state.history && state.history[iso] && state.history[iso].fait;
    var h = hist && hist[id];
    return !!(h && h.done);
  }

  function faitByOnDay(id, iso) {
    var hist = state.history && state.history[iso] && state.history[iso].fait;
    var h = hist && hist[id];
    if (!h || !h.done) return "";
    return String(h.by || "").trim();
  }

  function isPatientActif(p) {
    return p && p.actif !== false;
  }

  function isPatientGone(p) {
    if (!p || !p.id) return true;
    return !!(state.deleted[p.id] && state.deleted[p.id] >= (p.updatedAt || 0));
  }

  function monthLabel(y, m) {
    return MONTHS_FR[m] + " " + y;
  }

  function isoFromParts(y, m, d) {
    var mm = String(m + 1);
    var dd = String(d);
    if (mm.length < 2) mm = "0" + mm;
    if (dd.length < 2) dd = "0" + dd;
    return y + "-" + mm + "-" + dd;
  }

  function planName(iso) {
    var rec = state.planning && state.planning[iso];
    var n = rec && rec.name ? String(rec.name).trim() : "";
    return n;
  }

  function joursLabel(p) {
    if (!p) return "";
    if (rotationOf(p)) return "↻ " + rotationLabel(p).toLowerCase();
    // jours vide ou 7 jours = toute la semaine — on affiche quand même les lettres
    var days = (p.jours && p.jours.length && p.jours.length < 7)
      ? p.jours
      : [0, 1, 2, 3, 4, 5, 6];
    return JOUR_ORDER.filter(function (d) { return days.indexOf(d) >= 0; })
      .map(function (d) { return JOUR_LETTERS[d]; }).join(" · ");
  }

  /* Piste 2 : « + Deuxième ordonnance » déplie le 2e champ (ouvert d’office s’il est rempli). */
  function syncOrdo2Box(open) {
    var box = $("ordo2-box"), btn = $("btn-ordo2-open"), f2 = $("f-ordo2");
    if (!box || !btn) return;
    if (open) box.dataset.open = "1";
    if (typeof ficheTab !== "undefined" && (ficheTab === "ordobsi" || ficheTab === "ordoautre")) { paintOrdoPane(); return; }
    var on = !!open || !!(f2 && f2.value);
    box.hidden = !on;
    btn.hidden = on;
  }
  var ordoCatForm = { one: "", two: "", photo: "" };
  function paintOrdoCats() {
    [["f-ordo-cat", ordoCatForm.one], ["f-ordo2-cat", ordoCatForm.two], ["ordo-ph-cat", ordoCatForm.photo]].forEach(function (pair) {
      var box = $(pair[0]); if (!box) return;
      Array.prototype.forEach.call(box.querySelectorAll("[data-ordo-cat]"), function (b) {
        var on = b.getAttribute("data-ordo-cat") === pair[1];
        b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    });
  }
  /* 1.99.130 : deux onglets fiche « Ordo BSI » / « Ordo autre » (demande Fabien, maquette validée).
     Même panneau, filtré : BSI = catégorie bsi ; autre = médicaments + non classées.
     Ajout depuis un onglet = classement automatique, plus de choix de catégorie. */
  function ordoTabBsi() { return ficheTab !== "ordoautre"; }
  function ordoSlotVisible(dateVal, cat) {
    if (!dateVal) return true; /* emplacement libre : sert à ajouter dans l’onglet ouvert */
    return ordoTabBsi() ? cat === "bsi" : cat !== "bsi";
  }
  function paintOrdoPane() {
    var bsi = ordoTabBsi();
    if ($("ordo-pane-title")) $("ordo-pane-title").textContent = bsi ? "Ordonnances BSI" : "Autres ordonnances";
    if ($("ordo-pane-hint")) $("ordo-pane-hint").textContent = bsi
      ? "Uniquement les ordonnances BSI (prise en charge des soins). Ajoutée ici, une ordonnance est classée BSI automatiquement."
      : "Médicaments et anciennes ordonnances non classées. Ajoutée ici, une ordonnance reste dans « Ordo autre ».";
    var d1 = $("f-ordo") ? $("f-ordo").value : "", d2 = $("f-ordo2") ? $("f-ordo2").value : "";
    var v1 = ordoSlotVisible(d1, ordoCatForm.one), v2 = ordoSlotVisible(d2, ordoCatForm.two);
    if ($("ordo-slot1")) $("ordo-slot1").hidden = !v1;
    if ($("lab-ordo")) $("lab-ordo").textContent = d1
      ? (bsi ? "Ordonnance BSI — date de fin" : (ordoCatForm.one === "med" ? "Ordonnance de médicaments — date de fin" : "Autre ordonnance — date de fin"))
      : (bsi ? "Ajouter une ordonnance BSI — date de fin" : "Ajouter une autre ordonnance — date de fin");
    if ($("lab-ordo2")) $("lab-ordo2").textContent = d2
      ? (bsi ? "Ordonnance BSI — date de fin" : (ordoCatForm.two === "med" ? "Ordonnance de médicaments — date de fin" : "Autre ordonnance — date de fin"))
      : (bsi ? "Ajouter une ordonnance BSI — date de fin (facultatif)" : "Ajouter une autre ordonnance — date de fin (facultatif)");
    var box = $("ordo2-box"), btn = $("btn-ordo2-open");
    if (box && btn) {
      var open2 = v2 && (!!d2 || !!d1);
      box.hidden = !open2 || (!d2 && !box.dataset.open);
      btn.hidden = !v2 || !!d2 || !d1 || box.dataset.open === "1";
      btn.textContent = bsi ? "+ Deuxième ordonnance BSI" : "+ Deuxième autre ordonnance";
    }
    var note = $("ordo-empty-note");
    if (note) {
      var none = !v1 && !v2;
      note.hidden = !none;
      if (none) note.textContent = bsi
        ? "Aucune ordonnance BSI : les deux emplacements sont utilisés par d’autres ordonnances (voir « Ordo autre »)."
        : "Aucune autre ordonnance : les deux emplacements sont utilisés par des BSI (voir « Ordo BSI »).";
    }
    ordoCatForm.photo = bsi ? "bsi" : "";
    if ($("btn-ordo-ph-add")) $("btn-ordo-ph-add").textContent = bsi ? "📷 Photographier une ordonnance BSI" : "📷 Photographier une autre ordonnance";
    if (typeof syncFicheDots === "function") syncFicheDots();
  }
  function ordoAssignCatOnEdit(slot) {
    var d = slot === "one" ? ($("f-ordo") && $("f-ordo").value) : ($("f-ordo2") && $("f-ordo2").value);
    if (!d) return;
    if (ordoTabBsi()) ordoCatForm[slot] = "bsi";
    else if (ordoCatForm[slot] === "bsi") ordoCatForm[slot] = "";
    paintOrdoPane();
  }
  [["f-ordo-cat", "one"], ["f-ordo2-cat", "two"], ["ordo-ph-cat", "photo"]].forEach(function (pair) {
    var box = $(pair[0]); if (!box) return;
    box.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-ordo-cat]") : null;
      if (!b) return;
      ordoCatForm[pair[1]] = ordoCatOf(b.getAttribute("data-ordo-cat"));
      paintOrdoCats(); snapshotPatientDraft();
    });
  });
  if ($("btn-ordo2-open")) $("btn-ordo2-open").addEventListener("click", function () { if ($("ordo2-box")) $("ordo2-box").dataset.open = "1"; paintOrdoPane(); syncOrdo2Box(true); if ($("f-ordo2")) try { $("f-ordo2").focus(); } catch (eF) {} });
  /* Piste 2 : raccourcis +1 / +3 / +6 mois pour la date de fin (à partir d’aujourd’hui) ; le sélecteur de date reste. */
  Array.prototype.forEach.call(document.querySelectorAll("#ordo-quick [data-mois]"), function (b) {
    b.addEventListener("click", function () {
      var n = Number(b.getAttribute("data-mois")) || 0, d = new Date(), day = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + n);
      var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
      var f = $("f-ordo");
      if (!f) return;
      f.value = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
      try { f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); } catch (eE) {}
    });
  });


  /* 1.99.128-app : réglage rotation dans la fiche patient. */
  var rotForm = { mode: "fixed", n: 3, start: "" };
  function paintRotationForm() {
    var rot = rotForm.mode === "rot";
    if ($("rot-mode-fixed")) { $("rot-mode-fixed").classList.toggle("on", !rot); $("rot-mode-fixed").setAttribute("aria-pressed", rot ? "false" : "true"); }
    if ($("rot-mode-rot")) { $("rot-mode-rot").classList.toggle("on", rot); $("rot-mode-rot").setAttribute("aria-pressed", rot ? "true" : "false"); }
    if ($("f-jours-fixed")) $("f-jours-fixed").hidden = rot;
    if ($("f-rot-box")) $("f-rot-box").hidden = !rot;
    Array.prototype.forEach.call(document.querySelectorAll(".rot-day"), function (b) {
      var on = Number(b.getAttribute("data-rot-n")) === rotForm.n;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if ($("f-rot-n") && document.activeElement !== $("f-rot-n")) $("f-rot-n").value = (rotForm.n === 2 || rotForm.n === 3 || rotForm.n === 4) ? "" : String(rotForm.n);
    if ($("f-rot-start") && $("f-rot-start").value !== rotForm.start) $("f-rot-start").value = rotForm.start;
    var prev = $("f-rot-preview");
    if (prev) {
      var r = rotationOf({ rotation: { n: rotForm.n, start: rotForm.start } });
      if (!r) prev.textContent = "Choisissez l’intervalle et la date du premier passage.";
      else {
        var dates = rotationNextDates(r, 6).map(function (iso) {
          var d = parseISODate(iso);
          return JOUR_SHORT_FR[d.getDay()] + " " + d.getDate() + " " + MONTHS_SHORT_FR[d.getMonth()];
        });
        prev.innerHTML = "<b>Tous les " + r.n + " jours</b><br>" + dates.join(" · ");
      }
    }
    if ($("f-jours-sum")) $("f-jours-sum").textContent = joursSumText();
  }
  function fillRotation(rotation) {
    var r = rotationOf({ rotation: rotation });
    rotForm = r ? { mode: "rot", n: r.n, start: r.start } : { mode: "fixed", n: 3, start: todayISO() };
    paintRotationForm();
  }
  function collectRotation() {
    if (rotForm.mode !== "rot") return null;
    return rotationOf({ rotation: { n: rotForm.n, start: rotForm.start } });
  }
  function rotationFormValid() {
    return rotForm.mode !== "rot" || !!collectRotation();
  }
  (function wireRotationForm() {
    if ($("rot-mode-fixed")) $("rot-mode-fixed").addEventListener("click", function () { rotForm.mode = "fixed"; paintRotationForm(); snapshotPatientDraft(); });
    if ($("rot-mode-rot")) $("rot-mode-rot").addEventListener("click", function () { rotForm.mode = "rot"; if (!rotForm.start) rotForm.start = todayISO(); paintRotationForm(); snapshotPatientDraft(); });
    Array.prototype.forEach.call(document.querySelectorAll(".rot-day"), function (b) {
      b.addEventListener("click", function () { rotForm.n = Number(b.getAttribute("data-rot-n")) || 3; paintRotationForm(); snapshotPatientDraft(); });
    });
    if ($("f-rot-n")) $("f-rot-n").addEventListener("input", function () {
      var n = Math.floor(Number($("f-rot-n").value));
      if (n >= 2 && n <= 31) rotForm.n = n;
      paintRotationForm(); snapshotPatientDraft();
    });
    if ($("f-rot-start")) $("f-rot-start").addEventListener("change", function () {
      rotForm.start = $("f-rot-start").value || todayISO();
      paintRotationForm(); snapshotPatientDraft();
    });
  })();

  function fillJours(jours) {
    var wrap = $("f-jours");
    if (!wrap) return;
    wrap.innerHTML = "";
    var selected = (jours && jours.length) ? jours.slice() : [0, 1, 2, 3, 4, 5, 6];
    JOUR_ORDER.forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "jour-btn" + (selected.indexOf(d) >= 0 ? " on" : "");
      b.textContent = JOUR_LETTERS[d];
      b.setAttribute("aria-label", JOUR_NAMES[d]);
      b.setAttribute("aria-pressed", selected.indexOf(d) >= 0 ? "true" : "false");
      b.setAttribute("data-d", String(d));
      b.addEventListener("click", function () {
        b.classList.toggle("on");
        b.setAttribute("aria-pressed", b.classList.contains("on") ? "true" : "false");
        syncFoldInfos(false);
        snapshotPatientDraft();
      });
      wrap.appendChild(b);
    });
  }

  /* Piste 4 : famille / médecin et jours de passage repliés sur une ligne ; ouverts d’office s’il y a quelque chose dedans. */
  function joursSumText() {
    if (rotForm.mode === "rot") return "tous les " + rotForm.n + " jours";
    var j = collectJours();
    if (!j.length) return "tous les jours";
    return JOUR_ORDER.filter(function (d) { return j.indexOf(d) >= 0; }).map(function (d) { return JOUR_NAMES[d].toLowerCase(); }).join(", ");
  }
  function setFold(btnId, boxId, open) {
    var b = $(btnId), x = $(boxId);
    if (!b || !x) return;
    x.hidden = !open;
    b.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function syncFoldInfos(fromData) {
    if ($("f-jours-sum")) $("f-jours-sum").textContent = joursSumText();
    if (!fromData) return;
    var fam = $("f-famille") ? $("f-famille").querySelectorAll("input") : [];
    var any = false;
    Array.prototype.forEach.call(fam, function (i) { if ((i.value || "").trim()) any = true; });
    if ($("f-medecin") && $("f-medecin").value.trim()) any = true;
    if ($("f-medecin-tel") && $("f-medecin-tel").value.trim()) any = true;
    setFold("btn-f-plus", "f-plus-box", any);
    setFold("btn-f-jours", "f-jours-box", rotForm.mode === "rot" || collectJours().length > 0);
  }
  ["btn-f-plus", "btn-f-jours"].forEach(function (id) {
    var b = $(id);
    if (!b) return;
    b.addEventListener("click", function () {
      var box = $(b.getAttribute("aria-controls"));
      if (box) setFold(id, box.id, box.hidden);
    });
  });

  function collectJours() {
    var wrap = $("f-jours");
    if (!wrap) return [];
    var out = [];
    Array.prototype.forEach.call(wrap.querySelectorAll(".jour-btn.on"), function (b) {
      out.push(Number(b.getAttribute("data-d")));
    });
    if (out.length === 7) return [];
    return out;
  }

  function visiblePatients() {
    var q = ($("search").value || "").trim().toLowerCase();
    var list = state.patients.filter(function (p) {
      if (isPatientGone(p)) return false;
      var actif = isPatientActif(p);
      if (listMode === "inactifs") {
        if (actif) return false;
      } else if (!actif) {
        return false;
      }
      if (!q) {
        if (listMode === "today" && !visitsOnISO(p, selectedDayISO())) return false;
        if (listMode === "today" && !patientOnSlot(p)) return false;
        return true;
      }
      return displayName(p).toLowerCase().indexOf(q) !== -1;
    });
    /* 1.91 : le statut Fait ne change plus l’ordre (les faits sont grisés sur place). */
    list.sort(function (a, b) {
      return displayName(a).localeCompare(displayName(b), "fr");
    });
    return list;
  }

  function inNiceArea(lat, lng) {
    return lat >= 43.58 && lat <= 43.82 && lng >= 7.12 && lng <= 7.42;
  }

  function addrForMaps(adresse) {
    var ad = normAddr(adresse);
    if (!ad) return "";
    if (/nice|trinit[eé]|06\d{3}|alpes-maritimes/i.test(ad)) return ad;
    return ad + ", Nice";
  }

  function mapsHref(adresse) {
    var q = encodeURIComponent(addrForMaps(adresse));
    var ua = navigator.userAgent || "";
    var apple = /iPad|iPhone|iPod/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    return apple ? "https://maps.apple.com/?q=" + q : "geo:0,0?q=" + q;
  }

  function mapsDirHref(adresses) {
    var list = (adresses || []).filter(function (s) { return String(s || "").trim(); }).slice(0, 9);
    if (!list.length) return "";
    var ua = navigator.userAgent || "";
    var apple = /iPad|iPhone|iPod/i.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (apple) {
      return "https://maps.apple.com/?daddr=" + encodeURIComponent(list.join(" to "));
    }
    return "https://www.google.com/maps/dir/" + list.map(function (s) { return encodeURIComponent(s); }).join("/");
  }

  function destForPatient(p, typedAdresse) {
    var typed = normAddr(typedAdresse != null ? typedAdresse : (p && p.adresse) || "");
    var stored = p ? normAddr(p.adresse) : "";
    var coordsOk = p && typeof p.lat === "number" && typeof p.lng === "number" &&
      isFinite(p.lat) && isFinite(p.lng) && typed && typed === stored;
    if (coordsOk) return { kind: "coords", lat: p.lat, lng: p.lng, adresse: typed };
    if (typed) return { kind: "addr", adresse: typed };
    return null;
  }

  function currentPatientDest() {
    var typed = $("f-adresse") ? $("f-adresse").value : "";
    var p = editingId ? patientById(editingId) : null;
    return destForPatient(p, typed);
  }

  function buildNavUrl(app, dest, isApple) {
    if (!dest) return "";
    var adresse = dest.adresse ? addrForMaps(dest.adresse) : "";
    var q = dest.kind === "coords"
      ? (dest.lat + "," + dest.lng)
      : encodeURIComponent(adresse);
    if (app === "waze") {
      return dest.kind === "coords"
        ? ("https://waze.com/ul?ll=" + dest.lat + "," + dest.lng + "&navigate=yes")
        : ("https://waze.com/ul?q=" + encodeURIComponent(adresse) + "&navigate=yes");
    }
    if (app === "gmaps") {
      return "https://www.google.com/maps/dir/?api=1&destination=" + q + "&travelmode=driving";
    }
    if (app === "apple" || (app === "default" && isApple)) {
      return "https://maps.apple.com/?daddr=" + q + "&dirflg=d";
    }
    return "geo:0,0?q=" + q;
  }

  function openExternalNav(url) {
    if (!url) return;
    if (/^(geo:|waze:|maps:)/i.test(url)) {
      location.href = url;
      return;
    }
    try {
      var a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (e) {
      var w = null;
      try { w = window.open(url, "_blank"); } catch (e2) {}
      if (!w) location.href = url;
    }
  }

  function syncYallerBtn() {
    var btn = $("btn-yaller");
    if (!btn) return;
    var dest = currentPatientDest();
    if (dest) {
      btn.disabled = false;
      btn.textContent = "➤";
      btn.setAttribute("aria-label", "Y aller");
      btn.title = "Y aller";
    } else {
      btn.disabled = true;
      btn.textContent = "➤";
      btn.setAttribute("aria-label", "Adresse manquante");
      btn.title = "Adresse manquante";
    }
  }

  function markNavLastChoice() {
    var last = "";
    try { last = localStorage.getItem(LS_NAV_APP) || ""; } catch (e) {}
    document.querySelectorAll("#modal-nav .nav-choice").forEach(function (b) {
      var on = b.getAttribute("data-nav") === last;
      b.classList.toggle("last", on);
      var tag = b.querySelector(".nc-last");
      if (on) {
        if (!tag) {
          tag = document.createElement("span");
          tag.className = "nc-last";
          tag.textContent = "Dernier choix";
          b.appendChild(tag);
        }
      } else if (tag) {
        tag.remove();
      }
    });
  }

  var navDest = null;
  function openNavSheet(forDest) {
    var dest = forDest || currentPatientDest();
    navDest = dest;
    var hint = $("nav-dest");
    if (!dest) {
      if (!forDest) syncYallerBtn();
      return;
    }
    var label = dest.adresse
      ? ("Ouvrir l’itinéraire vers " + dest.adresse)
      : ("Ouvrir l’itinéraire vers " + dest.lat + "," + dest.lng);
    if (hint) hint.textContent = label;
    markNavLastChoice();
    if ($("modal-nav")) $("modal-nav").hidden = false;
  }

  function closeNavSheet() {
    if ($("modal-nav")) $("modal-nav").hidden = true;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  function normAddr(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function geoOptin() {
    try { return localStorage.getItem(LS_GEO_OPTIN) === "1"; } catch (e) { return false; }
  }
  function queueGeocode(id) {
    if (!geoOptin()) return; /* Photon seulement si choix explicite sur ce téléphone */
    if (!id) return;
    if (geoQueue.indexOf(id) >= 0) return;
    geoQueue.push(id);
    runGeoQueue();
  }

  function queueMissingGeocodes() {
    (state.patients || []).forEach(function (p) {
      if (!p || !p.id) return;
      if (isPatientGone(p)) return;
      if (!isPatientActif(p)) return;
      if (!visitsToday(p)) return;
      var ad = normAddr(p.adresse);
      if (!ad) return;
      if (p.lat && p.lng && p.geoQ === ad && inNiceArea(p.lat, p.lng)) return;
      queueGeocode(p.id);
    });
  }

  function runGeoQueue() {
    if (geoBusy) return;
    var id = geoQueue.shift();
    if (!id) return;
    geoBusy = true;
    geocodePatient(id).then(function () {
      geoBusy = false;
      setTimeout(runGeoQueue, 1100);
    }, function () {
      geoBusy = false;
      setTimeout(runGeoQueue, 1100);
    });
  }

  async function geocodePatient(id) {
    if (!geoOptin()) return;
    var p = patientById(id);
    if (!p) return;
    var ad = normAddr(p.adresse);
    if (!ad) {
      p.lat = null;
      p.lng = null;
      p.geoQ = "";
      return;
    }
    if (p.lat && p.lng && p.geoQ === ad && inNiceArea(p.lat, p.lng)) return;
    var q = addrForMaps(ad);
    try {
      var url = "https://photon.komoot.io/api/?limit=1&lang=fr&lat=43.7034&lon=7.2663&q=" + encodeURIComponent(q);
      var res = await fetch(url, { headers: { Accept: "application/json" } });
      if (!res.ok) return;
      var data = await res.json();
      var feat = data && data.features && data.features[0];
      var coords = feat && feat.geometry && feat.geometry.coordinates;
      if (!coords || coords.length < 2) return;
      var lng = coords[0];
      var lat = coords[1];
      if (!inNiceArea(lat, lng)) return;
      p.lng = lng;
      p.lat = lat;
      p.geoQ = ad;
      persist(false);
      if (!$("modal-map").hidden) drawTourneeMap();
    } catch (e) {}
  }

  function drawTourneeMap() {
    var el = $("tournee-map");
    if (!el || typeof L === "undefined") return;
    var pts = [];
    var miss = 0;
    (state.patients || []).forEach(function (p) {
      if (!p || !p.id) return;
      if (isPatientGone(p)) return;
      if (!isPatientActif(p)) return;
      var ad = normAddr(p.adresse);
      if (!ad) return;
      if (typeof p.lat === "number" && typeof p.lng === "number" && inNiceArea(p.lat, p.lng)) {
        pts.push({ p: p, lat: p.lat, lng: p.lng, ad: ad });
      } else if (ad) miss++;
    });
    var hint = $("map-miss");
    if (hint) {
      hint.hidden = miss === 0;
      hint.textContent = miss ? (geoOptin()
        ? (miss + " adresse" + (miss > 1 ? "s" : "") + " pas encore placée" + (miss > 1 ? "s" : "") + ". Vérifiez l’orthographe, ou patientez.")
        : "Placement des adresses désactivé : cochez la case ci-dessus pour envoyer l’adresse seule, sans nom, à Photon (OpenStreetMap).") : "";
    }
    if (tourneeMap) {
      tourneeMap.remove();
      tourneeMap = null;
    }
    tourneeMap = L.map(el, {
      zoomControl: true,
      minZoom: 12,
      maxZoom: 18,
      maxBounds: [[43.58, 7.12], [43.82, 7.42]],
      maxBoundsViscosity: 0.85
    }).setView([43.7034, 7.2663], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 18
    }).addTo(tourneeMap);
    var bounds = [];
    pts.forEach(function (it) {
      var mk = L.circleMarker([it.lat, it.lng], {
        radius: 9,
        color: "#1f5a55",
        weight: 2,
        fillColor: isFaitToday(it.p.id) ? "#8a9c9a" : "#2c7a73",
        fillOpacity: 0.95
      }).addTo(tourneeMap);
      var href = mapsHref(it.ad);
      mk.bindPopup(
        "<strong>" + escapeHtml(displayName(it.p)) + "</strong><br>" +
        escapeHtml(it.ad) + "<br>" +
        '<a href="' + href + '">Itinéraire</a>'
      );
      bounds.push([it.lat, it.lng]);
    });
    if (bounds.length > 1) tourneeMap.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, minZoom: 12 });
    else if (bounds.length === 1) tourneeMap.setView(bounds[0], 16);
    else tourneeMap.setView([43.7034, 7.2663], 13);
    setTimeout(function () { if (tourneeMap) tourneeMap.invalidateSize(); }, 200);
  }

  function openTourneeMap() {
    $("modal-map").hidden = false;
    var go = $("geo-optin");
    if (go) go.checked = geoOptin();
    queueMissingGeocodes();
    setTimeout(drawTourneeMap, 80);
  }

  function closeTourneeMap() {
    $("modal-map").hidden = true;
    if (tourneeMap) {
      tourneeMap.remove();
      tourneeMap = null;
    }
  }

  function telHref(tel) {
    return "tel:" + String(tel).replace(/[^\d+]/g, "");
  }

  /* 5 améliorations (30/12/2026) : « Appeler le médecin » dans l'onglet
     Infos, visible seulement si médecin ET numéro sont renseignés. */
  function syncAppelerMedecin() {
    var btn = $("btn-appeler-medecin"), hint = $("appeler-medecin-hint");
    if (!btn) return;
    var med = $("f-medecin") ? $("f-medecin").value.trim() : "";
    var tel = $("f-medecin-tel") ? $("f-medecin-tel").value.trim() : "";
    var on = !!(med && tel.replace(/[^\d+]/g, ""));
    btn.hidden = !on;
    if (hint) hint.hidden = !on;
    if (on) btn.href = telHref(tel);
  }
  ["f-medecin", "f-medecin-tel"].forEach(function (id) {
    if ($(id)) $(id).addEventListener("input", syncAppelerMedecin);
  });

  /* Améliorations validées (Reste à faire, échéances, rappels, bilan,
     appel, planning semaine) : instantané en mémoire pour
     js/ameliorations.js. Données déjà déchiffrées pour l'affichage,
     lues sur ce téléphone seulement : aucun envoi, aucun appel
     externe, envoi et chiffrement inchangés. */
  window.__vydelSnapshot = function () {
    try {
      if (!unlocked || !state) return { unlocked: false };
      var today = todayISO();
      var actifs = (state.patients || []).filter(function (p) {
        return p && !p.example && !isPatientGone(p) && isPatientActif(p);
      });
      var todayPassages = actifs.filter(function (p) {
        return visitsOnISO(p, today) && patientOnSlot(p);
      }).map(function (p) {
        var m = ordoMeta(p);
        return {
          id: String(p.id), name: displayName(p), done: isFaitOnDay(p.id, today),
          tel: p.tel || "", ordoDays: m ? m.days : null, ordoDate: m ? m.date : ""
        };
      });
      var ordos = [];
      actifs.forEach(function (p) {
        ordoEntries(p).forEach(function (e) {
          var m = ordoMetaOne(e.date, "");
          if (m) ordos.push({ id: String(p.id), name: displayName(p), days: m.days, date: m.date, cat: e.cat, medecin: String(p.medecin || ""), medecinTel: String(p.medecinTel || "") });
        });
      });
      ordos.sort(function (a, b) { return a.days - b.days; });
      var alertes = actifs.filter(function (p) { return alerteOn(p, today); }).map(function (p) {
        return { id: String(p.id), name: displayName(p), text: String((p.alerte && p.alerte.t) || "") };
      });
      var rec = state.transmissions && state.transmissions[today];
      var items = liveTxItems(rec);
      var me = localDisplayName() || "";
      var planningWeek = [];
      for (var i = 0; i < 7; i++) {
        var d = new Date(parseISODate(today).getTime() + i * 86400000);
        var iso = toISODate(d);
        var dayPatients = actifs.filter(function (p) { return visitsOnISO(p, iso); });
        planningWeek.push({
          iso: iso,
          label: JOUR_SHORT_FR[d.getDay()] + " " + d.getDate() + "/" + (d.getMonth() + 1),
          who: planName(iso) || "",
          count: dayPatients.length,
          doneCount: dayPatients.filter(function (p) { return isFaitOnDay(p.id, iso); }).length
        });
      }
      return {
        unlocked: true, today: today, me: me,
        todayPassages: todayPassages, ordos: ordos, alertes: alertes,
        txToday: {
          count: items.length,
          mine: items.some(function (it) { return me && String(it.from || "") === me; })
        },
        planningWeek: planningWeek,
        roster: (state.roster || []).map(function (r) { return r && r.name ? String(r.name) : ""; }).filter(Boolean)
      };
    } catch (e) { return { unlocked: false }; }
  };

  /* Bilan jours précédents (validé Fabien/Marion 17/12) : lecture seule
     d'un jour passé depuis l'historique déjà enregistré. Aucune donnée
     inventée : pas de reste à faire ni d'alertes pour un jour passé. */
  window.__vydelBilanDay = function (iso) {
    try {
      if (!unlocked || !state || !iso) return null;
      var today = todayISO();
      if (iso > today) return null;
      var d = parseISODate(iso);
      var label = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
      var hist = (state.history && state.history[iso] && state.history[iso].fait) || {};
      var faits = [], seen = {};
      Object.keys(hist).forEach(function (pid) {
        var h = hist[pid];
        if (!h || !h.done) return;
        seen[pid] = 1;
        faits.push({ name: String(h.name || "Patient"), by: String(h.by || ""), t: h.t || 0 });
      });
      if (iso === today) {
        (state.patients || []).forEach(function (p) {
          if (!p || p.example || isPatientGone(p) || !isPatientActif(p)) return;
          if (!visitsOnISO(p, today) || !patientOnSlot(p) || !isFaitOnDay(p.id, today)) return;
          if (seen[p.id]) return;
          var rec = state.done && state.done[p.id];
          faits.push({ name: displayName(p), by: faitByOnDay(p.id, today), t: (rec && rec.t) || 0 });
        });
      }
      faits.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
      var recTx = state.transmissions && state.transmissions[iso];
      var transmissions = liveTxItems(recTx).map(function (it) {
        return { from: String(it.from || ""), patientName: String(it.patientName || ""), text: String(it.text || ""), t: it.t || it.at || 0 };
      });
      if (recTx && String(recTx.text || "").trim()) {
        transmissions.unshift({ from: String(recTx.from || ""), patientName: "", text: String(recTx.text).trim(), t: recTx.t || recTx.updatedAt || 0 });
      }
      transmissions.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
      var days = {};
      Object.keys(state.history || {}).forEach(function (k) { if (k <= today) days[k] = 1; });
      Object.keys(state.transmissions || {}).forEach(function (k) { if (k <= today) days[k] = 1; });
      Object.keys(state.planning || {}).forEach(function (k) { if (k <= today) days[k] = 1; });
      var sorted = Object.keys(days).sort();
      return {
        iso: iso, label: label, isToday: iso === today,
        who: planName(iso) || "", faits: faits, transmissions: transmissions,
        earliest: sorted.length ? sorted[0] : today
      };
    } catch (e) { return null; }
  };

  /* Améliorations 17/12 (sans dupliquer un passage) : instantané
     mémoire pour js/ameliorations2.js. Données déjà déchiffrées pour
     l'affichage, lues sur ce téléphone seulement, aucun envoi externe.
     Aucun envoi externe. */
  window.__vydelSnapshot2 = function () {
    try {
      if (!unlocked || !state) return { unlocked: false };
      var today = todayISO();
      var actifs = (state.patients || []).filter(function (p) {
        return p && !p.example && !isPatientGone(p) && isPatientActif(p);
      });
      var todayList = actifs.filter(function (p) { return visitsOnISO(p, today) && patientOnSlot(p); });
      var seen = {};
      var todayEntries = dayEntries(todayList).filter(function (en) {
        if (seen[en.p.id]) return false;
        seen[en.p.id] = 1;
        return true;
      }).map(function (en) {
        var p = en.p, m = ordoMeta(p);
        return {
          id: String(p.id), name: displayName(p), half: en.half,
          cr: en.cr ? crLabel(en.cr) : "", done: isFaitOnDay(p.id, today),
          doneBy: faitByOnDay(p.id, today), tel: p.tel || "", adresse: p.adresse || "",
          alerte: alerteOn(p, today) ? String((p.alerte && p.alerte.t) || "") : "",
          ordoDays: m ? m.days : null
        };
      });
      var patients = actifs.map(function (p) {
        var m = ordoMeta(p);
        return { id: String(p.id), name: displayName(p), adresse: p.adresse || "", tel: p.tel || "", ordoDays: m ? m.days : null };
      });
      var ordos = actifs.map(function (p) {
        var m = ordoMeta(p);
        return m ? { id: String(p.id), name: displayName(p), days: m.days, date: m.date } : null;
      }).filter(Boolean).sort(function (a, b) { return a.days - b.days; });
      var alertes = actifs.filter(function (p) { return alerteOn(p, today); }).map(function (p) {
        return { id: String(p.id), name: displayName(p), text: String((p.alerte && p.alerte.t) || "") };
      });
      function dayLabel(iso) {
        var d = parseISODate(iso);
        return JOUR_SHORT_FR[d.getDay()] + " " + d.getDate() + "/" + (d.getMonth() + 1);
      }
      var txAll = [];
      Object.keys(state.transmissions || {}).sort().reverse().slice(0, 60).forEach(function (day) {
        liveTxItems(state.transmissions[day]).forEach(function (it) {
          txAll.push({ day: day, dayLabel: dayLabel(day), from: String(it.from || ""), patientName: String(it.patientName || ""), patientId: String(it.patientId || ""), text: String(it.text || ""), t: it.t || it.at || 0 });
        });
      });
      txAll.sort(function (a, b) { return (b.day < a.day ? -1 : b.day > a.day ? 1 : (b.t || 0) - (a.t || 0)); });
      var txByPatient = {};
      txAll.forEach(function (t) {
        if (!t.patientId) return;
        if (!txByPatient[t.patientId]) txByPatient[t.patientId] = [];
        if (txByPatient[t.patientId].length < 10) txByPatient[t.patientId].push(t);
      });
      Object.keys(state.patientTx || {}).forEach(function (pid) {
        Object.keys(state.patientTx[pid] || {}).sort().reverse().slice(0, 10).forEach(function (day) {
          var rec = state.patientTx[pid][day];
          if (!rec || !String(rec.text || "").trim()) return;
          if (!txByPatient[pid]) txByPatient[pid] = [];
          txByPatient[pid].push({ day: day, dayLabel: dayLabel(day), from: String(rec.from || ""), patientName: "", patientId: pid, text: String(rec.text || ""), t: rec.updatedAt || 0 });
        });
      });
      var historyByPatient = {};
      Object.keys(state.history || {}).sort().reverse().forEach(function (day) {
        var fait = (state.history[day] && state.history[day].fait) || {};
        Object.keys(fait).forEach(function (pid) {
          var h = fait[pid];
          if (!h) return;
          if (!historyByPatient[pid]) historyByPatient[pid] = [];
          if (historyByPatient[pid].length < 14) {
            historyByPatient[pid].push({ day: day, dayLabel: dayLabel(day), done: !!h.done, by: String(h.by || "") });
          }
        });
      });
      var peopleMap = {};
      (state.roster || []).forEach(function (r) {
        if (!r || !r.name || isHiddenPresence(r.name)) return;
        peopleMap[foldName(r.name)] = { name: String(r.name), role: r.role || "", color: planColor(r.name).strong, lastSeen: (state.presence && state.presence[r.name]) || 0 };
      });
      Object.keys(state.presence || {}).forEach(function (n) {
        if (!n || isHiddenPresence(n)) return;
        var k = foldName(n);
        if (!peopleMap[k]) peopleMap[k] = { name: n, role: "", color: planColor(n).strong, lastSeen: state.presence[n] || 0 };
        else peopleMap[k].lastSeen = Math.max(peopleMap[k].lastSeen || 0, state.presence[n] || 0);
      });
      var sync = { k: "ok", n: 0 };
      try { var ss = syncState(); sync = { k: ss.k, n: ss.n || 0 }; } catch (eS) {}
      return {
        unlocked: true, today: today, me: localDisplayName() || "",
        isAdmin: !!(isAdmin() && !isKicked()),
        note: state.cabinetNote && state.cabinetNote.text
          ? { text: String(state.cabinetNote.text).slice(0, 240), by: String(state.cabinetNote.by || ""), t: state.cabinetNote.t || 0 }
          : { text: "", by: "", t: 0 },
        todayEntries: todayEntries, patients: patients, ordos: ordos, alertes: alertes,
        txAll: txAll.slice(0, 200), txRecent: txAll.slice(0, 20),
        txByPatient: txByPatient, historyByPatient: historyByPatient,
        people: Object.keys(peopleMap).map(function (k) { return peopleMap[k]; }),
        peopleColors: (function () {
          var out = {};
          planPeople().forEach(function (n) { out[foldName(n)] = planColor(n).strong; });
          Object.keys(state.peopleColors || {}).forEach(function (k) {
            var r = state.peopleColors[k];
            if (r && r.name && !out[foldName(r.name)]) out[foldName(r.name)] = planColor(r.name).strong;
          });
          return out;
        })(),
        sync: sync
      };
    } catch (e) { return { unlocked: false }; }
  };
  window.__vydelActions = {
    openPatient: function (id) { try { openPatient(id); } catch (e) {} },
    currentPatientId: function () { try { return String(editingId || ""); } catch (e) { return ""; } },
    carTx: function () {
      try {
        var p = carCurrent();
        if (!p) { toast("Aucun patient en cours."); return; }
        closeCarMode();
        openTxRapide(p.id);
        setTimeout(function () {
          var b = document.getElementById("btn-dicter-tx-rapide-text");
          if (b) b.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 250);
      } catch (e) {}
    },
    setNote: function (text) {
      try {
        if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur."); return; }
        state.cabinetNote = { text: String(text || "").slice(0, 240), by: localDisplayName() || "", t: Date.now() };
        render();
        persist(false);
        toast(state.cabinetNote.text ? "Note du cabinet enregistrée." : "Note du cabinet retirée.");
      } catch (e) {}
    }
  };


  /* Graphique terrain : état vide A coche verte + héros tournée. */
  var justDoneId = "";
  function emptyCheck(title, sub) {
    var box = document.createElement("div");
    box.className = "empty-check";
    var ico = document.createElement("div");
    ico.className = "empty-check-ico";
    ico.setAttribute("aria-hidden", "true");
    ico.textContent = "✓";
    var h = document.createElement("h3");
    h.textContent = title;
    box.appendChild(ico);
    box.appendChild(h);
    if (sub) {
      var p = document.createElement("p");
      p.textContent = sub;
      box.appendChild(p);
    }
    return box;
  }
  function heroWhen(en) {
    if (!en || !en.cr) return CRENEAU_RANGES[(en && en.half) || "am"].label + " · sans heure précise";
    var now = new Date();
    var diff = hmToMin(en.cr.s) - (now.getHours() * 60 + now.getMinutes());
    var slot = crLabel(en.cr) + (en.cr.imp ? " · impératif" : "");
    if (diff > 0) {
      var when = diff < 60 ? "dans " + diff + " min" : "dans " + Math.floor(diff / 60) + " h" + (diff % 60 ? ("0" + (diff % 60)).slice(-2) : "");
      return slot + " · " + when;
    }
    if (diff >= -15) return slot + " · maintenant";
    var late = -diff;
    return slot + " · commencé il y a " + (late < 60 ? late + " min" : Math.floor(late / 60) + " h" + (late % 60 ? ("0" + (late % 60)).slice(-2) : ""));
  }
  function tourHero(all, doneN, dayIso) {
    var entries = dayEntries(all);
    var next = null;
    for (var i = 0; i < entries.length; i++) {
      if (!isFaitOnDay(entries[i].p.id, dayIso)) { next = entries[i]; break; }
    }
    if (!next) return null; /* tout est fait : pas de barre « Prochain » */
    var total = all.length;
    var pct = total ? Math.round(doneN * 100 / total) : 100;
    var circ = 2 * Math.PI * 32;
    var box = document.createElement("section");
    box.className = "tour-hero";
    box.setAttribute("aria-label", doneN + " passages faits sur " + total);
    var ring = document.createElement("div");
    ring.className = "tour-ring";
    ring.innerHTML = '<svg width="76" height="76" viewBox="0 0 76 76" aria-hidden="true"><circle class="ring-bg" cx="38" cy="38" r="32"></circle><circle class="ring-fg" cx="38" cy="38" r="32" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + (circ * (1 - pct / 100)).toFixed(1) + '"></circle></svg><b>' + doneN + "/" + total + "</b>";
    var txt = document.createElement("div");
    txt.className = "tour-hero-txt";
    var kick = document.createElement("p");
    kick.className = "tour-hero-kicker";
    kick.textContent = "➡️ Prochain";
    var name = document.createElement("p");
    name.className = "tour-hero-name";
    name.textContent = displayName(next.p);
    var sub = document.createElement("p");
    sub.className = "tour-hero-sub";
    var soinNext = next.p.soin && String(next.p.soin).trim() ? String(next.p.soin).trim() : "";
    sub.textContent = heroWhen(next) + (soinNext ? " · " + soinNext : "");
    txt.appendChild(kick); txt.appendChild(name); txt.appendChild(sub);
    box.appendChild(ring); box.appendChild(txt);
    return box;
  }

  function render() {
    appliquerMatinSeul();
    /* Patients du jour uniquement sur l'autre créneau : basculer pour ne pas afficher une tournée vide trompeuse. */
    try {
      if (splitToursOn() && listMode === "today" && state && state.patients) {
        var _iso = selectedDayISO();
        var _cur = 0, _oth = 0;
        state.patients.forEach(function (p) {
          if (!p || isPatientGone(p) || !isPatientActif(p) || !visitsOnISO(p, _iso)) return;
          if (patientOnSlot(p)) _cur++; else _oth++;
        });
        if (!_cur && _oth) {
          tourSlot = tourSlot === "pm" ? "am" : "pm";
          try { localStorage.setItem(cabLs("tournee.tourSlot"), tourSlot); } catch (eTs3) {}
        }
      }
    } catch (eSlot) {}
    renderOnbCard();
    if (carOn) renderCar();
    renderCarChip();
    syncRecLocal();
    renderRecBanner();
    renderOrdoBanner();
    renderOrdosBadge();
    if ($("modal-ordos") && !$("modal-ordos").hidden) renderOrdos();
    applyAccessGate();
    refreshOfflineBanner();
    syncTourUi();
    syncScope();
    renderMenuSecuStatus();
    if (isKicked()) {
      fillDayStrip();
      return;
    }
    fillDayStrip();
    var list = visiblePatients();
    var dayIso = selectedDayISO();
    var all = state.patients.filter(function (p) {
      if (isPatientGone(p)) return false;
      if (!isPatientActif(p)) return false;
      if (listMode !== "today") return true;
      return visitsOnISO(p, dayIso) && patientOnSlot(p);
    });
    var doneN = all.filter(function (p) { return isFaitOnDay(p.id, dayIso); }).length;
    if (currentTab === "transmissions") {
      $("app-title").textContent = "Transmissions";
      $("counter").classList.remove("counter-plan", "counter-hist");
      $("counter").textContent = "Historique";
      $("counter").hidden = false;
      updateDayCountBadge("today", 0, 0);
    } else if (currentTab === "planning") {
      $("app-title").textContent = "Planning";
      $("counter").textContent = monthLabel(planYear, planMonth);
      $("counter").hidden = false;
      renderPlanning();
    } else if (currentTab === "messages") {
      $("app-title").textContent = "Messages";
      $("counter").textContent = localDisplayName() || "Cabinet";
      $("counter").hidden = false;
      renderMessages();
      scrollMsgBottom();
      markMessagesSeen();
    } else {
      $("app-title").textContent = "Vydel";
      $("counter").hidden = false;
      var kind = viewDayKind();
      var ctr = $("counter");
      ctr.classList.remove("counter-plan", "counter-hist");
      if (kind === "future") {
        // Compteur déjà dans day-view-hint (« Planning · X prévus ») — pas de doublon sous le titre
        ctr.textContent = "";
        ctr.hidden = true;
      } else if (kind === "past") {
        ctr.hidden = false;
        ctr.textContent = doneN + " / " + all.length + " faits";
        ctr.classList.add("counter-hist");
      } else {
        ctr.hidden = false;
        ctr.textContent = doneN + " / " + all.length + " faits";
      }
      if (listMode === "today") updateDayCountBadge(kind, all.length, doneN);
      else updateDayCountBadge("today", 0, 0);
    }
    refreshTopbarCount();

    renderTxResume();
    renderPresence();

    var root = $("list");
    root.innerHTML = "";
    var searchQ = ($("search").value || "").trim();
    if (!searchQ && listMode === "today" && isViewingToday() && all.length) {
      var heroNext = tourHero(all, doneN, dayIso);
      if (heroNext) root.appendChild(heroNext);
    }
    if (!list.length) {
      var q = searchQ;
      var livingActifs = state.patients.filter(function (p) {
        return !isPatientGone(p) && isPatientActif(p);
      });
      if (!q && listMode === "today" && isViewingToday()) {
        root.appendChild(emptyCheck("Tournée à jour", livingActifs.length
          ? "Rien en attente le " + JOUR_NAMES[parseISODate(selectedDayISO()).getDay()].toLowerCase() + ". Touchez Tous pour voir tout le cabinet."
          : "Rien en attente. Ajoutez le premier passage."));
      } else {
        var empty = document.createElement("p");
        empty.className = "empty";
        if (q) empty.textContent = "Aucun résultat.";
        else if (listMode === "inactifs") empty.textContent = "Aucun patient inactif.";
        else if (listMode === "today" && livingActifs.length) empty.textContent = "Aucun passage le " + JOUR_NAMES[parseISODate(selectedDayISO()).getDay()].toLowerCase() + ". Touchez Tous pour voir tout le cabinet.";
        else empty.textContent = "Aucun patient. Ajoutez le premier passage.";
        root.appendChild(empty);
      }
      if (listMode === "today" && livingActifs.length) {
        var btnAll = document.createElement("button");
        btnAll.type = "button";
        btnAll.className = "btn btn-primary";
        btnAll.style.cssText = "display:block;width:calc(100% - 32px);margin:12px 16px;";
        btnAll.textContent = "Voir tous les patients du cabinet (" + livingActifs.length + ")";
        btnAll.setAttribute("aria-label", "Voir tous les patients actifs (" + livingActifs.length + ")");
        btnAll.addEventListener("click", function () {
          if ($("search")) $("search").value = "";
          listMode = "all";
          syncScope();
          render();
        });
        root.appendChild(btnAll);
      }
      return;
    }
    var qq = ($("search").value || "").trim();
    var entries = qq ? searchEntries(list)
      : (listMode === "today" ? dayEntries(list) : list.map(function (p0) { return { p: p0, half: "", cr: null }; }));
    var showHeads = !qq && listMode === "today" && entries.length > 0;
    root.classList.toggle("list-today", !qq && listMode === "today");
    var lastHalf = "";
    entries.forEach(function (en) {
      var p = en.p;
      if (showHeads && en.half !== lastHalf) {
        var hh = document.createElement("h3");
        hh.className = "list-half";
        hh.textContent = CRENEAU_RANGES[en.half].label;
        root.appendChild(hh);
      }
      lastHalf = en.half;
      var fait = isFaitOnDay(p.id, dayIso);
      var card = document.createElement("article");
      var alerteJour = alerteOn(p, dayIso);
      card.className = "card" + (fait ? " done" : "") + (alerteJour ? " has-alerte" : "") + (ordoVeille(p) ? " has-ordo-veille" : "");
      var main = document.createElement("div");
      main.className = "card-main";
      var name = document.createElement("p");
      name.className = "card-name";
      name.textContent = cardDisplayName(p);
      if (alerteJour) {
        var dot = document.createElement("span");
        dot.className = "al-dot";
        dot.setAttribute("aria-label", "Alerte");
        dot.textContent = "!";
        name.insertBefore(dot, name.firstChild);
      }
      if (p.example) {
        var badge = document.createElement("span");
        badge.className = "badge";
        badge.textContent = "Exemple";
        name.appendChild(badge);
      }
      if (p.actif === false) {
        var bIn = document.createElement("span");
        bIn.className = "badge badge-inactif";
        bIn.textContent = "Inactif";
        name.appendChild(bIn);
      }
      if (en.cr || (!qq && listMode === "today")) {
        var pill = document.createElement("span");
        pill.className = "cr-pill" + (en.cr ? "" : " cr-pill-none") + (en.cr && en.cr.imp ? " cr-pill-imp" : "");
        pill.textContent = en.cr ? crLabel(en.cr) + (en.cr.imp ? " 🔒" : "") : CRENEAU_RANGES[en.half || "am"].label;
        if (en.cr && en.cr.imp) pill.title = "Impératif";
        name.appendChild(pill);
      }
      if (!qq && listMode === "today") {
        var st = document.createElement("span");
        var kindSt = fait ? "done" : (viewDayKind() === "future" ? "future" : "todo");
        st.className = "status-pill " + kindSt;
        /* 1.99.128-app : jour futur : plus de pastille « ○ Prévu » à côté du créneau, doublon du bouton « Prévu » à droite (demande Fabien). */
        st.textContent = fait ? "✓ Fait" : (kindSt === "future" ? "○ Prévu" : "○ À faire");
        /* 1.99.128-app : plus de pastille « ○ À faire » non plus (demande Fabien) : seule « ✓ Fait » reste à côté du créneau. */
        if (fait) name.appendChild(st);
      }
      main.appendChild(name);
      if (alerteJour) {
        var alt = document.createElement("p");
        alt.className = "card-alerte";
        var altTxt = document.createElement("span");
        altTxt.className = "card-alerte-txt";
        altTxt.textContent = p.alerte.t;
        alt.appendChild(altTxt);
        var altDel = document.createElement("button");
        altDel.type = "button";
        altDel.className = "card-alerte-del";
        altDel.textContent = "Retirer l’alerte";
        altDel.addEventListener("click", function (e) {
          e.stopPropagation();
          askRetirerAlerte(p.id);
        });
        alt.appendChild(altDel);
        main.appendChild(alt);
      }
      var jl = joursLabel(p);
      if (jl) {
        var jd = document.createElement("p");
        jd.className = "card-jours";
        jd.textContent = jl;
        main.appendChild(jd);
      }
      var foldDone = fait && !qq && listMode === "today" && !doneOpen[dayIso + ":" + p.id];
      if (fait) {
        var fl = document.createElement("p");
        fl.className = "card-fait-line";
        fl.textContent = faitLineText(p.id, dayIso);
        main.appendChild(fl);
      }
      /* 1.99.128-app : ordre demandé sur la carte patient : Nom Prénom, Adresse, Remarques, puis Téléphone sur une ligne avec les deux bulles (Appeler + Transmission rapide). */
      if (p.adresse) {
        var m = document.createElement("a");
        m.className = "card-line addr";
        m.href = mapsHref(p.adresse);
        m.textContent = p.adresse;
        main.appendChild(m);
      }
      if (p.remarques) {
        var r = document.createElement("p");
        r.className = "card-remarques";
        r.textContent = p.remarques;
        main.appendChild(r);
      }
      if (p.soin && String(p.soin).trim()) {
        var so = document.createElement("p");
        so.className = "card-soin";
        so.textContent = String(p.soin).trim();
        main.appendChild(so);
      }
      /* 1.99.128-app : plus de numéro écrit sur la carte ; bulle 📞 (choix du numéro) + transmission rapide, sous le bouton Fait. */
      var telA = null;
      var nums = cardPhoneList(p);
      var telBubbles = document.createElement("div");
      telBubbles.className = "card-bubbles";
      if (nums.length) {
        var callB = document.createElement("button");
        callB.type = "button";
        callB.className = "amel-call";
        callB.innerHTML = "<svg width=\"19\" height=\"19\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M22 16.9v2.2a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2 4.2 2 2 0 0 1 4 2h2.2a2 2 0 0 1 2 1.7c.1.9.3 1.7.6 2.5a2 2 0 0 1-.5 2.1L7.1 9.5a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.6.5 2.5.6a2 2 0 0 1 1.7 2z\"/></svg>";
        callB.setAttribute("aria-label", "Appeler");
        callB.title = "Appeler";
        callB.addEventListener("click", function (e) { e.stopPropagation(); e.preventDefault(); openTelChoice(p, nums); });
        telBubbles.appendChild(callB);
      }
      /* 1.99.128-app : numéros de la famille retirés de la carte de tournée ; ils restent dans la fiche patient (bouton 📞 par numéro). */

      /* t989u : le médecin n’apparaît plus sur la carte de la tournée (place) ; il reste dans la fiche, champ « Médecin traitant ». */
      ordoMetas(p).forEach(function (ordo) {
        var oc = document.createElement("p");
        oc.className = "ordo-chip" + (ordo.cls ? " " + ordo.cls : "");
        oc.textContent = ordo.text;
        main.appendChild(oc);
      });
      if (patientHasVocalToday(p.id, dayIso)) {
        var vc = document.createElement("p");
        vc.className = "ordo-chip";
        vc.textContent = "Vocal";
        main.appendChild(vc);
      }
      main.addEventListener("click", function (e) {
        if (e.target.closest("a, button")) return;
        /* Round 3, piste 2b : carte « Fait » repliée : le premier toucher la déplie. */
        if (card.classList.contains("done-fold")) { doneOpen[dayIso + ":" + p.id] = true; render(); return; }
        openPatient(p.id);
      });
      if (foldDone) card.classList.add("done-fold");
      var cb = document.createElement("button");
      cb.type = "button";
      var readonlyFait = !isViewingToday();
      cb.className = "fait" + (fait ? " on" : "") + (readonlyFait ? " readonly" : "") + (fait && justDoneId === p.id ? " just-done" : "");
      cb.setAttribute("aria-pressed", fait ? "true" : "false");
      if (readonlyFait) cb.setAttribute("aria-disabled", "true");
      var mark = '<span class="mark">' + (fait ? "✓" : "○") + "</span>Fait";
      var byName = fait ? faitByOnDay(p.id, dayIso) : "";
      if (byName) mark += '<span class="fait-by">' + escapeHtml(byName) + "</span>";
      else if (readonlyFait && viewDayKind() === "future") mark = '<span class="mark">○</span>Prévu';
      cb.innerHTML = mark;
      cb.addEventListener("click", function () { toggleFait(p.id); });
      var actions = document.createElement("div");
      actions.className = "card-actions";
      /* Simplification : plus de bouton « Modifier » sur la carte, toucher la carte (nom) ouvre la fiche. */
      var rapide = document.createElement("button");
      rapide.type = "button";
      rapide.className = "card-tx-rapide";
      /* t970u : le bouton « Transmission rapide » de la carte porte le même logo que l’onglet Transmissions (📝, même élément .tab-ico). */
      rapide.innerHTML = "<span class='tab-ico' aria-hidden='true'>📝</span>";
      rapide.setAttribute("aria-label", "Transmission rapide");
      rapide.title = "Transmission rapide";
      rapide.addEventListener("click", function (e) {
        e.stopPropagation();
        openTxRapide(p.id);
      });
      /* 1.99.128-app : patient fait/barré, carte repliée sur une ligne : la bulle
         transmission rapide reste sur la ligne, visible et touchable, pour
         enchaîner toutes les transmissions en fin de tournée sans rouvrir
         chaque fiche (demande Marion). Même transmission rapide du patient,
         raccourcis et dictée inchangés ; toucher le reste de la ligne
         déplie toujours la carte. */
      if (foldDone) {
        rapide.classList.add("card-tx-rapide-done");
        rapide.setAttribute("aria-label", "Transmission rapide — " + displayName(p));
        rapide.title = "Transmission rapide — " + displayName(p);
        card.appendChild(rapide);
      } else telBubbles.appendChild(rapide);
      card.appendChild(main);
      card.appendChild(cb);
      if (!foldDone) card.appendChild(telBubbles);
      if (actions.childNodes.length) card.appendChild(actions);
      root.appendChild(card);
    });
    if (!qq && listMode === "today" && isViewingToday() && all.length && doneN === all.length) {
      root.appendChild(emptyCheck("Tournée à jour", "Rien en attente."));
    }
    $("menu-blob").textContent = (meta && meta.blobId) ? meta.blobId : "Pas encore attribué";
    $("menu-share").textContent = (meta && meta.shareOk)
      ? (secu ? "🔒 Cabinet sécurisé · données chiffrées sur le téléphone" : "Partage actif. Les autres téléphones rejoignent avec le même PIN.")
      : ("Partage indisponible, données sur ce téléphone" + (meta && meta.shareErr ? " (" + meta.shareErr + ")" : ""));
    $("btn-retry-share").hidden = !!(meta && meta.shareOk && meta.blobId);
    updateMsgBadge();
    if (openScrollUntil && Date.now() < openScrollUntil && Date.now() >= userListUntil) {
      scheduleScrollToFirstPending(true);
    }
  }

  $("search").addEventListener("input", function () {
    render();
    if (!(($("search").value || "").trim())) armOpenScroll(800);
  });
  function syncScope() {
    if ($("scope-today-label")) $("scope-today-label").textContent = JOUR_NAMES[parseISODate(selectedDayISO()).getDay()];
    ["today", "all", "inactifs"].forEach(function (m) {
      var b = $("btn-scope-" + m);
      if (!b) return;
      var on = listMode === m;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  Array.prototype.forEach.call(document.querySelectorAll(".scope-btn"), function (btn) {
    btn.addEventListener("click", function () {
      listMode = btn.getAttribute("data-mode") || "today";
      syncScope();
      render();
    });
  });
  if ($("btn-day-prev")) $("btn-day-prev").addEventListener("click", function () { shiftViewDay(-1); });
  if ($("btn-day-next")) $("btn-day-next").addEventListener("click", function () { shiftViewDay(1); });
  if ($("btn-day-prev-top")) $("btn-day-prev-top").addEventListener("click", function () { shiftViewDay(-1); });
  if ($("btn-day-next-top")) $("btn-day-next-top").addEventListener("click", function () { shiftViewDay(1); });

  /* Round 3, piste 2b : cartes « Fait » dépliées à la main (mémoire de la session seulement). */
  var doneOpen = {};
  function faitLineText(id, iso) {
    var hist = state.history && state.history[iso] && state.history[iso].fait;
    var h = hist && hist[id];
    var by = faitByOnDay(id, iso);
    var t = (h && h.done && h.t) || (iso === todayISO() && state.done[id] && state.done[id].t) || 0;
    var out = "✓ Fait";
    if (by) out += " · " + by;
    if (t) {
      var d = new Date(t);
      out += " · " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    }
    return out;
  }

  /* Round 3, piste 1 : écran « Ordonnances » (lecture seule). Mêmes seuils que ordoMetaOne et le bandeau ; aucune donnée nouvelle. */
  var ordosFilter = "all";
  var ORDOS_RANK = { late: 0, renew: 1, soon: 2, nodate: 3, missing: 4, ok: 5 };
  function ordosPatients() {
    return ((state && state.patients) || []).filter(function (p) { return !isPatientGone(p) && isPatientActif(p); });
  }
  function ordosKind(meta, hasPhoto) {
    if (meta) {
      if (meta.days < 0) return "late";
      if (meta.days <= 7) return "renew";
      if (meta.days <= 14) return "soon";
      return "ok";
    }
    return hasPhoto ? "nodate" : "missing";
  }
  function ordosRenewCount() {
    return ordosPatients().filter(function (p) { var m = ordoMeta(p); return !!(m && m.days <= 14); }).length;
  }
  function renderOrdosBadge() {
    var b = $("ordos-badge");
    if (!b) return;
    var n = unlocked ? ordosRenewCount() : 0;
    b.hidden = !n;
    b.textContent = n ? String(n) : "";
    if ($("btn-ordos")) $("btn-ordos").setAttribute("aria-label", n ? "Ordonnances, " + n + " à renouveler" : "Ordonnances");
  }
  /* Dernière photo d’ordonnance encore gardée, par patient : copies locales + entrées du cabinet (aucun téléchargement ici). */
  async function ordosPhotos() {
    var out = {};
    var now = Date.now();
    var mm = (state && state.phMeta) || {};
    function keep(pid, rec) {
      if (!pid || !rec) return;
      if (!out[pid]) out[pid] = [];
      if (rec.id && out[pid].some(function (x) { return x.id === rec.id; })) return;
      out[pid].push(rec);
    }
    var local = [];
    try { local = await idbList("ph:"); } catch (e) { local = []; }
    local.forEach(function (x) {
      var v = x.v;
      if (!v || v.type !== "ordo") return;
      var m = v.id ? mm[v.id] : null;
      if (m && m.del) return;
      var pid = v.pid || (m && m.pid) || String(x.k || "").split(":")[1] || "";
      var p = patientById(pid);
      if (now > phEffExp(v, p, m)) return;
      keep(pid, { at: v.at || 0, k: x.k, v: v, id: v.id, local: true, cat: ordoCatOf(v.cat || (m && m.cat)) });
    });
    if (phSyncOn()) {
      Object.keys(mm).forEach(function (id) {
        var m = mm[id];
        if (!m || m.type !== "ordo" || !phAlive(m, now)) return;
        if (now > phMetaEff(m, patientById(m.pid))) return;
        keep(m.pid, { at: m.at || 0, id: id, local: false, cat: ordoCatOf(m.cat) });
      });
    }
    return out;
  }
  function ordosPretty(d) { return d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4); }
  function ordosShort(t) { var d = new Date(t); return String(d.getDate()).padStart(2, "0") + "/" + String(d.getMonth() + 1).padStart(2, "0"); }
  function ordosWhen(days) {
    if (days === 0) return "aujourd’hui";
    if (days === 1) return "demain";
    if (days === -1) return "hier";
    return days < 0 ? "il y a " + (-days) + " j" : "dans " + days + " j";
  }
  var ORDOS_LAB = { late: "Expirée", renew: "À renouveler", soon: "Bientôt", nodate: "Sans date de fin", missing: "Manquante", ok: "À jour" };
  var ORDOS_CLS = { late: "late", renew: "late veille", soon: "warn", nodate: "grey", missing: "grey", ok: "ok" };
  var ordosSeq = 0;
  async function renderOrdos() {
    var seq = ++ordosSeq;
    var photos = await ordosPhotos();
    if (seq !== ordosSeq) return;
    var rows = [];
    ordosPatients().forEach(function (p) {
      var phs = (photos[p.id] || []).slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      var usedPhoto = {};
      var entries = ordoEntries(p);
      entries.forEach(function (e) {
        var meta = ordoMetaOne(e.date, "");
        var ph = phs.filter(function (x) { return x.cat === e.cat && !usedPhoto[x.id]; })[0] || null;
        if (ph) usedPhoto[ph.id] = true;
        rows.push({ p: p, meta: meta, ph: ph, cat: e.cat, kind: ordosKind(meta, !!ph) });
      });
      /* Photos sans date de même catégorie (dont anciennes non classées) : toujours visibles. */
      phs.forEach(function (ph) {
        if (usedPhoto[ph.id]) return;
        if (rows.some(function (r) { return r.p.id === p.id && r.cat === ph.cat && !r.ph; })) return;
        rows.push({ p: p, meta: null, ph: ph, cat: ph.cat, kind: "nodate" });
      });
      if (!entries.length && !phs.length) rows.push({ p: p, meta: null, ph: null, cat: "", kind: "missing" });
    });
    rows.sort(function (a, b) {
      var r = ORDOS_RANK[a.kind] - ORDOS_RANK[b.kind];
      if (r) return r;
      if (a.meta && b.meta && a.meta.days !== b.meta.days) return a.meta.days - b.meta.days;
      return displayName(a.p).localeCompare(displayName(b.p), "fr");
    });
    var isRenew = function (x) { return x.kind === "late" || x.kind === "renew" || x.kind === "soon"; };
    var counts = { all: rows.length, renew: rows.filter(isRenew).length };
    var labels = { all: "Toutes", renew: "À renouveler" };
    Array.prototype.forEach.call(document.querySelectorAll("#ordos-filters [data-of]"), function (b) {
      var f = b.getAttribute("data-of");
      b.textContent = labels[f] + " · " + counts[f];
      b.classList.toggle("on", f === ordosFilter);
      b.setAttribute("aria-pressed", f === ordosFilter ? "true" : "false");
    });
    var shown = rows.filter(function (x) { return ordosFilter === "renew" ? isRenew(x) : true; });
    var L = $("ordos-list");
    L.innerHTML = "";
    if (!shown.length) {
      var em = document.createElement("p");
      em.className = "ordos-empty";
      em.textContent = rows.length ? "Aucune ordonnance dans cette catégorie." : "Aucun patient actif.";
      L.appendChild(em);
      return;
    }
    shown.forEach(function (x) {
      var row = document.createElement("article");
      row.className = "ordos-row ordos-" + x.kind;
      row.setAttribute("data-pid", x.p.id);
      var main = document.createElement("div");
      main.className = "ordos-main";
      var nm = document.createElement("p");
      nm.className = "ordos-name";
      nm.textContent = displayName(x.p);
      main.appendChild(nm);
      var chip = document.createElement("p");
      chip.className = "ordo-chip " + ORDOS_CLS[x.kind];
      chip.textContent = ORDOS_LAB[x.kind];
      main.appendChild(chip);
      var l1 = "", l2 = "";
      if (x.meta) {
        l1 = "Fin le " + ordosPretty(x.meta.date) + " · " + ordosWhen(x.meta.days);
        l2 = x.ph ? "Photo du " + ordosShort(x.ph.at) : (x.kind === "late" ? "Photo effacée à la fin de l’ordonnance" : "Pas de photo");
      } else if (x.ph) {
        l1 = "Photo du " + ordosShort(x.ph.at) + " · gardée 90 jours";
        l2 = "Ajoutez la date de fin dans la fiche";
      } else {
        l1 = "Ni date de fin, ni photo";
      }
      var p1 = document.createElement("p");
      p1.className = "ordos-l1";
      p1.textContent = l1;
      main.appendChild(p1);
      if (l2) {
        var p2 = document.createElement("p");
        p2.className = "ordos-l2";
        p2.textContent = l2;
        main.appendChild(p2);
      }
      var side = document.createElement("div");
      side.className = "ordos-side";
      if (x.ph) {
        var v = document.createElement("button");
        v.type = "button";
        v.className = "ordos-voir";
        v.textContent = "📷 Voir";
        v.addEventListener("click", function () { ordosVoir(x.p.id, false, x.ph.id); });
        side.appendChild(v);
      } else {
        var np = document.createElement("span");
        np.className = "ordos-nophoto";
        np.textContent = "pas de photo";
        side.appendChild(np);
      }
      var fi = document.createElement("button");
      fi.type = "button";
      fi.className = "ordos-fiche";
      fi.textContent = "Fiche ›";
      fi.addEventListener("click", function () {
        closeOrdos();
        openPatient(x.p.id);
        setFicheTab(x.cat === "bsi" ? "ordobsi" : "ordoautre", false);
      });
      side.appendChild(fi);
      row.appendChild(main);
      row.appendChild(side);
      L.appendChild(row);
    });
  }
  /* « Voir » : déchiffre la photo seulement au toucher ; si elle n’est pas encore sur ce téléphone, on la demande au cabinet. */
  async function ordosVoir(pid, again, photoId) {
    var photos = await ordosPhotos();
    var list = photos[pid] || [];
    var ph = (photoId && list.filter(function (x) { return x.id === photoId; })[0]) || list[0];
    if (ph && ph.local) {
      var url = "";
      try { url = await phOpen(ph.v); } catch (e) { url = ""; }
      if (url) { phView(url); return; }
      toast("Photo illisible sur ce téléphone.");
      return;
    }
    if (ph && !again && phCloudOn()) {
      toast("Téléchargement de la photo…");
      await phCloudKick(pid);
      return ordosVoir(pid, true, photoId);
    }
    toast("Photo pas encore sur ce téléphone. Réessayez dans un instant.");
  }
  function openOrdos() {
    if (!unlocked || !$("modal-ordos")) return;
    ordosFilter = "all";
    $("modal-ordos").hidden = false;
    renderOrdos();
  }
  function closeOrdos() {
    if ($("modal-ordos")) $("modal-ordos").hidden = true;
  }
  if ($("btn-ordos")) $("btn-ordos").addEventListener("click", openOrdos);
  if ($("btn-ordos-close")) $("btn-ordos-close").addEventListener("click", closeOrdos);
  if ($("ordo-banner-text")) $("ordo-banner-text").addEventListener("click", openOrdos);
  Array.prototype.forEach.call(document.querySelectorAll("#ordos-filters [data-of]"), function (b) {
    b.addEventListener("click", function () { ordosFilter = b.getAttribute("data-of") || "all"; renderOrdos(); });
  });

  function rememberFait(id, done) {
    if (!state.history) state.history = {};
    var day = todayISO();
    var p = patientById(id);
    var name = p ? displayName(p) : "Patient";
    if (!state.history[day]) state.history[day] = { updatedAt: 0, fait: {} };
    if (!state.history[day].fait) state.history[day].fait = {};
    var rec = {
      name: name,
      t: Date.now(),
      done: !!done
    };
    var by = localDisplayName();
    if (by) rec.by = String(by).slice(0, 24);
    state.history[day].fait[id] = rec;
    state.history[day].updatedAt = Date.now();
  }

  function restoreMorningFaits() {
    if (!state) return 0;
    if (!state.done) state.done = {};
    if (!state.history) state.history = {};
    var day = todayISO();
    var now = Date.now();
    var n = 0;
    var hist = (state.history[day] && state.history[day].fait) || {};
    Object.keys(hist).forEach(function (id) {
      var h = hist[id];
      if (!h || !h.done) return;
      var rec = state.done[id];
      if (rec && rec.d === day) return;
      state.done[id] = { d: day, t: now };
      n++;
    });
    var byT = {};
    Object.keys(state.done).forEach(function (id) {
      var rec = state.done[id];
      if (!rec || rec.d !== null) return;
      var t = String(rec.t || 0);
      if (!byT[t]) byT[t] = [];
      byT[t].push(id);
    });
    Object.keys(byT).forEach(function (t) {
      var ids = byT[t];
      if (ids.length < 2) return;
      ids.forEach(function (id) {
        if (state.done[id] && state.done[id].d === day) return;
        state.done[id] = { d: day, t: now };
        rememberFait(id, true);
        n++;
      });
    });
    if (n) lastFait = faitTodayIds();
    return n;
  }

  function refreshPlanFaitIfOpen(iso) {
    if (!$("modal-planning") || $("modal-planning").hidden) return;
    if (!planEditingIso || planEditingIso !== iso) return;
    fillPlanFaitList(planEditingIso);
  }

  function toggleFait(id) {
    if (!isViewingToday()) {
      toast(viewDayKind() === "future" ? "Planning : cochez les Fait le jour J." : "Historique en lecture seule.");
      return;
    }
    var day = todayISO();
    var rec = state.done[id];
    if (rec && rec.d === day) {
      state.done[id] = { d: null, t: Date.now() };
      rememberFait(id, false);
    } else {
      state.done[id] = { d: day, t: Date.now() };
      rememberFait(id, true);
      justDoneId = id;
      setTimeout(function () { if (justDoneId === id) justDoneId = ""; }, 600);
      pushPing("fait"); /* push-fond : prévenir les autres téléphones même appli fermée (type seul, aucun nom) */
    }
    lastFait = faitTodayIds();
    render();
    persist(false);
    syncWatchToIdb();
    refreshPlanFaitIfOpen(day);
    armOpenScroll(1200);
  }

  /* Défiler jusqu’au premier patient pas encore fait. L’ordre de la liste ne change pas. */
  var userListUntil = 0;
  var autoScrolling = false;
  var autoScrollTimer = null;
  var openScrollUntil = 0;
  function armOpenScroll(ms) {
    openScrollUntil = Date.now() + (ms || 2500);
    scheduleScrollToFirstPending(true);
  }
  function markUserListScroll() {
    if (autoScrolling) return;
    userListUntil = Date.now() + 1200;
  }
  window.addEventListener("wheel", markUserListScroll, { passive: true });
  window.addEventListener("touchmove", markUserListScroll, { passive: true });
  window.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "PageDown" || e.key === "PageUp" || e.key === "Home" || e.key === "End") markUserListScroll();
  });
  function scheduleScrollToFirstPending(force) {
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { scrollToFirstPending(force); });
    });
  }
  function scrollToFirstPending(force) {
    if (!unlocked) return;
    if (currentTab !== "tournee") return;
    if (carOn) return;
    if (listMode !== "today") return;
    if (!isViewingToday()) return;
    if (($("search") && $("search").value || "").trim()) return;
    if (!force && Date.now() < userListUntil) return;
    var root = $("list");
    if (!root) return;
    var cards = root.querySelectorAll(".card");
    if (!cards.length) return;
    var done = 0, pending = null;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].classList.contains("done")) done++;
      else if (!pending) pending = cards[i];
    }
    if (!done) return;
    var head = document.querySelector(".app-head");
    var margin = Math.round((head ? head.getBoundingClientRect().height : 0) + 8);
    document.documentElement.style.setProperty("--list-scroll-margin", margin + "px");
    var target = pending || cards[0];
    if (pending) {
      var prev = pending.previousElementSibling;
      if (prev && prev.classList.contains("list-half")) target = prev;
    } else {
      var first = root.querySelector(".list-half, .card");
      if (first) target = first;
    }
    var top = target.getBoundingClientRect().top;
    if (Math.abs(top - margin) < 12) return;
    autoScrolling = true;
    target.style.scrollMarginTop = margin + "px";
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    if (autoScrollTimer) clearTimeout(autoScrollTimer);
    autoScrollTimer = setTimeout(function () {
      autoScrolling = false;
      setBarsHidden(false);
    }, 750);
  }

  /* —— Mode voiture (1.91) : déclenchement manuel, écran simplifié, écran maintenu allumé si possible. —— */
  var carOn = false;
  var carSkip = {};
  var carLock = null;
  var carDay = "";

  function carQueue() {
    var iso = todayISO();
    var list = state.patients.filter(function (p) {
      return !isPatientGone(p) && isPatientActif(p) && visitsOnISO(p, iso) && patientOnSlot(p);
    });
    var seen = {};
    return dayEntries(list).filter(function (en) {
      if (seen[en.p.id]) return false;
      seen[en.p.id] = 1;
      return !isFaitOnDay(en.p.id, iso) && !carSkip[en.p.id];
    });
  }
  async function carWakeOn() {
    if (!carOn) return;
    if (!("wakeLock" in navigator) || !navigator.wakeLock || !navigator.wakeLock.request) {
      carWakeHint("L’écran peut se mettre en veille : ce navigateur ne permet pas de le garder allumé.");
      return;
    }
    if (carLock && !carLock.released) return;
    try {
      carLock = await navigator.wakeLock.request("screen");
      carLock.addEventListener("release", function () { carLock = null; carWakeHint(""); });
      carWakeHint("Écran maintenu allumé");
    } catch (e) {
      carLock = null;
      carWakeHint("L’écran peut se mettre en veille (batterie faible ou refus du téléphone).");
    }
  }
  function carWakeOff() {
    var l = carLock;
    carLock = null;
    if (l && !l.released) { try { l.release(); } catch (e) {} }
  }
  function carWakeHint(t) {
    if ($("car-wake")) { $("car-wake").textContent = t; $("car-wake").hidden = !t; }
  }
  document.addEventListener("visibilitychange", function () {
    if (carOn && document.visibilityState === "visible") carWakeOn();
  });
  function carFill(prefix, en) {
    var box = $(prefix);
    if (!box) return;
    box.hidden = !en;
    if (!en) return;
    var p = en.p;
    $(prefix + "-name").textContent = displayName(p);
    $(prefix + "-cr").textContent = en.cr ? crLabel(en.cr) + (en.cr.imp ? " · impératif" : "") : CRENEAU_RANGES[en.half].label;
    var al = $(prefix + "-alerte");
    if (al) { al.hidden = !alerteToday(p); al.textContent = alerteToday(p) ? p.alerte.t : ""; }
    var ad = $(prefix + "-adr");
    if (ad) ad.textContent = normAddr(p.adresse) || "Adresse manquante";
  }
  /* 1.98 : file vide + autre jour affiché → le mode voiture rappelle qu’il suit aujourd’hui (carQueue reste sur todayISO()). */
  var CAR_EMPTY_TODAY = "Tournée terminée pour aujourd’hui";
  var CAR_EMPTY_OTHER_DAY = "Le mode voiture suit la tournée d'aujourd'hui";
  function carEmptyText(emoji) {
    if (!isViewingToday()) return CAR_EMPTY_OTHER_DAY;
    return CAR_EMPTY_TODAY + (emoji ? " 🎉" : "");
  }

  function renderCar() {
    if (!carOn) return;
    if (carDay !== todayISO()) { carDay = todayISO(); carSkip = {}; }
    var q = carQueue();
    var cur = q[0] || null, nxt = q[1] || null;
    carFill("car-cur", cur);
    carFill("car-next", nxt);
    $("car-empty").hidden = !!cur;
    if (!cur) $("car-empty").textContent = carEmptyText(true);
    var go = $("btn-car-go");
    var dest = cur ? destForPatient(cur.p) : null;
    go.hidden = !cur;
    go.disabled = !dest;
    go.textContent = dest ? "➤ Y aller" : "Adresse manquante";
    $("btn-car-call").hidden = !(cur && cur.p.tel);
    $("btn-car-done").hidden = !cur;
    $("btn-car-skip").hidden = !cur;
    $("car-left").textContent = q.length ? q.length + " restant" + (q.length > 1 ? "s" : "") : "";
  }
  function openCarMode() {
    if (!unlocked) return;
    carOn = true;
    carDay = todayISO();
    carSkip = {};
    $("car-mode").hidden = false;
    document.body.classList.add("car-on");
    renderCar();
    carWakeOn();
  }
  function closeCarMode() {
    carOn = false;
    carWakeOff();
    carWakeHint("");
    if ($("car-mode")) $("car-mode").hidden = true;
    document.body.classList.remove("car-on");
    armOpenScroll(1200);
  }
  function carCurrent() {
    var q = carQueue();
    return q[0] ? q[0].p : null;
  }
  if ($("btn-car")) $("btn-car").addEventListener("click", openCarMode);
  if ($("btn-car-exit")) $("btn-car-exit").addEventListener("click", closeCarMode);
  if ($("btn-car-go")) $("btn-car-go").addEventListener("click", function () {
    var p = carCurrent();
    if (p) openNavSheet(destForPatient(p));
  });
  if ($("btn-car-call")) $("btn-car-call").addEventListener("click", function () {
    var p = carCurrent();
    if (p && p.tel) location.href = "tel:" + String(p.tel).replace(/[^\d+]/g, "");
  });
  if ($("btn-car-done")) $("btn-car-done").addEventListener("click", function () {
    var p = carCurrent();
    if (!p) return;
    var day = todayISO();
    state.done[p.id] = { d: day, t: Date.now() };
    rememberFait(p.id, true);
    lastFait = faitTodayIds();
    render();
    persist(false);
    syncWatchToIdb();
    toast(displayName(p) + " : fait");
  });
  if ($("btn-car-skip")) $("btn-car-skip").addEventListener("click", function () {
    var p = carCurrent();
    if (!p) return;
    carSkip[p.id] = 1;
    renderCar();
  });

  /* Aperçu mode voiture repliable. État mémorisé dans tournee.carPanelOpen. */
  var LS_CAR_PANEL = "tournee.carPanelOpen";
  function carPanelWanted() {
    try { return localStorage.getItem(LS_CAR_PANEL) === "1"; } catch (e) { return false; }
  }
  function setCarPanel(open, persist) {
    var chip = $("car-chip"), panel = $("car-chip-panel"), tog = $("btn-car-chip-toggle");
    if (panel) panel.hidden = !open;
    if (chip) chip.classList.toggle("is-open", !!open);
    if (tog) tog.setAttribute("aria-expanded", open ? "true" : "false");
    if (persist !== false) {
      try { localStorage.setItem(LS_CAR_PANEL, open ? "1" : "0"); } catch (e) {}
    }
    if (open) renderCarChip();
  }
  function renderCarChip() {
    var panel = $("car-chip-panel");
    if (!panel || panel.hidden) return;
    var q = carQueue();
    var cur = q[0] || null, nxt = q[1] || null;
    if ($("car-chip-cur")) $("car-chip-cur").hidden = !cur;
    if ($("car-chip-next")) $("car-chip-next").hidden = !nxt;
    if ($("car-chip-empty")) {
      $("car-chip-empty").hidden = !!cur;
      if (!cur) $("car-chip-empty").textContent = carEmptyText(false);
    }
    if (cur) {
      if ($("car-chip-cur-name")) $("car-chip-cur-name").textContent = displayName(cur.p);
      if ($("car-chip-cur-cr")) $("car-chip-cur-cr").textContent = cur.cr ? crLabel(cur.cr) + (cur.cr.imp ? " · impératif" : "") : "";
      var al = $("car-chip-cur-alerte");
      if (al) { al.hidden = !alerteToday(cur.p); al.textContent = alerteToday(cur.p) ? cur.p.alerte.t : ""; }
    }
    if (nxt) {
      if ($("car-chip-next-name")) $("car-chip-next-name").textContent = displayName(nxt.p);
      if ($("car-chip-next-cr")) $("car-chip-next-cr").textContent = nxt.cr ? crLabel(nxt.cr) : "";
    }
    var go = $("btn-car-chip-go");
    if (go) {
      var dest = cur ? destForPatient(cur.p) : null;
      go.hidden = !cur;
      go.disabled = !dest;
    }
  }
  function initCarChip() {
    setCarPanel(carPanelWanted(), false);
    if ($("btn-car-chip-toggle")) $("btn-car-chip-toggle").addEventListener("click", function (e) {
      e.stopPropagation();
      var panel = $("car-chip-panel");
      setCarPanel(panel && panel.hidden);
    });
    if ($("btn-car-chip-go")) $("btn-car-chip-go").addEventListener("click", function () {
      var p = carCurrent();
      if (p) openNavSheet(destForPatient(p));
    });
    var chip = $("car-chip");
    if (!chip) return;
    var y0 = null;
    chip.addEventListener("touchstart", function (e) {
      if (!e.changedTouches || !e.changedTouches[0]) return;
      y0 = e.changedTouches[0].clientY;
    }, { passive: true });
    chip.addEventListener("touchend", function (e) {
      if (y0 == null || !e.changedTouches || !e.changedTouches[0]) return;
      var dy = e.changedTouches[0].clientY - y0;
      y0 = null;
      if (dy > 36) setCarPanel(true);
      else if (dy < -36) setCarPanel(false);
    }, { passive: true });
  }
  initCarChip();


  function collectFamille() {
    var wrap = $("f-famille");
    if (!wrap) return [];
    var rows = wrap.querySelectorAll(".fam-row");
    var out = [];
    for (var i = 0; i < rows.length && out.length < MAX_FAMILLE; i++) {
      var lab = (rows[i].querySelector(".fam-label").value || "").trim();
      var tel = (rows[i].querySelector(".fam-tel").value || "").trim();
      if (!tel) continue;
      out.push({ label: lab, tel: tel });
    }
    return out;
  }

  function addFamilleRow(item) {
    var wrap = $("f-famille");
    if (!wrap) return;
    if (wrap.querySelectorAll(".fam-row").length >= MAX_FAMILLE) return;
    item = item || { label: "", tel: "" };
    var row = document.createElement("div");
    row.className = "fam-row";
    var lab = document.createElement("input");
    lab.className = "fam-label";
    lab.maxLength = 40;
    lab.placeholder = "Fille, fils, voisin…";
    lab.value = item.label || "";
    var tel = document.createElement("input");
    tel.className = "fam-tel";
    tel.type = "tel";
    tel.inputMode = "tel";
    tel.maxLength = 24;
    tel.placeholder = "06 …";
    tel.value = item.tel || "";
    var rm = document.createElement("button");
    rm.type = "button";
    rm.className = "fam-rm";
    rm.setAttribute("aria-label", "Retirer");
    rm.textContent = "×";
    rm.addEventListener("click", function () { row.remove(); });
    var call = document.createElement("a");
    call.className = "fam-call";
    call.setAttribute("aria-label", "Appeler");
    call.title = "Appeler";
    call.textContent = "📞";
    var syncCall = function () { var v = (tel.value || "").trim(); call.hidden = !v; call.href = v ? telHref(v) : "#"; };
    tel.addEventListener("input", syncCall);
    syncCall();
    row.appendChild(lab);
    row.appendChild(tel);
    row.appendChild(call);
    row.appendChild(rm);
    wrap.appendChild(row);
  }

  function fillFamille(list) {
    var wrap = $("f-famille");
    if (!wrap) return;
    wrap.innerHTML = "";
    var rows = (list && list.length) ? list.slice(0, MAX_FAMILLE) : [{ label: "", tel: "" }];
    rows.forEach(function (it) { addFamilleRow(it); });
  }


  function patientFormOpen() {
    var m = $("modal-patient");
    return !!(m && !m.hidden);
  }

  function snapshotPatientDraft() {
    if (fillingFiche || !patientFormOpen()) return;
    patientDraft = {
      editingId: editingId,
      prenom: $("f-prenom").value,
      nom: $("f-nom").value,
      tel: $("f-tel").value,
      telFixe: $("f-tel-fixe") ? $("f-tel-fixe").value : "",
      medecin: $("f-medecin") ? $("f-medecin").value : "",
      medecinTel: $("f-medecin-tel") ? $("f-medecin-tel").value : "",
      adresse: $("f-adresse").value,
      remarques: $("f-remarques").value,
      soin: $("f-soin") ? $("f-soin").value : "",
      tx: $("f-tx") ? $("f-tx").value : "",
      famille: collectFamille(),
      jours: collectJours(),
      rotation: collectRotation(),
      ordo: $("f-ordo") ? $("f-ordo").value : "",
      ordo2: $("f-ordo2") ? $("f-ordo2").value : "",
      ordoCat: ordoCatForm.one, ordoCat2: ordoCatForm.two, ordoPhCat: ordoCatForm.photo,
      creneaux: { am: crForm.am, pm: crForm.pm },
      alerte: $("f-alerte") ? $("f-alerte").value : "",
      alerteJour: $("f-alerte-jour") ? $("f-alerte-jour").value : "",
      tab: ficheTab
    };
    saveDraftSealed();
  }

  var draftSeq = 0;
  /* Brouillon : jamais en clair, chiffré avec la clé du cabinet (perdu si on ne déverrouille pas). */
  function saveDraftSealed() {
    var k = key;
    var d = patientDraft;
    if (!k || !d) return;
    var seq = ++draftSeq;
    encV2(d, k).then(function (env) {
      if (seq !== draftSeq) return;
      /* 1.91 : stockage persistant (survit à la fermeture), toujours chiffré avec la clé du cabinet. */
      try { localStorage.setItem(LS_DRAFT, JSON.stringify(env)); } catch (e) {}
      try { sessionStorage.removeItem(LS_DRAFT); } catch (e1) {}
    }).catch(function () {});
  }

  function restorePatientDraft() {
    var d = patientDraft;
    if (d) { fillPatientDraft(d); return; }
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LS_DRAFT) || sessionStorage.getItem(LS_DRAFT) || "null"); } catch (e2) { raw = null; }
    if (!raw) return;
    if (raw.ct && raw.iv) {
      var k = key;
      if (!k) return;
      decryptEnvelope(raw, k).then(function (dd) {
        if (dd && unlocked && !patientDraft) { patientDraft = dd; fillPatientDraft(dd); }
      }).catch(function () {
        try { sessionStorage.removeItem(LS_DRAFT); localStorage.removeItem(LS_DRAFT); } catch (e3) {}
      });
      return;
    }
    /* Ancien brouillon en clair (1.90) : repris une fois puis réécrit chiffré. */
    patientDraft = raw;
    fillPatientDraft(raw);
    saveDraftSealed();
  }

  function fillPatientDraft(d) {
    if (!d) return;
    patientDraft = d;
    openPatient(d.editingId || null);
    fillingFiche = true;
    $("f-prenom").value = d.prenom || "";
    $("f-nom").value = d.nom || "";
    $("f-tel").value = d.tel || "";
    if ($("f-tel-fixe")) $("f-tel-fixe").value = d.telFixe || "";
    if ($("f-medecin")) $("f-medecin").value = d.medecin || "";
    if ($("f-medecin-tel")) $("f-medecin-tel").value = d.medecinTel || "";
    $("f-adresse").value = d.adresse || "";
    $("f-remarques").value = d.remarques || "";
    if ($("f-soin")) $("f-soin").value = d.soin || "";
    if ($("f-tx")) $("f-tx").value = d.tx || "";
    fillFamille(d.famille && d.famille.length ? d.famille : []);
    fillJours(d.jours || []);
    fillRotation(d.rotation || null);
    syncFoldInfos(true);
    if ($("f-ordo") && d.ordo != null) $("f-ordo").value = d.ordo;
    if ($("f-ordo2") && d.ordo2 != null) $("f-ordo2").value = d.ordo2;
    ordoCatForm = { one: ordoCatOf(d.ordoCat), two: ordoCatOf(d.ordoCat2), photo: ordoCatOf(d.ordoPhCat) };
    paintOrdoCats();
    if ($("ordo2-box")) delete $("ordo2-box").dataset.open;
    syncOrdo2Box();
    paintOrdoPane();
    if (d.creneaux) { crForm = { am: validCr(d.creneaux.am), pm: validCr(d.creneaux.pm) }; paintCreneauForm(); }
    if ($("f-alerte") && d.alerte != null) $("f-alerte").value = d.alerte;
    if ($("f-alerte-jour") && d.alerteJour != null) $("f-alerte-jour").value = d.alerteJour;
    syncAlerteWhen(true);
    if (d.tab) setFicheTab(d.tab, false);
    syncFicheDots();
    fillingFiche = false;
  }

  function clearPatientDraft() {
    patientDraft = null;
    draftSeq++;
    try { sessionStorage.removeItem(LS_DRAFT); } catch (e) {}
    try { localStorage.removeItem(LS_DRAFT); } catch (e2) {}
  }

  $("btn-add").addEventListener("click", function () { openPatient(null); });
  $("btn-add-famille").addEventListener("click", function () { addFamilleRow(null); });

  $("modal-patient").addEventListener("input", function () { snapshotPatientDraft(); });


  /* —— Créneaux de passage (1.91) ——
     Plages par pas de 5 min : faciles à changer ici. */
  var CRENEAU_STEP = 5;
  var CRENEAU_RANGES = {
    am: { from: "06:00", to: "13:00", label: "Matin", def: "08:00" },
    pm: { from: "13:00", to: "21:00", label: "Après-midi", def: "17:00" }
  };
  var CRENEAU_CUSTOM = { from: "06:00", to: "21:00" };
  var crForm = { am: null, pm: null };
  var crHalf = "am";

  function hmToMin(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  }
  function minToHm(n) {
    return ("0" + Math.floor(n / 60)).slice(-2) + ":" + ("0" + (n % 60)).slice(-2);
  }
  function hmLabel(s) {
    var n = hmToMin(s);
    return Math.floor(n / 60) + "h" + ("0" + (n % 60)).slice(-2);
  }
  function validCr(c) {
    if (!c) return null;
    var a = hmToMin(c.s), b = hmToMin(c.e);
    if (a < hmToMin(CRENEAU_CUSTOM.from) || b > hmToMin(CRENEAU_CUSTOM.to) || b <= a || a % CRENEAU_STEP || b % CRENEAU_STEP) return null;
    return { s: minToHm(a), e: minToHm(b), imp: !!c.imp };
  }
  function crLabel(c) {
    return c ? hmLabel(c.s) + "-" + hmLabel(c.e) : "";
  }
  function halfOfStart(s) {
    return hmToMin(s) < hmToMin(CRENEAU_RANGES.pm.from) ? "am" : "pm";
  }
  function patientCr(p, half) {
    return validCr(p && p.creneaux && p.creneaux[half]);
  }
  /* Demi-journées où le patient apparaît (sans créneau : fin de sa demi-journée). */
  function patientHalves(p) {
    var out;
    if (splitToursOn()) {
      var s = (p && p.tourSlot) || "both";
      out = s === "am" ? ["am"] : s === "pm" ? ["pm"] : ["am", "pm"];
      if (tourSlot === "am" || tourSlot === "pm") out = out.filter(function (h) { return h === tourSlot; });
    } else {
      out = [];
      if (patientCr(p, "am")) out.push("am");
      if (patientCr(p, "pm")) out.push("pm");
      if (!out.length) out = ["am"];
    }
    return out;
  }

  /* Planning mensuel : matin et après-midi sans dépendre du créneau
     actuellement affiché dans la tournée (patientHalves le filtre). */
  function patientHalvesForDay(p) {
    if (splitToursOn()) {
      var s = (p && p.tourSlot) || "both";
      return s === "am" ? ["am"] : s === "pm" ? ["pm"] : ["am", "pm"];
    }
    var out = [];
    if (patientCr(p, "am")) out.push("am");
    if (patientCr(p, "pm")) out.push("pm");
    return out.length ? out : ["am"];
  }
  /* 1.99.62 : tournée « matin seul ». Un cabinet à tournées non séparées (cabinet historique) n’a qu’une
     tournée, le matin, même si elle dépasse midi. Un patient y a un seul passage par jour : le matin.
     - Patient avec un passage le matin ET un l’après-midi (doublon) : l’entrée de l’après-midi est retirée,
       le passage du matin garde son heure.
     - Patient seulement l’après-midi : remis le matin, à la même heure (jamais supprimé).
     - La fiche patient n’est jamais supprimée. Résultat identique sur chaque téléphone (updatedAt + 1),
       donc idempotent et sans aller-retour entre téléphones ; une copie plus ancienne ne fait pas revenir le doublon.
     Les cabinets à tournées séparées (matin / après-midi) ne sont pas concernés. */
  function tourneeMatinSeul(st) {
    return !!(st && st.cabinetMode !== "split");
  }
  function nettoyerMatinSeul(st) {
    if (!tourneeMatinSeul(st) || !Array.isArray(st.patients)) return 0;
    var n = 0;
    st.patients.forEach(function (p) {
      if (!p || !p.creneaux || typeof p.creneaux !== "object" || !("pm" in p.creneaux)) return;
      var am = validCr(p.creneaux.am), pm = validCr(p.creneaux.pm);
      var cre = {};
      if (am) cre.am = am;
      else if (pm) cre.am = pm;
      if (cre.am) p.creneaux = cre; else delete p.creneaux;
      p.updatedAt = (Number(p.updatedAt) || 0) + 1;
      n++;
    });
    return n;
  }
  var matinSeulPersistTimer = 0;
  function appliquerMatinSeul() {
    if (!state || !tourneeMatinSeul(state)) return;
    if (!nettoyerMatinSeul(state)) return;
    if (!key || !meta || (typeof isKicked === "function" && isKicked())) return;
    clearTimeout(matinSeulPersistTimer);
    matinSeulPersistTimer = setTimeout(function () { persist(false); }, 0);
  }
  function crSortKey(c) {
    return c ? hmToMin(c.s) * 2000 + hmToMin(c.e) : 1e9;
  }
  /* Liste du jour → entrées triées par demi-journée puis créneau croissant ; sans heure en fin de demi-journée. */
  function dayEntries(list) {
    var out = [];
    list.forEach(function (p) {
      patientHalves(p).forEach(function (h) { out.push({ p: p, half: h, cr: patientCr(p, h) }); });
    });
    out.sort(function (a, b) {
      if (a.half !== b.half) return a.half === "am" ? -1 : 1;
      var ka = crSortKey(a.cr), kb = crSortKey(b.cr);
      if (ka !== kb) return ka - kb;
      return displayName(a.p).localeCompare(displayName(b.p), "fr");
    });
    return out;
  }
  /* Recherche : par créneau si le patient en a un (le plus tôt), sinon alphabétique. */
  function searchEntries(list) {
    var out = list.map(function (p) {
      var cs = [patientCr(p, "am"), patientCr(p, "pm")].filter(Boolean);
      cs.sort(function (a, b) { return crSortKey(a) - crSortKey(b); });
      return { p: p, half: cs[0] ? halfOfStart(cs[0].s) : "", cr: cs[0] || null };
    });
    out.sort(function (a, b) {
      var ka = crSortKey(a.cr), kb = crSortKey(b.cr);
      if (ka !== kb) return ka - kb;
      return displayName(a.p).localeCompare(displayName(b.p), "fr");
    });
    return out;
  }

  /* Fiche patient : section « Créneau de passage ». */
  function fillCreneauForm(p) {
    crForm = { am: patientCr(p, "am"), pm: patientCr(p, "pm") };
    crHalf = (!crForm.am && crForm.pm) || (p && p.tourSlot === "pm") ? "pm" : "am";
    if ($("cr-custom")) $("cr-custom").hidden = true;
    paintCreneauForm();
  }
  function crStepOptions(from, to, endSide) {
    var out = [];
    for (var n = hmToMin(from) + (endSide ? CRENEAU_STEP : 0); n <= hmToMin(to) - (endSide ? 0 : CRENEAU_STEP); n += CRENEAU_STEP) out.push(minToHm(n));
    return out;
  }
  function paintCreneauForm() {
    var box = $("cr-box");
    if (!box) return;
    ["am", "pm"].forEach(function (h) {
      var b = $("cr-tab-" + h);
      if (!b) return;
      b.classList.toggle("on", crHalf === h);
      b.setAttribute("aria-pressed", crHalf === h ? "true" : "false");
      var sub = b.querySelector("small");
      if (sub) sub.textContent = crForm[h] ? crLabel(crForm[h]) + (crForm[h].imp ? " 🔒" : "") : "Sans heure";
    });
    var c = crForm[crHalf];
    var R = CRENEAU_RANGES[crHalf];
    $("cr-value").textContent = c ? crLabel(c) : "Sans heure précise";
    $("cr-range").textContent = hmLabel(R.from) + " à " + hmLabel(R.to) + " · pas de 5 min";
    $("cr-none").classList.toggle("on", !c);
    $("cr-none").textContent = "Sans heure précise · " + R.label;
    var il = $("cr-imp-line");
    if (il) {
      il.innerHTML = "";
      var t = document.createElement("span");
      t.textContent = c ? (c.imp ? "🔒 Impératif : oui" : "Impératif : non") : "Impératif : choisissez d’abord un créneau";
      il.appendChild(t);
      if (c) {
        var go = document.createElement("button");
        go.type = "button";
        go.className = "linkish";
        go.textContent = "Régler";
        go.addEventListener("click", function () { var ib = $("imp-box"); if (ib && ib.scrollIntoView) ib.scrollIntoView({ block: "center" }); });
        il.appendChild(go);
      }
    }
    renderImpList();
    snapshotPatientDraft();
  }

  /* Onglet Impératif : un interrupteur par demi-journée qui a un créneau. */
  function renderImpList() {
    var box = $("imp-list");
    if (!box) return;
    box.innerHTML = "";
    ["am", "pm"].forEach(function (h) {
      var c = crForm[h];
      var row = document.createElement("label");
      row.className = "imp-row" + (c ? "" : " off");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.setAttribute("role", "switch");
      cb.id = "imp-" + h;
      cb.checked = !!(c && c.imp);
      cb.disabled = !c;
      cb.addEventListener("change", function () {
        if (crForm[h]) crForm[h].imp = cb.checked;
        paintCreneauForm();
      });
      var sw = document.createElement("span");
      sw.className = "cr-switch";
      sw.setAttribute("aria-hidden", "true");
      var tx = document.createElement("span");
      tx.className = "imp-tx";
      tx.innerHTML = "<strong></strong><small></small>";
      tx.querySelector("strong").textContent = CRENEAU_RANGES[h].label + (c ? " · " + crLabel(c) : "");
      tx.querySelector("small").textContent = c ? (c.imp ? "Impératif — reste en place" : "Peut bouger si on réordonne") : "Pas de créneau : rien à verrouiller";
      row.appendChild(cb);
      row.appendChild(sw);
      row.appendChild(tx);
      box.appendChild(row);
    });
    var go = document.createElement("button");
    go.type = "button";
    go.className = "btn btn-ghost";
    go.textContent = "Choisir ou changer le créneau";
    go.addEventListener("click", function () { setFicheTab("creneau", true); });
    box.appendChild(go);
  }
  function crShift(dir) {
    var R = CRENEAU_RANGES[crHalf];
    var c = crForm[crHalf];
    var lo = hmToMin(R.from), hi = hmToMin(R.to);
    if (!c) {
      var d = hmToMin(R.def);
      crForm[crHalf] = { s: minToHm(d), e: minToHm(d + CRENEAU_STEP), imp: false };
    } else {
      var dur = hmToMin(c.e) - hmToMin(c.s);
      var s = hmToMin(c.s) + dir * CRENEAU_STEP;
      if (s < lo) s = lo;
      if (s + dur > hi) s = hi - dur;
      if (s < lo) { s = lo; dur = hi - lo; }
      crForm[crHalf] = { s: minToHm(s), e: minToHm(s + dur), imp: c.imp };
    }
    paintCreneauForm();
  }
  function fillSelect(sel, opts, val) {
    sel.innerHTML = "";
    opts.forEach(function (o) {
      var op = document.createElement("option");
      op.value = o;
      op.textContent = hmLabel(o);
      if (o === val) op.selected = true;
      sel.appendChild(op);
    });
  }
  function openCrCustom() {
    var c = crForm[crHalf];
    var R = CRENEAU_RANGES[crHalf];
    var s = c ? c.s : R.def;
    var e = c ? c.e : minToHm(hmToMin(R.def) + 30);
    fillSelect($("cr-from"), crStepOptions(CRENEAU_CUSTOM.from, CRENEAU_CUSTOM.to, false), s);
    fillSelect($("cr-to"), crStepOptions(CRENEAU_CUSTOM.from, CRENEAU_CUSTOM.to, true), e);
    $("cr-custom-error").hidden = true;
    $("cr-custom").hidden = false;
  }
  function applyCrCustom() {
    var s = $("cr-from").value, e = $("cr-to").value;
    var c = validCr({ s: s, e: e, imp: false });
    if (!c) {
      $("cr-custom-error").textContent = "La fin doit être après le début (entre 6h00 et 21h00).";
      $("cr-custom-error").hidden = false;
      return;
    }
    var h = tourneeMatinSeul(state) ? "am" : halfOfStart(s);
    if (h === "am" && tourneeMatinSeul(state)) crForm.pm = null; /* 1.99.62 : une seule heure, le matin */
    var prev = crForm[h];
    c.imp = !!(prev && prev.imp);
    crForm[h] = c;
    crHalf = h;
    $("cr-custom").hidden = true;
    paintCreneauForm();
  }
  function collectCreneaux() {
    var out = {};
    if (crForm.am) out.am = validCr(crForm.am);
    if (crForm.pm) out.pm = validCr(crForm.pm);
    if (tourneeMatinSeul(state) && out.pm) { if (!out.am) out.am = out.pm; delete out.pm; } /* 1.99.62 : matin seul */
    return out.am || out.pm ? out : null;
  }
  ["am", "pm"].forEach(function (h) {
    if ($("cr-tab-" + h)) $("cr-tab-" + h).addEventListener("click", function () { crHalf = h; $("cr-custom").hidden = true; paintCreneauForm(); });
  });
  if ($("cr-prev")) $("cr-prev").addEventListener("click", function () { crShift(-1); });
  if ($("cr-next")) $("cr-next").addEventListener("click", function () { crShift(1); });
  if ($("cr-none")) $("cr-none").addEventListener("click", function () { crForm[crHalf] = null; paintCreneauForm(); });
  if ($("cr-custom-open")) $("cr-custom-open").addEventListener("click", openCrCustom);
  if ($("cr-custom-ok")) $("cr-custom-ok").addEventListener("click", applyCrCustom);
  if ($("cr-custom-cancel")) $("cr-custom-cancel").addEventListener("click", function () { $("cr-custom").hidden = true; });


  /* —— Fiche patient à intercalaires verticaux (1.91) —— */
  var FICHE_TABS = ["infos", "creneau", "ordobsi", "ordoautre", "tx", "photos", "alertes"]; /* 1.99.25 : « Impératif » regroupé dans « Créneau » */
  var ficheTab = "infos";
  var ficheTabSession = "infos";
  var fillingFiche = false;

  function setFicheTab(name, focus) {
    if (name === "ordo") name = "ordobsi"; /* ancien onglet unique / brouillons */
    if (FICHE_TABS.indexOf(name) === -1) name = "infos";
    ficheTab = name;
    ficheTabSession = name;
    FICHE_TABS.forEach(function (t) {
      var b = $("ft-" + t), pane = $("fp-" + (t === "ordobsi" || t === "ordoautre" ? "ordo" : t));
      var on = t === name;
      if (pane && (t === "ordobsi" || t === "ordoautre")) pane.hidden = !(name === "ordobsi" || name === "ordoautre");
      if (b) {
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        b.classList.toggle("on", on);
      }
      if (pane && t !== "ordobsi" && t !== "ordoautre") pane.hidden = !on;
    });
    if ($("fiche-panes")) $("fiche-panes").scrollTop = 0;
    if (focus && $("ft-" + name)) $("ft-" + name).focus();
    if (name === "ordobsi" || name === "ordoautre") paintOrdoPane();
    if (name === "photos" || name === "ordobsi" || name === "ordoautre") renderPatientPhotos();
  }
  FICHE_TABS.forEach(function (t, i) {
    var b = $("ft-" + t);
    if (!b) return;
    b.addEventListener("click", function () { setFicheTab(t, false); snapshotPatientDraft(); });
    b.addEventListener("keydown", function (e) {
      var k = e.key, j = -1;
      if (k === "ArrowDown" || k === "ArrowRight") j = (i + 1) % FICHE_TABS.length;
      else if (k === "ArrowUp" || k === "ArrowLeft") j = (i - 1 + FICHE_TABS.length) % FICHE_TABS.length;
      else if (k === "Home") j = 0;
      else if (k === "End") j = FICHE_TABS.length - 1;
      if (j === -1) return;
      e.preventDefault();
      setFicheTab(FICHE_TABS[j], true);
    });
  });

  function tomorrowISO() {
    var d = parseISODate(todayISO());
    d.setDate(d.getDate() + 1);
    return toISODate(d);
  }
  /* 1.99.1 : une alerte reste affichée à partir de son jour (« À partir du »)
     et tous les jours suivants, jusqu’à ce qu’on la retire à la main
     (« Retirer l’alerte » sur la carte, ou « Supprimer l’alerte » dans la fiche).
     Avant, elle n’apparaissait que le jour exact (a.d === jour affiché). */
  function alerteActive(a, iso) {
    if (!a || !a.t) return false;
    var d = a.d && /^\d{4}-\d{2}-\d{2}$/.test(a.d) ? a.d : "";
    return !d || !iso || d <= iso;
  }
  function alerteToday(p) {
    return alerteActive(p && p.alerte, todayISO());
  }
  function alerteOn(p, iso) {
    return alerteActive(p && p.alerte, iso);
  }
  function askRetirerAlerte(pid) {
    var p0 = patientById(pid);
    if (!p0 || !p0.alerte || !p0.alerte.t) return;
    var txt = p0.alerte.t;
    askConfirm("Retirer l’alerte ?", "« " + txt + " » ne s’affichera plus pour " + displayName(p0) + ", sur tous les téléphones du cabinet.", function () {
      var p = patientById(pid);
      if (!p || !p.alerte) return;
      delete p.alerte;
      p.updatedAt = Date.now();
      render();
      persist(false);
      syncWatchToIdb();
      toast("Alerte retirée");
    });
  }
  function ordoVeille(p) {
    return ordoDateList(p).some(ordoInAlertWindow);
  }
  /* Pastilles rouges des intercalaires + état de l’ordonnance, d’après la saisie en cours. */
  function fillOrdoStates(od, od2) {
    var box = $("ordo-states");
    if (!box) return;
    box.innerHTML = "";
    function add(d, label) {
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      var st = document.createElement("p");
      var days = ordoDaysLeft(d);
      if (days != null && days >= 0 && days <= 7) {
        st.textContent = (label ? label + " — " : "") + "Fin " + ordoAlertWhen(d) + " : pensez à faire renouveler l’ordonnance.";
        st.className = "ordo-state late";
      } else {
        var m = ordoMetaOne(d, label);
        if (!m) return;
        st.textContent = m.text;
        st.className = "ordo-state " + (m.cls || "");
      }
      box.appendChild(st);
    }
    var bsi = typeof ficheTab === "undefined" || ficheTab !== "ordoautre";
    var show1 = od && (bsi ? ordoCatForm.one === "bsi" : ordoCatForm.one !== "bsi");
    var show2 = od2 && (bsi ? ordoCatForm.two === "bsi" : ordoCatForm.two !== "bsi");
    var hasBoth = !!(show1 && show2);
    if (show1) add(od, hasBoth ? "Ordonnance 1" : "");
    if (show2) add(od2, hasBoth ? "Ordonnance 2" : "");
  }
  /* Piste 3 : « À partir de » = Aujourd’hui / Demain / Autre date… ; le champ date (#f-alerte-jour) reste la source (vide = aujourd’hui). */
  var alerteWhenOther = false;
  function syncAlerteWhen(fromLoad) {
    var inp = $("f-alerte-jour");
    if (!inp || !$("al-when-today")) return;
    var v = inp.value, t = todayISO();
    if (fromLoad) alerteWhenOther = !!v && v !== t && v !== addDaysISO(t, 1);
    var mode = alerteWhenOther ? "other" : (v && v === addDaysISO(t, 1) ? "tomorrow" : "today");
    $("al-when-today").setAttribute("aria-pressed", mode === "today" ? "true" : "false");
    $("al-when-tomorrow").setAttribute("aria-pressed", mode === "tomorrow" ? "true" : "false");
    $("al-when-other").setAttribute("aria-pressed", mode === "other" ? "true" : "false");
    inp.hidden = mode !== "other";
  }
  function syncFicheDots() {
    var al = ($("f-alerte") ? $("f-alerte").value : "").trim();
    var aj = $("f-alerte-jour") ? $("f-alerte-jour").value : "";
    var od = $("f-ordo") ? $("f-ordo").value : "";
    var od2 = $("f-ordo2") ? $("f-ordo2").value : "";
    if ($("ft-dot-alerte")) $("ft-dot-alerte").hidden = !alerteActive({ t: al, d: aj }, todayISO());
    if ($("ft-dot-ordobsi")) $("ft-dot-ordobsi").hidden = !((ordoCatForm.one === "bsi" && ordoInAlertWindow(od)) || (ordoCatForm.two === "bsi" && ordoInAlertWindow(od2)));
    if ($("ft-dot-ordoautre")) $("ft-dot-ordoautre").hidden = !((ordoCatForm.one !== "bsi" && ordoInAlertWindow(od)) || (ordoCatForm.two !== "bsi" && ordoInAlertWindow(od2)));
    if ($("f-alerte-count")) $("f-alerte-count").textContent = String(al.length);
    if ($("btn-alerte-del")) $("btn-alerte-del").hidden = !al; /* « Supprimer l’alerte » seulement s’il y a une alerte */
    syncAlerteWhen(false);
    fillOrdoStates(od, od2);
  }
  ["f-alerte", "f-alerte-jour", "f-ordo", "f-ordo2"].forEach(function (id) {
    if (!$(id)) return;
    var onEdit = function () {
      if (id === "f-ordo") ordoAssignCatOnEdit("one");
      if (id === "f-ordo2") ordoAssignCatOnEdit("two");
      syncFicheDots();
    };
    $(id).addEventListener("input", onEdit);
    $(id).addEventListener("change", onEdit);
  });
  if ($("btn-alerte-del")) $("btn-alerte-del").addEventListener("click", function () {
    $("f-alerte").value = "";
    $("f-alerte-jour").value = "";
    alerteWhenOther = false;
    syncFicheDots();
    snapshotPatientDraft();
  });
  [["al-when-today", 0], ["al-when-tomorrow", 1], ["al-when-other", -1]].forEach(function (c) {
    var b = $(c[0]);
    if (!b) return;
    b.addEventListener("click", function () {
      var inp = $("f-alerte-jour");
      if (!inp) return;
      if (c[1] < 0) {
        alerteWhenOther = true;
      } else {
        alerteWhenOther = false;
        inp.value = c[1] === 0 ? "" : addDaysISO(todayISO(), c[1]);
      }
      syncFicheDots();
      snapshotPatientDraft();
    });
  });
  function collectAlerte() {
    var t = ($("f-alerte") ? $("f-alerte").value : "").replace(/\s+/g, " ").trim().slice(0, 60);
    var d = $("f-alerte-jour") ? $("f-alerte-jour").value : "";
    if (!t) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) d = todayISO();
    return { t: t, d: d };
  }

  function alerteTexteChange(prev, next) {
    if (!next || !next.t) return false;
    if (!prev || !prev.t) return true;
    return String(prev.t) !== String(next.t) || String(prev.d || "") !== String(next.d || "");
  }
  /* 1.99.16 / 1.99.27 : poser une alerte crée aussi une transmission exceptionnelle (rouge),
     synchronisée avec le cabinet, et une notif générique « Nouvelle alerte » (type seul, aucun nom). */
  function postAlerteExceptionnelle(p, alr) {
    if (!p || !alr || !String(alr.t || "").trim()) return;
    var day = todayISO();
    var rec = ensureDayTx(day);
    rec.items = rec.items || [];
    rec.items.push({
      id: uid(),
      from: (typeof localDisplayName === "function" ? localDisplayName() : "").slice(0, 24),
      text: String(alr.t).trim().slice(0, 800),
      t: Date.now(),
      updatedAt: Date.now(),
      kind: "alerte",
      patientId: String(p.id),
      patientName: displayName(p).slice(0, 80)
    });
    if (rec.items.length > 80) rec.items = rec.items.slice(rec.items.length - 80);
    if (typeof bumpDayTx === "function") bumpDayTx(day);
    if (typeof pushPing === "function") pushPing("alerte");
    if (typeof updateTxBadge === "function") updateTxBadge();
  }


  function openPatient(id) {
    fillingFiche = true;
    editingId = id;
    var p = id ? patientById(id) : null;
    $("patient-title").textContent = p ? "Modifier" : "Nouveau patient";
    $("f-prenom").value = p ? p.prenom || "" : "";
    $("f-nom").value = p ? p.nom || "" : "";
    $("f-tel").value = p ? p.tel || "" : "";
    if ($("f-tel-fixe")) $("f-tel-fixe").value = p ? p.telFixe || "" : "";
    if ($("f-medecin")) $("f-medecin").value = p ? p.medecin || "" : "";
    if ($("f-medecin-tel")) $("f-medecin-tel").value = p ? p.medecinTel || "" : "";
    syncAppelerMedecin();
    fillFamille(p && p.famille ? p.famille : []);
    fillJours(p && p.jours ? p.jours : []);
    fillRotation(p && p.rotation ? p.rotation : null);
    $("f-adresse").value = p ? p.adresse || "" : "";
    $("f-remarques").value = p ? p.remarques || "" : "";
    if ($("f-soin")) $("f-soin").value = p ? p.soin || "" : "";
    if ($("f-ordo")) $("f-ordo").value = p && p.ordoExp ? p.ordoExp : "";
    if ($("f-ordo2")) $("f-ordo2").value = p && p.ordoExp2 ? p.ordoExp2 : "";
    ordoCatForm = { one: ordoCatOf(p && p.ordoCat), two: ordoCatOf(p && p.ordoCat2), photo: ordoCatOf(p && p.ordoCat) };
    paintOrdoCats();
    if ($("ordo2-box")) delete $("ordo2-box").dataset.open;
    syncOrdo2Box();
    paintOrdoPane();
    pendingPatientPhotos = [];
    if ($("f-tour")) $("f-tour").value = (p && p.tourSlot) || "both";
    syncTourUi();
    fillCreneauForm(p);
    if ($("f-alerte")) $("f-alerte").value = p && p.alerte && p.alerte.t ? p.alerte.t : "";
    if ($("f-alerte-jour")) $("f-alerte-jour").value = p && p.alerte && p.alerte.d ? p.alerte.d : "";
    syncAlerteWhen(true);
    syncFoldInfos(true);
    if ($("ph-types")) $("ph-types").hidden = false;
    setFicheTab(p ? ficheTabSession : "infos", false);
    syncFicheDots();
    $("f-tx").value = p ? patientTxText(p.id, todayISO()) : "";
    ficheTxLoaded = String($("f-tx").value || "").trim();
    $("patient-error").hidden = true;
    $("btn-delete-patient").hidden = !p;
    if ($("btn-toggle-actif")) {
      $("btn-toggle-actif").hidden = !p;
      $("btn-toggle-actif").textContent = (p && p.actif === false) ? "Réactiver" : "Mettre en inactif";
    }
    $("modal-patient").hidden = false;
    syncYallerBtn();
    fillingFiche = false;
    if (ficheTab === "infos") setTimeout(function () { $("f-nom").focus(); }, 200); /* 1.99.128-app : Nom en premier dans la fiche */
  }

  $("btn-cancel-patient").addEventListener("click", function () {
    $("modal-patient").hidden = true;
    closeNavSheet();
    pendingPatientPhotos = [];
    clearPatientDraft();
  });

  if ($("f-adresse")) $("f-adresse").addEventListener("input", syncYallerBtn);
  if ($("btn-yaller")) $("btn-yaller").addEventListener("click", function () {
    openNavSheet(null);
  });
  if ($("btn-nav-cancel")) $("btn-nav-cancel").addEventListener("click", closeNavSheet);
  if ($("modal-nav")) {
    $("modal-nav").addEventListener("click", function (e) {
      if (e.target === $("modal-nav")) closeNavSheet();
    });
    Array.prototype.forEach.call($("modal-nav").querySelectorAll(".nav-choice"), function (b) {
      b.addEventListener("click", function () {
        var app = b.getAttribute("data-nav");
        var dest = navDest || currentPatientDest();
        if (!app || !dest) return;
        try { localStorage.setItem(LS_NAV_APP, app); } catch (e) {}
        markNavLastChoice();
        var url = buildNavUrl(app, dest, isIosDevice());
        closeNavSheet();
        openExternalNav(url);
      });
    });
  }

  $("btn-save-patient").addEventListener("click", function () {
    var prevAlr = null;
    if (editingId) {
      var prevP = patientById(editingId);
      if (prevP && prevP.alerte && prevP.alerte.t) prevAlr = { t: prevP.alerte.t, d: prevP.alerte.d || "" };
    }
    var prenom = $("f-prenom").value.trim();
    var nom = $("f-nom").value.trim();
    var tel = $("f-tel").value.trim();
    var telFixe = ($("f-tel-fixe") ? $("f-tel-fixe").value : "").trim().slice(0, 24);
    var medecin = ($("f-medecin") ? $("f-medecin").value : "").trim();
    var medecinTel = ($("f-medecin-tel") ? $("f-medecin-tel").value : "").trim();
    if (medecin.length > 80) medecin = medecin.slice(0, 80);
    if (medecinTel.length > 24) medecinTel = medecinTel.slice(0, 24);
    var adresse = $("f-adresse").value.trim();
    var remarques = $("f-remarques").value.trim();
    var soin = ($("f-soin") ? $("f-soin").value : "").trim().slice(0, 120); /* 1.99.128-app : soin libre, affiché en gras sur la carte */
    var ordoExp = ($("f-ordo") && $("f-ordo").value) ? $("f-ordo").value : "";
    var ordoExp2 = ($("f-ordo2") && $("f-ordo2").value) ? $("f-ordo2").value : "";
    var tourSlotVal = ($("f-tour") && $("f-tour").value) || "both";
    if (!prenom && !nom) {
      $("patient-error").textContent = "Indiquez au moins un prénom ou un nom.";
      $("patient-error").hidden = false;
      return;
    }
    if (!rotationFormValid()) {
      $("patient-error").textContent = "Rotation : choisissez un intervalle de 2 à 31 jours et la date du premier passage.";
      $("patient-error").hidden = false;
      return;
    }
    var now = Date.now();
    var pid = editingId;
    var txText = ($("f-tx").value || "").trim();
    if (editingId) {
      var p = patientById(editingId);
      if (!p) return;
      p.prenom = prenom;
      p.nom = nom;
      p.tel = tel;
      if (telFixe) p.telFixe = telFixe; else delete p.telFixe;
      p.medecin = medecin;
      p.medecinTel = medecinTel;
      p.famille = collectFamille();
      p.jours = collectJours();
      var rotSave = collectRotation();
      if (rotSave) p.rotation = rotSave; else delete p.rotation;
      if (normAddr(adresse) !== p.geoQ) {
        p.lat = null;
        p.lng = null;
        p.geoQ = "";
      }
      p.adresse = adresse;
      p.remarques = remarques;
      if (soin) p.soin = soin; else delete p.soin;
      p.ordoExp = ordoExp;
      if (ordoCatForm.one) p.ordoCat = ordoCatForm.one; else delete p.ordoCat;
      if (ordoExp2) p.ordoExp2 = ordoExp2; else delete p.ordoExp2;
      if (ordoCatForm.two) p.ordoCat2 = ordoCatForm.two; else delete p.ordoCat2;
      var crs = collectCreneaux();
      if (crs) p.creneaux = crs; else delete p.creneaux;
      var alr = collectAlerte();
      if (alr) p.alerte = alr; else delete p.alerte;
      p.photos = [];
      if (splitToursOn()) p.tourSlot = tourSlotVal;
      p.example = false;
      p.updatedAt = now;
    } else {
      pid = uid();
      state.patients.push({
        id: pid,
        prenom: prenom,
        nom: nom,
        tel: tel,
        telFixe: telFixe || undefined,
        medecin: medecin,
        medecinTel: medecinTel,
        famille: collectFamille(),
        jours: collectJours(),
        rotation: collectRotation() || undefined,
        adresse: adresse,
        remarques: remarques,
        soin: soin || undefined,
        ordoExp: ordoExp,
        ordoCat: ordoCatForm.one || undefined,
        ordoExp2: ordoExp2 || undefined,
        ordoCat2: ordoCatForm.two || undefined,
        creneaux: collectCreneaux() || undefined,
        alerte: collectAlerte() || undefined,
        photos: [],
        tourSlot: splitToursOn() ? tourSlotVal : "both",
        example: false,
        actif: true,
        updatedAt: now,
        lat: null,
        lng: null,
        geoQ: ""
      });
    }
    /* correctif : n’écrire la transmission de la fiche que si elle a changé (un simple « Enregistrer » ne remet plus le texte à zéro chez les autres) */
    if (pid && txText !== ficheTxLoaded) {
      setPatientTx(pid, todayISO(), txText);
      postFicheTx(patientById(pid), todayISO(), txText);
    }
    if (pid) {
      var pAl = patientById(pid);
      if (pAl && alerteTexteChange(prevAlr, pAl.alerte)) postAlerteExceptionnelle(pAl, pAl.alerte);
    }
    $("modal-patient").hidden = true;
    pendingPatientPhotos = [];
    renderPatientPhotos();
    clearPatientDraft();
    render();
    persist(true); /* ajout/édition patient : envoi immédiat, jamais debounce */
    syncWatchToIdb();
    if (pid) queueGeocode(pid);
  });

  if ($("btn-toggle-actif")) $("btn-toggle-actif").addEventListener("click", function () {
    var p = editingId ? patientById(editingId) : null;
    if (!p) return;
    var nextActif = p.actif === false;
    p.actif = nextActif;
    p.updatedAt = Date.now();
    $("modal-patient").hidden = true;
    clearPatientDraft();
    render();
    persist(false);
    syncWatchToIdb();
    toast(nextActif ? "Patient réactivé" : "Patient inactif");
  });

  $("btn-delete-patient").addEventListener("click", function () {
    var id = editingId;
    askConfirm("Supprimer cette fiche ?", "La personne disparaîtra de la tournée (tous les téléphones du cabinet).", function () {
      var p = patientById(id);
      if (p) {
        p.updatedAt = Date.now();
        state.deleted[id] = Date.now();
        state.patients = state.patients.filter(function (x) { return x.id !== id; });
      }
      $("modal-patient").hidden = true;
      render();
      persist(false);
      syncWatchToIdb();
      /* 1.99.8 : photos de la fiche effacées en ligne tout de suite (avant : au prochain passage de nettoyage, parfois manqué) */
      if (phSyncOn()) purgePhotos().then(function () { return phCloudDelGone(); }).catch(function () {});
    });
  });

  $("btn-menu").addEventListener("click", function () {
    render();
    if ($("btn-staff")) $("btn-staff").hidden = !isAdmin() || isKicked();
    if ($("btn-invite-menu")) $("btn-invite-menu").hidden = !isAdmin() || isKicked();
    if ($("btn-admin-recovery")) $("btn-admin-recovery").hidden = !canAdminRecoveryInvite();
    if ($("btn-transfer-app")) $("btn-transfer-app").hidden = !canTransferToApp();
    if ($("btn-beta-mint")) $("btn-beta-mint").hidden = !isAdmin() || isKicked();
    if ($("btn-change-pin")) $("btn-change-pin").hidden = !isAdmin() || isKicked();
    if ($("menu-archives")) $("menu-archives").hidden = !isAdmin() || isKicked();
    if ($("btn-secu")) {
      $("btn-secu").hidden = isKicked();
      $("btn-secu").textContent = (secu || !isAdmin()) ? "Sécurité du cabinet" : "Sécuriser le cabinet";
    }
    renderMenuSecuStatus();
    renderTrialStatus();
    $("modal-menu").hidden = false;
  });
  $("btn-close-menu").addEventListener("click", function () { $("modal-menu").hidden = true; });

  var lastInviteText = "";

  function inviteAppUrl() {
    return VYDEL_APP_URL;
  }

  function nowMs() {
    try { if (window.__vydelNow) return Number(window.__vydelNow()) || Date.now(); } catch (eN) {}
    return Date.now();
  }
  function inviteLinkAt(inv) {
    return Number((inv && (inv.linkAt || inv.lastSentAt || inv.createdAt)) || 0);
  }
  /* Lien #vi= : 1.99.54 → valable 48 heures (ttl envoyé au relais). Une invitation en attente au-delà ne compte plus pour la limite des remplaçants. */
  function isInviteExpired(inv) {
    if (!inv || inv.usedAt || inv.revokedAt) return false;
    var t = inviteLinkAt(inv);
    return t <= 0 || (nowMs() - t) > INV_LIVE_MS; /* NOTE-LAETITIA : sans aucune date d’envoi, elle ne compte plus et n’est plus « en attente » */
  }
  function markInviteLinkAt(code, scOk) {
    code = normInviteCode(code);
    if (!code || !state) return;
    ensureTx();
    var now = nowMs();
    (state.invites || []).forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code && !x.usedAt && !x.revokedAt) { x.linkAt = now; x.live48At = now; if (scOk) x.sc48At = now; }
    });
    persist(false);
  }

  function inviteText(code, link, sc, recoveryName) {
    var steps = recoveryName ? "Marche à suivre :\n1. Ouvre Vydel sur ton téléphone.\n2. Touche « J’ai déjà un cabinet ».\n3. Tape ton prénom : " + recoveryName + ".\n4. Colle le lien ci-dessous" + (sc ? " ou tape le code" : "") + " dans le champ invitation.\n5. Tape ton PIN habituel.\n6. Choisis « Déjà membre de ce cabinet » si Vydel le demande, puis valide. Tu retrouves ton cabinet existant : ne crée surtout pas un nouveau cabinet." : "Marche à suivre :\n1. Ouvre Vydel sur ton téléphone. Pas encore l’appli ? Touche le lien ci-dessous.\n2. Touche « J’ai déjà un cabinet » (ou « J’ai reçu une invitation »).\n3. Tape ton prénom déjà membre.\n4. Colle le lien ci-dessous" + (sc ? " ou tape le code" : "") + ".\n5. Tape le PIN du cabinet, donné en personne (jamais par message).\n6. Valide : le cabinet s’ajoute dans ton Vydel.";
    if (link) {
      var vi = link.indexOf("#vi=") !== -1;
      return (recoveryName ? "Vydel — récupération de ton cabinet" : "Vydel — tu es ajoutée comme remplaçante") + "\n\n" + steps + "\n\nLien : " + link + (sc ? "\nCode : " + fmtShortCode(sc) : "") + (!sc ? "\nCode seul non disponible pour cette invitation : colle le lien complet ci-dessus." : "") + (vi ? "\n\nInvitation valable 48 heures, une seule fois : passé ce délai, demande-en une nouvelle." : "");
    }
    return (recoveryName ? "Vydel — récupération de ton cabinet" : "Vydel — tu es ajoutée comme remplaçante") + "\n\n" + steps + "\n\nAppli : " + inviteAppUrl() + "\nCode : " + fmtShortCode(code);
  }

  var lastInviteCode = "";
  var inviteLinkReady = true;
  var inviteDraftSeq = 0;

  /* Prépare le texte (et le lien chiffré, qui prend ~1 s) de l’invitation. Renvoie une promesse « prêt ». */
  function showInviteDraft(code, recoveryName) {
    var seq = ++inviteDraftSeq;
    lastInviteCode = code;
    lastInviteText = inviteText(code, "", "", recoveryName);
    inviteLinkReady = !secu;
    var paint = function () {
      var prev = $("invite-preview");
      if (prev) {
        prev.hidden = false;
        prev.textContent = lastInviteText;
      }
      var rprev = $("admin-recovery-preview");
      if (rprev && recoveryName) { rprev.hidden = false; rprev.textContent = lastInviteText; }
      if ($("invite-actions")) $("invite-actions").hidden = false;
      ["btn-invite-copy", "btn-invite-share", "btn-invite-whatsapp", "btn-invite-sms", "btn-invite-mail", "btn-admin-recovery-copy", "btn-admin-recovery-share"].forEach(function (id) {
        if ($(id)) $(id).disabled = !inviteLinkReady;
      });
    };
    paint();
    if (!secu) return Promise.resolve(true);
    return makeInviteLink(code).then(function (link) {
      if (seq !== inviteDraftSeq) return false;
      if (link) lastInviteText = inviteText(code, link, invShortByLink[link] || "", recoveryName);
      inviteLinkReady = true;
      if (link && link.indexOf("#vi=") !== -1) markInviteLinkAt(code, invShortByLink[link] === normInviteCode(code));
      paint();
      return true;
    }).catch(function () {
      if (seq === inviteDraftSeq) { inviteLinkReady = true; paint(); }
      toast("Lien d’invitation non créé : connexion Internet nécessaire. Réessayez.");
      return false;
    });
  }

  /* Note la date du dernier envoi (Copier / Envoyer / Renvoyer). L’appli ne sait pas à qui ni par quelle appli. */
  function markInviteSent(code) {
    code = normInviteCode(code);
    if (!code || !state) return;
    ensureTx();
    var now = Date.now();
    state.invites.forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code) x.lastSentAt = now;
    });
    persist(false);
    renderInviteList();
  }

  function copyInviteText() {
    if (!lastInviteText || !inviteLinkReady) return;
    var code = lastInviteCode;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lastInviteText).then(function () {
        markInviteSent(code);
        toast("Invitation copiée — envoie-la, sans le PIN.");
      }).catch(function () { toast("Copie impossible."); });
    } else toast("Copie impossible.");
  }

  function shareInviteText() {
    if (!lastInviteText || !inviteLinkReady) return;
    var code = lastInviteCode;
    if (navigator.share) {
      navigator.share({ title: "Vydel — invitation", text: lastInviteText }).then(function () {
        markInviteSent(code);
      }).catch(function () {});
      return;
    }
    copyInviteText();
  }

  /* Envoi direct facultatif : contact saisi à la main, jamais enregistré ni synchronisé. */
  function inviteContact() { return String(($("invite-contact") && $("invite-contact").value) || "").trim(); }
  function invitePhone() {
    var v = inviteContact().replace(/[\s.()-]/g, "");
    if (/^0[1-9]\d{8}$/.test(v)) return "33" + v.slice(1);
    if (/^\+\d{8,15}$/.test(v)) return v.slice(1);
    if (/^33[1-9]\d{8}$/.test(v)) return v;
    return "";
  }
  function sendInviteDirect(kind) {
    if (!lastInviteText || !inviteLinkReady) return;
    var contact = inviteContact(), phone = invitePhone(), url = "";
    if (kind === "mail") {
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) { toast("E-mail invalide, ou laisse le champ vide."); return; }
      url = "mailto:" + encodeURIComponent(contact) + "?subject=" + encodeURIComponent("Vydel — invitation remplaçante") + "&body=" + encodeURIComponent(lastInviteText);
    } else {
      if (contact && !phone) { toast("Numéro invalide, ou laisse le champ vide pour choisir le contact."); return; }
      url = kind === "whatsapp"
        ? "https://wa.me/" + phone + "?text=" + encodeURIComponent(lastInviteText)
        : "sms:" + (phone ? "+" + phone : "") + "?&body=" + encodeURIComponent(lastInviteText);
    }
    markInviteSent(lastInviteCode);
    location.href = url;
  }

  /* —— Essai de 14 jours émis par le serveur, fin d’essai et abonnement (1.99.8) ——
     Le serveur des essais (Cloudflare Worker vydel-essai) émet l’essai quand l’IDEL crée son cabinet
     (un essai par téléphone, limite par réseau), garde la date de fin et l’état de l’abonnement (webhook Stripe).
     Il ne reçoit ni nom, ni prénom, ni patient : un identifiant d’essai aléatoire, l’identifiant opaque des
     notifications du cabinet (g, comme vydel-push) et celui de ses photos en ligne (pg, comme vydel-photos).
     Blocage seulement si le serveur a confirmé que l’abonnement est disponible (t.bill) : sinon rien ne change. */
  var ESSAI_URL = "https://vydel-essai.vydel-push.workers.dev";
  var ESSAI_LINK = "https://app.vydel.fr/essai";
  var ESSAI_TEXT = "Voici la nouvelle application Vydel, tu peux l'essayer pendant 14 jours, et si tu es contente, tu pourras souscrire à l'abonnement.";
  var ESSAI_PRICE = "14,99 € par mois";
  var ESSAI_WARN_DAYS = 2;
  var ESSAI_EXPORT_DAYS = 30;
  var LS_ESSAI_DEV = "tournee-essai-dev";
  var SS_ESSAI_INV = "tournee-essai-inv";
  var SS_ABO_WAIT = "tournee-abo-wait";
  var essaiOpenedByLink = false;
  var essaiSyncBusy = false;
  var essaiLastCheck = 0;
  var aboPollTimer = null;

  function essaiDevId() {
    var v = "";
    try { v = localStorage.getItem(LS_ESSAI_DEV) || ""; } catch (e) {}
    if (!/^[0-9a-f]{32}$/.test(v)) {
      v = randHex(16);
      try { localStorage.setItem(LS_ESSAI_DEV, v); } catch (e2) {}
    }
    return v;
  }
  function essaiPost(path, body) {
    return fetch(ESSAI_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      cache: "no-store"
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j = j || {}; j.httpStatus = r.status; return j; });
    });
  }
  function essaiTrialFromServer(j) {
    return { start: Number(j.start), end: Number(j.end), days: Number(j.days) || FREE_TRIAL_DAYS, tid: String(j.tid), tok: String(j.tok || ""),
      bill: j.billing ? 1 : 0, paidUntil: Number(j.paidUntil) || 0, sub: String(j.sub || ""), offert: j.offert ? 1 : 0, su: Date.now() };
  }
  /* Démarre l’essai sur le serveur (au moment de créer le cabinet). */
  async function essaiStart() {
    try { if (window.__vydelFakeEssai) return await window.__vydelFakeEssai(); } catch (eF) {}
    var inv = "";
    try { inv = sessionStorage.getItem(SS_ESSAI_INV) || ""; } catch (e) {}
    var j;
    try { j = await essaiPost("/start", { dev: essaiDevId(), i: inv || undefined }); }
    catch (e2) { return { ok: false, err: "Il faut une connexion internet pour démarrer l’essai. Réessayez avec du réseau." }; }
    if (j.ok && j.tid) {
      try { sessionStorage.removeItem(SS_ESSAI_INV); } catch (e3) {}
      return { ok: true, trial: essaiTrialFromServer(j) };
    }
    if (j.httpStatus === 409) return { ok: false, err: "Ce téléphone a déjà utilisé ses 2 essais gratuits de 14 jours : on ne peut pas en démarrer un troisième en créant un autre cabinet. Ouvrez un de vos cabinets pour souscrire, ou rejoignez un cabinet avec une invitation." };
    if (j.httpStatus === 429) return { ok: false, err: "Trop d’essais démarrés depuis ce réseau aujourd’hui. Réessayez demain, ou depuis un autre réseau." };
    if (j.httpStatus === 410) return { ok: false, err: "Cette invitation a été annulée. Demandez un nouveau lien à la personne qui vous l’a envoyée." };
    return { ok: false, err: "Impossible de démarrer l’essai pour l’instant. Réessayez dans un instant. Si le problème continue : contact@vydel.fr." };
  }
  function essaiActive() {
    var t = state && state.trial;
    return !!(t && t.tid && t.tok);
  }
  function essaiAccessEnd(t) { return Math.max(Number(t.end) || 0, Number(t.paidUntil) || 0); }
  /* « ok » | « warn » (J-2) | « blocked » */
  function essaiMode(now) {
    var t = state && state.trial;
    if (!essaiActive() || !t.bill) return "ok";
    now = now || Date.now();
    if (mySeatPaid(now)) return "ok"; /* 1.99.12 : associé abonné — indépendant de l’abonnement du cabinet */
    if (assocOnTrialRules()) { /* 1.99.14 : associé non abonné — l’essai du cabinet, puis son propre abonnement */
      var te = Number(t.end) || 0;
      if (now >= te) return "blocked";
      return te - now <= ESSAI_WARN_DAYS * 86400000 ? "warn" : "ok";
    }
    if (t.offert || (Number(t.paidUntil) || 0) > now) return "ok";
    var end = essaiAccessEnd(t);
    if (now >= end) return "blocked";
    if (end - now <= ESSAI_WARN_DAYS * 86400000 && !(t.paidUntil > 0)) return "warn";
    return "ok";
  }
  function essaiExportUntil() {
    var t = state && state.trial;
    return t ? essaiAccessEnd(t) + ESSAI_EXPORT_DAYS * 86400000 : 0;
  }
  function essaiApplyStatus(j) {
    if (!j || !j.ok || !state || !state.trial || String(j.tid) !== state.trial.tid) return false;
    var t = state.trial, changed = false;
    var nv = { end: Number(j.end) || t.end, start: Number(j.start) || t.start, bill: j.billing ? 1 : 0, paidUntil: Number(j.paidUntil) || 0, sub: String(j.sub || ""), offert: j.offert ? 1 : 0 };
    Object.keys(nv).forEach(function (k) { if (t[k] !== nv[k]) { t[k] = nv[k]; changed = true; } });
    if (changed) { t.su = Date.now(); persist(true); }
    return changed;
  }
  async function essaiLinkIds() {
    var t = state.trial;
    if (t.lk || !secu || !secu.ckRaw) return;
    var g = await pushGroupId();
    var pg = await phCloudMac("grp");
    var j = await essaiPost("/link", { tid: t.tid, tok: t.tok, g: g, pg: pg });
    if (j && j.ok) { state.trial.lk = 1; essaiApplyStatus(j); persist(true); }
  }
  /* 1.99.128-app : rattachement immédiat de l’essai d’un cabinet créé à côté (mêmes calculs que pushGroupId / phCloudMac,
     mais avec la clé du nouveau cabinet). En cas d’échec réseau, la demande est gardée et retentée au prochain chargement. */
  var LS_ESSAI_LINK_TODO = "tournee.essaiLinkTodo";
  var SS_CAB_OPEN_ONCE = "tournee.cabOpenOnce";
  async function sideTrialIds(ckRaw) {
    var raw = ckRaw instanceof Uint8Array ? ckRaw : new Uint8Array(ckRaw);
    var hk = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    var g = phHex(new Uint8Array(await crypto.subtle.sign("HMAC", hk, new TextEncoder().encode("vydel-push-v1"))));
    var sub = new Uint8Array(await crypto.subtle.sign("HMAC", hk, new TextEncoder().encode("vydel-photos-v1")));
    var pk = await crypto.subtle.importKey("raw", sub, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    var pg = phHex(new Uint8Array(await crypto.subtle.sign("HMAC", pk, new TextEncoder().encode("grp"))));
    return { g: g, pg: pg };
  }
  function linkTodoLoad() {
    try { var a = JSON.parse(localStorage.getItem(LS_ESSAI_LINK_TODO) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function linkTodoSave(a) {
    try { if (a.length) localStorage.setItem(LS_ESSAI_LINK_TODO, JSON.stringify(a)); else localStorage.removeItem(LS_ESSAI_LINK_TODO); } catch (e) {}
  }
  async function linkTodoSend(item) {
    try {
      var j = await essaiPost("/link", { tid: item.tid, tok: item.tok, g: item.g, pg: item.pg });
      return !!(j && (j.ok || j.httpStatus === 403));
    } catch (e) { return false; }
  }
  async function linkSideTrial(trial, ckRaw) {
    if (!trial || !trial.tid || !trial.tok || !ckRaw) return;
    var ids;
    try { ids = await sideTrialIds(ckRaw); } catch (eI) { return; }
    if (!ids.g) return;
    var item = { tid: String(trial.tid), tok: String(trial.tok), g: ids.g, pg: ids.pg, at: Date.now() };
    var todo = linkTodoLoad().filter(function (x) { return x && x.tid !== item.tid; });
    todo.push(item);
    linkTodoSave(todo);
    if (await linkTodoSend(item)) linkTodoSave(linkTodoLoad().filter(function (x) { return x && x.tid !== item.tid; }));
  }
  async function linkTodoRetry() {
    var todo = linkTodoLoad();
    if (!todo.length) return;
    for (var i = 0; i < todo.length; i++) {
      var it = todo[i];
      if (!it || !it.tid) continue;
      if (Date.now() - (Number(it.at) || 0) > 7 * 86400000) { linkTodoSave(linkTodoLoad().filter(function (x) { return x && x.tid !== it.tid; })); continue; }
      if (await linkTodoSend(it)) linkTodoSave(linkTodoLoad().filter(function (x) { return x && x.tid !== it.tid; }));
    }
  }
  /* 1.99.128-app : ouverture directe du cabinet qui vient d’être créé depuis « Mes cabinets » (une seule fois, moins d’une minute). */
  function takeCabOpenOnce() {
    var o = null;
    try { o = JSON.parse(sessionStorage.getItem(SS_CAB_OPEN_ONCE) || "null"); } catch (e) { o = null; }
    try { sessionStorage.removeItem(SS_CAB_OPEN_ONCE); } catch (e2) {}
    if (!o || !o.id || o.id !== CAB_BOUND || !o.pin || Date.now() - (Number(o.at) || 0) > 60000) return null;
    return o;
  }

  async function essaiSync(force) {
    if (essaiSyncBusy || !unlocked || !state || !essaiActive()) { renderEssai(); return; }
    if (!force && Date.now() - essaiLastCheck < 10 * 60000) { renderEssai(); return; }
    essaiSyncBusy = true;
    try {
      await essaiLinkIds().catch(function () {});
      var j = await essaiPost("/status", { tid: state.trial.tid, tok: state.trial.tok });
      essaiLastCheck = Date.now();
      essaiApplyStatus(j);
      await seatSync().catch(function () {});
    } catch (e) {} finally {
      essaiSyncBusy = false;
      renderEssai();
      renderTrialStatus();
    }
  }
  function essaiOffert() {
    var t = state && state.trial;
    return !!(t && t.offert);
  }
  function essaiPaid() {
    var t = state && state.trial;
    return !!(t && (t.offert || (Number(t.paidUntil) || 0) > Date.now()));
  }
  function renderEssai() {
    var mode = unlocked && state ? essaiMode() : "ok";
    var ban = $("essai-banner");
    if (ban) ban.hidden = mode !== "warn";
    renderEssaiBannerText();
    var fin = $("modal-essai-fin");
    if (mode === "blocked" && unlocked && state && roleGate()) mode = "ok"; /* la porte « rôle » passe devant */
    if (fin) {
      fin.hidden = mode !== "blocked";
      if (mode === "blocked") {
        var until = essaiExportUntil();
        var canExport = Date.now() < until;
        var endLbl = formatDateFr(toISODate(new Date(essaiAccessEnd(state.trial))));
        var t = state.trial;
        $("essai-fin-title").textContent = t.paidUntil > 0 ? "Votre abonnement Vydel est terminé" : "Votre essai de 14 jours est terminé";
        $("essai-fin-text").textContent = (t.paidUntil > 0 ? "Depuis le " + endLbl + ", " : "Depuis le " + endLbl + ", ")
          + "l’application est bloquée. "
          + (canExport ? "Vous avez jusqu’au " + formatDateFr(toISODate(new Date(until))) + " pour récupérer vos données. Souscrivez pour continuer à utiliser Vydel." : "Le délai de 30 jours pour récupérer vos données est passé. Souscrivez pour continuer à utiliser Vydel.");
        var ex = $("btn-essai-fin-export");
        if (ex) ex.hidden = !canExport;
        var exh = $("essai-fin-export-hint");
        if (exh) {
          exh.hidden = !canExport || (isAdmin() && !isKicked());
          exh.textContent = "L’export est fait par l’administratrice du cabinet, depuis son téléphone.";
        }
      }
    }
    var mb = $("btn-abo-menu");
    var meAssoc = unlocked && state && assocOnTrialRules();
    /* 1.99.15 : un associé paie son abonnement depuis le menu (pendant l’essai aussi) et le gère / résilie lui-même */
    if (mb) {
      /* Simplification (t959u) : bloc « Abonnement » en tête du menu ; « Souscrire à Vydel » n’y apparaît qu’à la fin de l’essai
         (pendant l’essai : seulement le statut). Associé(e) : inchangé. */
      mb.hidden = meAssoc ? !(essaiActive() && state.trial.bill && !mySeatPaid()) : !(essaiActive() && state.trial.bill && !essaiPaid() && Date.now() >= (Number(state.trial.end) || 0));
      mb.textContent = meAssoc ? "Payer mon abonnement d’associé(e)" : "Souscrire à Vydel";
    }
    /* abonné : gérer / résilier en libre-service (portail Stripe, depuis vydel.fr/resilier.html) */
    var mg = $("btn-abo-gerer");
    /* cabinet offert : pas de « Gérer / résilier » pour l’abonnement du cabinet (pas de Stripe). Un associé qui a payé SA place garde le sien. */
    if (mg) {
      if (meAssoc) mg.hidden = !(essaiActive() && mySeatPaid());
      else mg.hidden = essaiOffert() || !(essaiActive() && essaiPaid());
    }
  }
  function openAbo() {
    if (!essaiActive()) { toast("Abonnement indisponible pour ce cabinet."); return; }
    if (assocOnTrialRules()) { if ($("modal-menu")) $("modal-menu").hidden = true; seatCheckout(); return; }
    if ($("abo-error")) $("abo-error").hidden = true;
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-abo")) $("modal-abo").hidden = false;
  }
  async function aboCheckout() {
    var err = $("abo-error");
    var btn = $("btn-abo-go");
    if (err) err.hidden = true;
    if (btn) btn.disabled = true;
    try {
      var j = await essaiPost("/checkout", { tid: state.trial.tid, tok: state.trial.tok, ret: location.origin + location.pathname });
      if (!j.ok || !j.url) throw new Error("checkout");
      try { sessionStorage.setItem(SS_ABO_WAIT, String(Date.now())); } catch (e) {}
      try { localStorage.setItem(SS_ABO_WAIT, String(Date.now())); } catch (e1) {}
      location.assign(j.url);
    } catch (e2) {
      if (err) { err.hidden = false; err.textContent = "Paiement indisponible pour l’instant. Vérifiez la connexion et réessayez. Si le problème continue : contact@vydel.fr."; }
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  /* Retour du paiement : vérifie l’abonnement toutes les 3 s pendant 2 minutes, débloque dès qu’il est actif. */
  function aboStartPolling() {
    if (aboPollTimer) clearInterval(aboPollTimer);
    var t0 = Date.now();
    var tick = function () {
      if (!unlocked || !essaiActive()) return;
      essaiSync(true).then(function () {
        if (assocOnTrialRules() ? mySeatPaid() : essaiPaid()) {
          clearInterval(aboPollTimer); aboPollTimer = null;
          try { localStorage.removeItem(SS_ABO_WAIT); sessionStorage.removeItem(SS_ABO_WAIT); } catch (e) {}
          if ($("modal-abo")) $("modal-abo").hidden = true;
          applyAccessGate();
          toast(assocOnTrialRules() ? "Abonnement d’associé actif : bienvenue dans le cabinet !" : "Abonnement actif : Vydel est débloquée. Merci !");
        } else if (Date.now() - t0 > 120000) { clearInterval(aboPollTimer); aboPollTimer = null; }
      });
    };
    aboPollTimer = setInterval(tick, 3000);
    tick();
  }
  function aboWaiting() {
    var v = 0;
    try { v = Number(localStorage.getItem(SS_ABO_WAIT) || sessionStorage.getItem(SS_ABO_WAIT) || 0); } catch (e) {}
    return v && Date.now() - v < 30 * 60000;
  }
  function essaiInviteText(link) { return ESSAI_TEXT + "\n" + (link || ESSAI_LINK); }
  function essaiCopy(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || "Copié."); }).catch(function () { toast("Copie impossible."); });
    } else toast("Copie impossible.");
  }
  function essaiShare(text) {
    if (navigator.share) { navigator.share({ title: "Vydel — essai de 14 jours", text: text }).catch(function () {}); return; }
    essaiCopy(text, "Lien d’essai copié — colle-le dans un SMS, WhatsApp ou un e-mail.");
  }
  /* Invitation nominative : fabriquée par le serveur ; le prénom reste dans le cabinet (chiffré). */
  async function essaiInvite(to) {
    var j = await essaiPost("/invite", {});
    if (!j.ok || !j.iid) throw new Error("invite");
    var me = localDisplayName() || "";
    var now = Date.now();
    ensureTx();
    if (!state.trials) state.trials = {};
    state.trials[j.iid] = { id: j.iid, to: to, by: me, at: now, x: now + 60 * 86400000, srv: "1", ik: j.ik, link: j.link };
    persist(true);
    return j.link;
  }
  async function essaiInviteRefresh() {
    var ids = Object.keys((state && state.trials) || {}).filter(function (k) { var t = state.trials[k]; return t && t.srv && !t.usedAt && !t.cancelAt; });
    if (!ids.length) return;
    try {
      var r = await fetch(ESSAI_URL + "/invite?ids=" + ids.slice(0, 30).join(","), { cache: "no-store" }).then(function (x) { return x.json(); });
      var changed = false;
      ids.forEach(function (id) {
        var s = r && r.inv && r.inv[id];
        if (s && s.used && !state.trials[id].usedAt) { state.trials[id].usedAt = s.usedAt || Date.now(); changed = true; }
      });
      if (changed) { persist(true); renderTrialList(); }
    } catch (e) {}
  }


  /* —— 1.99.13 (branche associe) : rôle à l’arrivée, remplaçant validé par l’administrateur, abonnement d’associé ——
     state.roles[prénom replié] = { name, role: "assoc"|"remp", st, decl, t, by, mid, paidUntil, sub }
       remp : st « wait » (en attente de validation), « ok » (validé), « no » (refusé)
       assoc : st « pay » ; actif dès que le serveur (webhook Stripe) confirme le paiement de SA place (mid) : paidUntil.
     La place d’associé (mid) est créée sur le serveur des essais (Worker vydel-essai, POST /seat) avec les identifiants
     de l’essai du cabinet ; son abonnement Stripe est séparé (client_reference_id = m_<mid>). Aucun prénom n’y est envoyé.
     Les membres d’avant la 1.99.12 (sans entrée) ne sont pas concernés. */
  var SS_JOIN_ROLE = "tournee-join-role";
  var SS_JOIN_INV = "tournee-join-inv";
  var roleToastSeen = {};
  function joinRolePending() {
    try { var v = sessionStorage.getItem(SS_JOIN_ROLE) || ""; return v === "assoc" || v === "remp" ? v : ""; } catch (e) { return ""; }
  }
  function setJoinRolePending(v) {
    try { if (v === "assoc" || v === "remp") sessionStorage.setItem(SS_JOIN_ROLE, v); else sessionStorage.removeItem(SS_JOIN_ROLE); } catch (e) {}
  }
  function roleOf(n) {
    var f = foldName(n);
    return f && state && state.roles && state.roles[f] ? state.roles[f] : null;
  }
  function validatedRoleAccess(n) {
    var r = roleOf(n);
    var b = state && state.blocked ? state.blocked[foldName(n)] : null;
    if (!r || (b && b.on && (Number(b.t) || 0) >= (Number(r.t) || 0))) return false;
    if (r.role === "remp") return r.st === "ok";
    if (r.role === "assoc") {
      var t = state && state.trial;
      return (Number(r.paidUntil) || 0) > Date.now() || !!(t && (t.offert || (Number(t.end) || 0) > Date.now()));
    }
    return false;
  }
  function myRole() { return state ? roleOf(localDisplayName()) : null; }
  /* 1.99.14 : l’administrateur est l’associé qui a créé le cabinet ; son abonnement est celui du cabinet (state.trial).
     Les autres associés (rôle « assoc ») ont chacun le leur : gratuit pendant l’essai du cabinet, puis 14,99 €/mois.
     1.99.15 : seul l’associé paie et résilie son abonnement (l’administrateur n’a aucun rôle de paiement pour lui). */
  function assocOnTrialRules() {
    var r = myRole();
    return !!(r && r.role === "assoc" && !isAdmin());
  }
  function cabTrialEnd() { return Number(state && state.trial && state.trial.end) || 0; }
  var ESSAI_BANNER_DEFAULT = null;
  function renderEssaiBannerText() {
    var p = $("essai-banner-text"), b = $("btn-essai-banner-sub");
    if (!p) return;
    if (ESSAI_BANNER_DEFAULT === null) ESSAI_BANNER_DEFAULT = p.textContent;
    var a = unlocked && state && assocOnTrialRules();
    p.textContent = a
      ? "Attention, l’essai de 14 jours du cabinet se termine dans deux jours. Ensuite, votre accès d’associé(e) sera bloqué tant que votre abonnement de 14,99 € par mois n’est pas payé. Vous le payez et le résiliez vous-même, de votre côté."
      : ESSAI_BANNER_DEFAULT;
    if (b) b.textContent = a ? "Payer 14,99 € par mois" : "Souscrire";
  }
  /* Ligne « Administrateur » dans Personnes : son abonnement est celui du cabinet. */
  function adminSubLabel() {
    if (!essaiActive() || !state.trial.bill) return "Administrateur";
    var t = state.trial, now = Date.now(), pu = Number(t.paidUntil) || 0;
    var st = t.offert ? "abonnement du cabinet offert"
      : pu > now ? "abonnement du cabinet actif jusqu’au " + formatDateFr(toISODate(new Date(pu)))
      : now < (Number(t.end) || 0) ? "essai du cabinet jusqu’au " + formatDateFr(toISODate(new Date(t.end))) + ", puis 14,99 € par mois"
      : "abonnement du cabinet non payé";
    return "Administrateur · associé(e) qui a créé le cabinet · " + st;
  }
  function mySeatPaid(now) {
    var r = myRole();
    return !!(r && r.role === "assoc" && (Number(r.paidUntil) || 0) > (now || Date.now()));
  }
  function roleLabel(r) {
    if (!r) return "";
    if (r.role === "assoc") {
      if ((Number(r.paidUntil) || 0) > Date.now()) return "Associé(e) · abonnement actif jusqu’au " + formatDateFr(toISODate(new Date(r.paidUntil)));
      if (Date.now() < cabTrialEnd()) return "Associé(e) · essai du cabinet jusqu’au " + formatDateFr(toISODate(new Date(cabTrialEnd()))) + ", puis 14,99 € par mois";
      return r.paidUntil > 0 ? "Associé(e) · abonnement terminé" : "Associé(e) · paiement en attente";
    }
    if (r.st === "ok") return "Remplaçant(e) · validé(e)";
    if (r.st === "no") return "Remplaçant(e) · refusé(e)";
    return "Remplaçant(e) · en attente de validation";
  }
  /* Enregistre le rôle choisi sur l’écran « Rejoindre », une fois le prénom connu. */
  function registerJoinRole() {
    var jr = joinRolePending();
    if (!jr || !unlocked || !state) return false;
    var me = localDisplayName();
    if (!me || isAdmin()) { setJoinRolePending(""); return false; }
    ensureTx();
    if (!state.roles) state.roles = {};
    var f = foldName(me);
    if (state.roles[f] || rosterRole(me)) { setJoinRolePending(""); return false; }
    /* Invitation utilisée : elle porte le rôle choisi par l’administrateur.
       Invitation d’associé → associé (impossible de se déclarer remplaçant) ;
       un remplaçant reste « en attente » jusqu’à la validation par l’administrateur dans « Personnes du cabinet ». */
    var code = "", invR = null;
    try { code = sessionStorage.getItem(SS_JOIN_INV) || ""; } catch (eC) {}
    if (code) (state.invites || []).forEach(function (x) { if (x && String(x.code || "").toUpperCase() === String(code).toUpperCase() && x.usedAt) invR = x; });
    if (invR && !invR.usedBy) invR.usedBy = me.slice(0, 24);
    var role = jr, st = jr === "remp" ? "wait" : "pay";
    var viaInv = 0;
    if (invR && invR.role === "assoc") { role = "assoc"; st = "pay"; viaInv = 1; }
    state.roles[f] = { name: me.slice(0, 24), role: role, st: st, decl: jr, t: Date.now(), by: me.slice(0, 24), mid: "", paidUntil: 0, sub: "" };
    if (viaInv) state.roles[f].inv = 1;
    try { sessionStorage.removeItem(SS_JOIN_INV); } catch (eC2) {}
    jr = role;
    setJoinRolePending("");
    persist(true);
    applyAccessGate();
    if (jr === "assoc") seatEnsure().catch(function () {});
    return true;
  }
  /* « wait » | « no » | « pay » | « ended » | null */
  function roleGate() {
    if (!state || !essaiActive() || !state.trial.bill) return null;
    var me = localDisplayName();
    if (!me || isAdmin()) return null;
    var r = roleOf(me);
    if (!r) return null;
    if (r.role === "remp") return r.st === "ok" ? null : (r.st === "no" ? "no" : "wait");
    if (mySeatPaid()) return null;
    if (Date.now() < cabTrialEnd()) return null; /* 1.99.14 : l’associé profite de l’essai du cabinet */
    return r.paidUntil > 0 ? "ended" : "pay";
  }
  function renderRoleGate(g) {
    var m = $("modal-role");
    if (!m) return;
    m.hidden = !g;
    if (!g) return;
    var r = myRole() || {};
    var ttl = $("role-title"), txt = $("role-text"), pay = $("btn-role-pay");
    if (g === "wait") {
      ttl.textContent = "Vous y êtes presque" + (localDisplayName() ? ", " + localDisplayName() : "");
      txt.textContent = onbAdminName() + " doit valider votre accès (Personnes du cabinet). En attendant, la tournée n’est pas visible sur ce téléphone. Vous pouvez fermer l’appli et revenir plus tard.";
    } else if (g === "no") {
      ttl.textContent = "Accès non validé";
      txt.textContent = "L’administrateur du cabinet n’a pas validé votre accès comme remplaçant(e). Rapprochez-vous de lui.";
    } else if (g === "ended") {
      ttl.textContent = "Votre abonnement d’associé est terminé";
      txt.textContent = "Votre accès au cabinet est fermé. Le cabinet n’est pas touché. Pour continuer : 14,99 € par mois, avec votre propre abonnement, que vous payez et résiliez vous-même, de votre côté.";
    } else {
      ttl.textContent = "Abonnement d’associé";
      txt.textContent = (r.inv
        ? "Votre invitation est une invitation d’associé(e). "
        : r.decl === "remp"
          ? "L’administrateur du cabinet vous a passé(e) associé(e). "
          : "Vous rejoignez le cabinet comme associé(e). ")
        + (cabTrialEnd() && Date.now() >= cabTrialEnd() ? "L’essai de 14 jours du cabinet est terminé. " : "")
        + "Votre accès coûte 14,99 € par mois, avec votre propre abonnement, séparé de celui du cabinet et payé chaque mois. Vous le payez et le résiliez vous-même, de votre côté. L’accès s’ouvre dès que Stripe confirme le paiement. Résiliation en ligne : Menu → « Gérer / résilier mon abonnement ».";
    }
    if (pay) pay.hidden = !(g === "pay" || g === "ended");
    if ($("btn-role-check")) $("btn-role-check").textContent = (g === "pay" || g === "ended") ? "Déjà payé ? Vérifier" : "Vérifier";
    try { onbRoleSync(g); } catch (eR) {}
  }
  /* Place d’associé sur le serveur (créée une fois, partagée dans l’état chiffré du cabinet). */
  /* 1.99.16 : preuve de place (sk), remise par le serveur au seul téléphone qui crée la place ; gardée sur CE téléphone
     (localStorage), jamais dans l’état partagé du cabinet. Sans elle, le serveur refuse le paiement (403).
     Associé arrivé en 1.99.14 / 1.99.15 (place sans preuve) : au premier paiement, une nouvelle place avec preuve est prise
     sur son téléphone, sans invitation ; l’ancienne, jamais payée, est recyclée par le serveur. */
  var LS_SEAT_KEYS = "tournee-seat-keys";
  function seatKeys() { try { var o = JSON.parse(localStorage.getItem(LS_SEAT_KEYS) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } }
  function seatKeySet(mid, sk) { try { var o = seatKeys(); o[mid] = sk; localStorage.setItem(LS_SEAT_KEYS, JSON.stringify(o)); } catch (e) {} }
  var seatEnsureBusy = null;
  function seatEnsure() {
    if (!seatEnsureBusy) seatEnsureBusy = seatEnsureRun().finally(function () { seatEnsureBusy = null; });
    return seatEnsureBusy;
  }
  async function seatEnsureRun() {
    var who = localDisplayName();
    var r = roleOf(who);
    if (!r || r.role !== "assoc" || !essaiActive()) throw new Error("role");
    if (r.mid && seatKeys()[r.mid]) return r.mid;
    if (r.mid && (Number(r.paidUntil) || 0) > Date.now()) return r.mid; /* déjà payée : rien à payer, on la garde */
    var j = await essaiPost("/seat", { tid: state.trial.tid, tok: state.trial.tok, old: r.mid || "" });
    if (!j.ok || !j.mid || !j.sk) throw new Error("seat");
    seatKeySet(j.mid, j.sk);
    r = roleOf(who);
    r.mid = j.mid; r.paidUntil = 0; r.sub = ""; r.t = Date.now(); r.su = Date.now();
    persist(true);
    return r.mid;
  }
  async function seatSync() {
    if (!unlocked || !state || !essaiActive() || !state.roles) return;
    var me = foldName(localDisplayName());
    var ks = Object.keys(state.roles).filter(function (k) {
      var r = state.roles[k];
      return r && r.role === "assoc" && r.mid && (k === me || isAdmin());
    });
    var changed = false;
    for (var i = 0; i < ks.length && i < 12; i++) {
      var r = state.roles[ks[i]];
      var j = await essaiPost("/seat/status", { tid: state.trial.tid, tok: state.trial.tok, mid: r.mid });
      if (!j || !j.ok || j.mid !== r.mid) continue;
      var pu = Number(j.paidUntil) || 0;
      if (pu !== (Number(r.paidUntil) || 0) || String(j.sub || "") !== r.sub) { r.paidUntil = pu; r.sub = String(j.sub || ""); r.su = Date.now(); changed = true; }
    }
    if (changed) { persist(true); applyAccessGate(); renderEssai(); try { renderStaff(); } catch (e) {} }
  }
  /* L’associé paie lui-même son abonnement (1.99.15). Un abonnement déjà payé ne se repaie pas (409 du serveur). */
  async function seatCheckout() {
    var err = $("role-error"), btn = $("btn-role-pay");
    if (err) err.hidden = true;
    if (btn) btn.disabled = true;
    try {
      var mid = await seatEnsure();
      var j = await essaiPost("/seat/checkout", { tid: state.trial.tid, tok: state.trial.tok, mid: mid, sk: seatKeys()[mid] || "", ret: location.origin + location.pathname });
      if (j && j.why === "seat-key") {
        var mk = "Paiement refusé : l’abonnement d’un associé se paie uniquement depuis le téléphone de cet associé.";
        if (err && !$("modal-role").hidden) { err.hidden = false; err.textContent = mk; } else toast(mk);
        return;
      }
      if (j && j.why === "paid") {
        await seatSync().catch(function () {});
        var m = "Votre abonnement d’associé est déjà payé : pas de second paiement.";
        if (err && !$("modal-role").hidden) { err.hidden = false; err.textContent = m; } else toast(m);
        applyAccessGate();
        return;
      }
      if (!j.ok || !j.url) throw new Error("checkout");
      try { sessionStorage.setItem(SS_ABO_WAIT, String(Date.now())); localStorage.setItem(SS_ABO_WAIT, String(Date.now())); } catch (e) {}
      location.assign(j.url);
    } catch (e2) {
      var m2 = "Paiement indisponible pour l’instant. Vérifiez la connexion et réessayez.";
      if (err && !$("modal-role").hidden) { err.hidden = false; err.textContent = m2; } else toast(m2);
    } finally { if (btn) btn.disabled = false; }
  }
  /* Administrateur : valider, refuser, passer associé / remplaçant. */
  function setRole(name, patch) {
    if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur."); return false; }
    var r = roleOf(name);
    if (!r) return false;
    Object.keys(patch).forEach(function (k) { r[k] = patch[k]; });
    r.t = Date.now(); r.by = (localDisplayName() || "").slice(0, 24);
    /* 1.99.128-app : valider un remplaçant retire l’ancien drapeau « Retirer »,
       sinon sa ligne Arrivées et le bouton d’envoi du lien restent masqués. */
    if (r.role === "remp" && r.st === "ok") {
      ensureTx();
      state.blocked[foldName(name)] = { name: String(name).trim().slice(0, 24), t: r.t, on: false, by: r.by };
    }
    persist(true);
    renderStaff(); renderRempCount(); applyAccessGate();
    return true;
  }

  /* Après validation : message transférable pour ajouter/retrouver le cabinet sur son téléphone. */
  async function prepareValidatedRempInvite(name) {
    if (!isAdmin() || isKicked()) return;
    ensureTx();
    var token = randomInvite();
    var vr = roleOf(name);
    state.invites.push({ code: token, createdAt: nowMs(), usedAt: null, v: 2, label: String(name || "").slice(0, 24), role: "remp", rempOk: 1, rempOkAt: Number(vr && vr.t) || nowMs() });
    await persist(true);
    showInviteDraft(token);
    renderInviteList(); fanoutRetained();
    toast("Lien du cabinet prêt à envoyer à " + name + " (valable 48 heures).");
    try { $("invite-preview").scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
  }
  function validateRemp(name) {
    if (rempSeatsUsed(name, true) >= REMP_MAX) {
      toast("Limite atteinte : 2 remplaçants actifs au plus par cabinet.");
      return;
    }
    if (setRole(name, { role: "remp", st: "ok" })) { toast(name + " validé(e) comme remplaçant(e)."); prepareValidatedRempInvite(name); }
  }
  function toAssoc(name) {
    askConfirm("Passer " + name + " associé(e) ?", (Date.now() < cabTrialEnd()
      ? "Pendant l’essai de 14 jours du cabinet, son accès reste ouvert. Ensuite, son abonnement d’associé est demandé : 14,99 € par mois, en plus de celui du cabinet."
      : "Son accès sera fermé jusqu’à ce que son abonnement d’associé soit payé : 14,99 € par mois, en plus de celui du cabinet.")
      + " " + "Chaque associé paie et résilie lui-même son abonnement, de son côté.", function () {
      if (setRole(name, { role: "assoc", st: "pay" })) toast(name + " passe associé(e) : le paiement lui est demandé.");
    });
  }
  function toRemp(name) {
    var r = roleOf(name);
    if (r && (Number(r.paidUntil) || 0) > Date.now()) { toast("Abonnement d’associé en cours : il se résilie d’abord sur vydel.fr/resilier.html."); return; }
    if (rempSeatsUsed(name, true) >= REMP_MAX) { toast("Limite atteinte : 2 remplaçants actifs au plus par cabinet."); return; }
    if (setRole(name, { role: "remp", st: "ok" })) toast(name + " passe remplaçant(e).");
  }
  function renderRoleList() {
    var box = $("role-list"), h = $("role-h");
    if (!box) return;
    var list = Object.keys((state && state.roles) || {}).map(function (k) { return state.roles[k]; })
      .filter(function (r) { return r && r.name && !isBlockedName(r.name); })
      .sort(function (a, b) { return (a.st === "wait" ? 0 : 1) - (b.st === "wait" ? 0 : 1) || (b.t || 0) - (a.t || 0); });
    box.hidden = !list.length; if (h) h.hidden = !list.length;
    if ($("role-h-hint")) $("role-h-hint").hidden = !list.length; /* 1.99.54 : phrase « changer d’avis » en même temps que la liste */
    box.innerHTML = "";
    list.forEach(function (r) {
      var row = document.createElement("div");
      row.className = "staff-row role-row";
      var nm = document.createElement("p"); nm.className = "staff-name"; nm.textContent = r.name;
      var mt = document.createElement("p"); mt.className = "staff-meta" + (r.st === "wait" ? " is-wait" : ""); mt.textContent = roleLabel(r)
        + (r.decl !== r.role ? " (s’était déclaré(e) " + (r.decl === "assoc" ? "associé(e)" : "remplaçant(e)") + ")" : "");
      row.appendChild(nm); row.appendChild(mt);
      if (isAdmin() && !isKicked()) {
        var acts = document.createElement("div"); acts.className = "row-btns";
        function b(label, cls, fn) { var x = document.createElement("button"); x.type = "button"; x.className = "btn " + cls; x.textContent = label; x.addEventListener("click", fn); acts.appendChild(x); }
        if (r.role === "remp" && r.st !== "ok") b("Valider (remplaçant)", "btn-primary", function () { validateRemp(r.name); });
        if (r.role === "remp" && r.st === "ok") b("Envoyer le lien du cabinet", "btn-primary", function () { prepareValidatedRempInvite(r.name); });
        if (r.role === "remp") b("Passer associé — 14,99 €/mois", "btn-ghost", function () { toAssoc(r.name); });
        if (r.role === "remp" && r.st === "wait") b("Refuser", "btn-ghost", function () { setRole(r.name, { st: "no" }); });
        if (r.role === "remp" && r.st === "no") b("Retirer", "btn-danger", function () { removePerson(r.name); }); /* 1.99.49 */
        if (r.role === "assoc" && !((Number(r.paidUntil) || 0) > Date.now())) b("Passer remplaçant", "btn-ghost", function () { toRemp(r.name); });
        row.appendChild(acts);
        onbErrLink(row, r.name);
      }
      box.appendChild(row);
    });
  }
  /* Administrateur : une arrivée en attente → message une fois par personne et par ouverture. */
  function noticePendingRoles() {
    if (!unlocked || !state || !state.roles || !isAdmin() || isKicked()) return;
    Object.keys(state.roles).forEach(function (k) {
      var r = state.roles[k];
      if (!r || r.st !== "wait" || roleToastSeen[k]) return;
      roleToastSeen[k] = 1;
      toast(r.name + " demande à rejoindre comme remplaçant(e) : à valider dans Menu → Personnes du cabinet.");
    });
  }
  setInterval(noticePendingRoles, 5000);
  if ($("btn-role-pay")) $("btn-role-pay").addEventListener("click", function () { seatCheckout(); });
  if ($("btn-role-check")) $("btn-role-check").addEventListener("click", function () {
    toast("Vérification…");
    essaiSync(true).then(function () { applyAccessGate(); if (!roleGate()) toast("Accès ouvert. Bienvenue !"); });
  });
  if ($("btn-role-lock")) $("btn-role-lock").addEventListener("click", function () { if ($("modal-role")) $("modal-role").hidden = true; lockNow(); });

  /* —— Essais de 14 jours (1.98) ——
     Codes signés ECDSA P-256 (WebCrypto), plus aucun secret dans l’appli.
     Chaîne de confiance : racine Orva Labs (clé publique ci-dessous ; clé privée hors appli, jamais publiée)
     → certificat d’émetteur d’un cabinet (profondeur 1, importé une fois par un lien d’activation)
     → certificats des cabinets créés par essai (profondeur 2…TRIAL_MAX_DEPTH), signés automatiquement par le cabinet
       qui a offert l’essai quand il voit le premier usage sur le relais.
     Chaque cabinet garde sa clé privée d’émetteur dans son état chiffré (state.trialIssuer).
     Relais, par code (sujet dérivé du code, inconnu sans lui) : tournee/essai/<h>/use (premier usage, authentifié par le code),
     tournee/essai/<h>/rev (annulation signée par l’émetteur), tournee/essai/<h>/cert (certificat du cabinet créé).
     Anciens codes « VYD-… » (HMAC, 1.97 et avant) : acceptés jusqu’à leur expiration (au plus tard LEGACY_TRIAL_UNTIL). */
  var LS_BETA_USED = "tournee-beta-used";
  var SS_BETA_OK = "tournee-beta-ok";
  var SS_BETA_ID = "tournee-beta-id";
  var SS_TRIAL_CODE = "tournee-essai-code";
  var SS_TRIAL_ACT = "tournee-essai-act";
  var BETA_DAYS = 14;
  /* vydel-app : pas de secret HMAC, les anciens codes « VYD-… » ne sont pas acceptés ici. */
  var LEGACY_TRIAL_UNTIL = Date.UTC(2026, 11, 7, 23, 0, 0);
  var TRIAL_ROOT_PUB = "BHeZ1XxDprDiRNIUBU83Yx2ZDqY94Mhs7nhaZdtt9EmPN5vfPoP2q_h1O9EZg4WxTeXyCTTpe_SaOPRXSkRN_Lk";
  var TRIAL_REVOKED_ISSUERS = [];
  var TRIAL_MAX_DEPTH = 4;
  var TRIAL_OFFLINE = "Impossible de joindre les relais. Il faut une connexion internet pour démarrer l’essai : réessayez avec du réseau.";
  var TRIAL_BAD = "Code invalide ou modifié. Vérifiez le message reçu.";
  var lastBetaText = "";
  var emergencyCreate = false;
  var pendingBetaId = "";
  var pendingTrialRes = null;
  var pendingTrialLink = "";
  var trialSyncBusy = false;
  var teTrial = new TextEncoder();

  function betaSessionOk() {
    try { return sessionStorage.getItem(SS_BETA_OK) === "1" && !!sessionStorage.getItem(SS_TRIAL_CODE); } catch (e) { return false; }
  }

  function setBetaSession(id, code) {
    try {
      sessionStorage.setItem(SS_BETA_OK, "1");
      if (id) sessionStorage.setItem(SS_BETA_ID, id);
      if (code) sessionStorage.setItem(SS_TRIAL_CODE, code);
    } catch (e) {}
    pendingBetaId = id || "";
  }

  function clearBetaSession() {
    try {
      sessionStorage.removeItem(SS_BETA_OK);
      sessionStorage.removeItem(SS_BETA_ID);
      sessionStorage.removeItem(SS_TRIAL_CODE);
    } catch (e) {}
    pendingBetaId = "";
    pendingTrialRes = null;
  }

  function readBetaUsed() {
    try {
      var raw = localStorage.getItem(LS_BETA_USED);
      var o = raw ? JSON.parse(raw) : {};
      return o && typeof o === "object" ? o : {};
    } catch (e) { return {}; }
  }

  function markBetaUsed(id) {
    if (!id) return;
    var o = readBetaUsed();
    o[id] = Date.now();
    try { localStorage.setItem(LS_BETA_USED, JSON.stringify(o)); } catch (e) {}
  }

  function isBetaUsed(id) {
    return !!(id && readBetaUsed()[id]);
  }

  function b64url(bytes) {
    var s = b64(bytes);
    return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function unb64url(s) {
    s = String(s || "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return unb64(s);
  }

  async function hmacShort(msg) {
    var enc = new TextEncoder();
    return "";
  }

  async function sha256hex(s) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", teTrial.encode(s)));
    var out = "";
    for (var i = 0; i < d.length; i++) out += ("0" + d[i].toString(16)).slice(-2);
    return out;
  }
  async function trialHash(code) { return (await sha256hex("vydel-essai|" + code)).slice(0, 32); }
  async function kidOf(pub) { return (await sha256hex("vydel-kid|" + pub)).slice(0, 16); }
  function trialTopic(h, sub) { return "tournee/essai/" + h + "/" + sub; }
  function jsonB64(o) { return b64url(teTrial.encode(JSON.stringify(o))); }
  function unJsonB64(s) { return JSON.parse(new TextDecoder().decode(unb64url(s))); }

  async function ecVerify(pub, sig, text) {
    try {
      var k = await crypto.subtle.importKey("raw", unb64url(pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k, unb64url(sig), teTrial.encode(text));
    } catch (e) { return false; }
  }
  async function ecSign(jwk, text) {
    var k = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return b64url(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, teTrial.encode(text))));
  }
  function pubOfJwk(jwk) {
    var x = unb64url(jwk.x), y = unb64url(jwk.y);
    var raw = new Uint8Array(65);
    raw[0] = 4; raw.set(x, 1); raw.set(y, 33);
    return b64url(raw);
  }
  async function newIssuerKeys() {
    var kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    var pub = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    var j = await crypto.subtle.exportKey("jwk", kp.privateKey);
    return { pub: pub, kid: await kidOf(pub), jwk: { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d } };
  }

  /* Chaîne : feuille en premier, la dernière est signée par la racine. */
  async function verifyChain(chain, now) {
    if (!Array.isArray(chain) || !chain.length || chain.length > TRIAL_MAX_DEPTH) return { ok: false };
    var signer = TRIAL_ROOT_PUB;
    var depth = 0;
    var body = null;
    for (var i = chain.length - 1; i >= 0; i--) {
      var parts = String(chain[i] || "").split(".");
      if (parts.length !== 2) return { ok: false };
      if (!(await ecVerify(signer, parts[1], parts[0]))) return { ok: false };
      try { body = unJsonB64(parts[0]); } catch (e) { return { ok: false }; }
      depth++;
      if (!body || body.v !== 1 || body.d !== depth || typeof body.k !== "string" || !(Number(body.x) > now)) return { ok: false };
      if (TRIAL_REVOKED_ISSUERS.indexOf(await kidOf(body.k)) !== -1) return { ok: false };
      signer = body.k;
    }
    return { ok: true, pub: body.k, depth: depth, kid: await kidOf(body.k) };
  }

  function extractTrialCode(raw) {
    var s = String(raw || "");
    var m = s.match(/VYD2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}(?![A-Za-z0-9_-])/);
    if (m) return m[0];
    var t = s.replace(/\s+/g, "");
    m = t.match(/VYD2\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}/);
    if (m) return m[0];
    m = t.match(/VYD-[A-Za-z0-9]{8}-\d{10,}-[A-Za-z0-9_-]{10}/i);
    if (m) return m[0].slice(0, 4).toUpperCase() + m[0].slice(4, 12).toUpperCase() + m[0].slice(12);
    return "";
  }

  async function parseAndVerifyBeta(raw) {
    var now = Date.now();
    var code = extractTrialCode(raw);
    if (!code) return { ok: false, err: "Code non reconnu. Collez le message ou le lien reçu." };
    if (code.indexOf("VYD-") === 0) {
      return { ok: false, err: "Ancien code d’essai : il n’est plus utilisé. Touchez « Démarrer l’essai de 14 jours » sur l’accueil." };
      var m = code.match(/^VYD-([A-Z0-9]{8})-(\d{10,})-([A-Za-z0-9_-]{10})$/);
      if (!m) return { ok: false, err: TRIAL_BAD };
      var id = m[1], exp = Number(m[2]);
      if (!exp || exp < now) return { ok: false, err: "Cet essai est terminé : le lien a expiré." };
      if (exp > LEGACY_TRIAL_UNTIL) return { ok: false, err: TRIAL_BAD };
      if (isBetaUsed(id)) return { ok: false, err: "Cet essai a déjà été utilisé sur ce téléphone." };
      if (m[3] !== await hmacShort(id + "." + String(exp))) return { ok: false, err: TRIAL_BAD };
      return { ok: true, legacy: true, id: id, exp: exp, code: code, h: await trialHash(code), depth: 0 };
    }
    var parts = code.split(".");
    var p;
    try { p = unJsonB64(parts[1]); } catch (e) { return { ok: false, err: TRIAL_BAD }; }
    if (!p || p.v !== 2 || !/^[A-Z2-9]{10}$/.test(String(p.i || "")) || !(Number(p.a) > 0) || !(Number(p.x) > 0)) return { ok: false, err: TRIAL_BAD };
    var ch = await verifyChain(p.c, now);
    if (!ch.ok) return { ok: false, err: TRIAL_BAD };
    if (!(await ecVerify(ch.pub, parts[2], parts[1]))) return { ok: false, err: TRIAL_BAD };
    if (p.x - p.a > (BETA_DAYS + 1) * 86400000 || p.a > now + 600000) return { ok: false, err: TRIAL_BAD };
    if (p.x <= now) return { ok: false, err: "Cet essai est terminé : le lien a expiré." };
    if (isBetaUsed(p.i)) return { ok: false, err: "Cet essai a déjà été utilisé sur ce téléphone." };
    return { ok: true, legacy: false, id: p.i, exp: p.x, code: code, to: String(p.t || ""), from: String(p.f || ""), depth: ch.depth, issuerPub: ch.pub, h: await trialHash(code) };
  }

  /* Essais offerts : salle du relais Vydel dérivée de l'empreinte du code (h),
     sous-sujets voix/use, voix/rev, voix/cert. Plus aucun broker public.
     Les enregistrements restent authentifiés (MAC du code / signature émetteur). */
  async function trialRoomKey(h) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", teTrial.encode("vydel-essai-relais-v1|" + h)));
  }
  function trialRelay(subs, pubs, waitMs) {
    var rooms = {};
    function roomOf(t) {
      var m = String(t || "").match(/^tournee\/essai\/([0-9a-f]+)\/(use|rev|cert)$/);
      return m ? { h: m[1], sub: m[2] } : null;
    }
    (subs || []).forEach(function (t) { var r = roomOf(t); if (r) (rooms[r.h] = rooms[r.h] || { subs: [], pubs: [] }).subs.push(r.sub); });
    (pubs || []).forEach(function (p) { var r = roomOf(p && p.t); if (r) (rooms[r.h] = rooms[r.h] || { subs: [], pubs: [] }).pubs.push({ sub: r.sub, m: p.m }); });
    var hs = Object.keys(rooms);
    if (!hs.length || !RELAIS_URL) return Promise.resolve({ reached: 0, got: {} });
    return Promise.all(hs.map(async function (h) {
      var got = {}, reached = 0;
      var ck = await trialRoomKey(h);
      await new Promise(function (resolve) {
        var done = false;
        var rcl = relaisConnect("essai-" + h, ck, { once: true });
        var finish = function () { if (done) return; done = true; clearTimeout(all); try { rcl.end(); } catch (eE) {} resolve(); };
        var all = setTimeout(finish, 14000);
        rcl.on("connect", function () {
          reached = 1;
          var pend = rooms[h].pubs.length;
          var after = function () { setTimeout(finish, waitMs || 1500); };
          if (!pend) { after(); return; }
          rooms[h].pubs.forEach(function (p) {
            rcl.publish("tournee/essai-" + h + "/voix/" + p.sub, p.m, { retain: true, qos: 1 }, function () {
              if (--pend <= 0) after();
            });
          });
        });
        rcl.on("message", function (t, payload) {
          var m = String(t || "").match(/\/voix\/(use|rev|cert)$/);
          if (!m) return;
          var s = payloadToText(payload) || "";
          if (!s) return;
          var key = trialTopic(h, m[1]);
          if (!got[key]) got[key] = [];
          got[key].push(s);
        });
        rcl.on("error", function () { if (!reached) finish(); });
        rcl.on("close", function () { if (!reached) finish(); });
      });
      return { reached: reached, got: got };
    })).then(function (parts) {
      var out = { reached: 0, got: {} };
      parts.forEach(function (p) {
        out.reached += p.reached;
        Object.keys(p.got).forEach(function (k) { out.got[k] = (out.got[k] || []).concat(p.got[k]); });
      });
      return out;
    }).catch(function () { return { reached: 0, got: {} }; });
  }

  async function trialMacKey(code) {
    var raw = new Uint8Array(await crypto.subtle.digest("SHA-256", teTrial.encode("vydel-essai-mac|" + code)));
    return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  }
  async function makeUseRecord(code, childPub) {
    var body = JSON.stringify({ v: 1, at: Date.now(), n: b64url(crypto.getRandomValues(new Uint8Array(9))), p: childPub || "" });
    var k = await trialMacKey(code);
    return { n: JSON.parse(body).n, text: JSON.stringify({ b: body, m: b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, teTrial.encode(body)))) }) };
  }
  async function readUseRecord(code, txt) {
    try {
      var o = JSON.parse(txt);
      var k = await trialMacKey(code);
      if (!(await crypto.subtle.verify("HMAC", k, unb64url(o.m), teTrial.encode(o.b)))) return null;
      var b = JSON.parse(o.b);
      return b && b.v === 1 && b.n ? b : null;
    } catch (e) { return null; }
  }
  async function makeRevRecord(jwk, id, h) {
    var body = JSON.stringify({ v: 1, r: 1, i: id, h: h, at: Date.now() });
    return JSON.stringify({ b: body, s: await ecSign(jwk, body) });
  }
  async function readRevRecord(pub, id, txt) {
    try {
      var o = JSON.parse(txt);
      if (!(await ecVerify(pub, o.s, o.b))) return false;
      var b = JSON.parse(o.b);
      return b.r === 1 && b.i === id;
    } catch (e) { return false; }
  }

  async function trialRelayCheck(res) {
    var tu = trialTopic(res.h, "use"), tr = trialTopic(res.h, "rev");
    var r = await trialRelay(res.legacy ? [tu] : [tu, tr], null, 1500);
    if (!r.reached) return { ok: false, err: TRIAL_OFFLINE };
    var i, L = r.got[tu] || [];
    for (i = 0; i < L.length; i++) if (await readUseRecord(res.code, L[i])) return { ok: false, err: "Cet essai a déjà été utilisé." };
    if (!res.legacy) {
      L = r.got[tr] || [];
      for (i = 0; i < L.length; i++) if (await readRevRecord(res.issuerPub, res.id, L[i])) return { ok: false, err: "Cet essai a été annulé par la personne qui vous l’a offert." };
    }
    return { ok: true };
  }

  /* Premier usage : inscrit sur le relais (retained), puis relu ; un autre usage vu = refus. */
  async function trialClaim(res, childPub) {
    var chk = await trialRelayCheck(res);
    if (!chk.ok) return chk;
    var rec = await makeUseRecord(res.code, childPub);
    var tu = trialTopic(res.h, "use");
    var r = await trialRelay([tu], [{ t: tu, m: rec.text }], 1500);
    if (!r.reached) return { ok: false, err: TRIAL_OFFLINE };
    /* Le relais ne renvoie pas l’écho d’un message à son expéditeur : on relit voix/use sur une
       nouvelle connexion pour confirmer la persistance et détecter un usage concurrent. */
    var r2 = await trialRelay([tu], null, 1500);
    if (!r2.reached) return { ok: false, err: TRIAL_OFFLINE };
    var mine = false, L = (r.got[tu] || []).concat(r2.got[tu] || []);
    for (var i = 0; i < L.length; i++) {
      var b = await readUseRecord(res.code, L[i]);
      if (b && b.n !== rec.n) return { ok: false, err: "Cet essai a déjà été utilisé." };
      if (b && b.n === rec.n) mine = true;
    }
    if (!mine) return { ok: false, err: TRIAL_OFFLINE };
    return { ok: true };
  }

  function mergeTrials(a, b) {
    if (!a && !b) return undefined;
    var out = {};
    var old = Date.now() - 120 * 86400000;
    [a || {}, b || {}].forEach(function (m) {
      Object.keys(m).forEach(function (id) {
        var r = m[id];
        if (!r || !r.id || (Number(r.x) || 0) < old) return;
        var o = out[id] || {};
        var n = {};
        ["id", "to", "by", "code", "h", "kid", "childPub", "srv", "ik", "link"].forEach(function (k) { n[k] = String(o[k] || r[k] || ""); });
        ["at", "x"].forEach(function (k) { n[k] = Number(o[k] || r[k]) || 0; });
        ["cancelAt", "usedAt", "certAt"].forEach(function (k) { var v = Math.max(Number(o[k]) || 0, Number(r[k]) || 0); if (v) n[k] = v; });
        out[id] = n;
      });
    });
    return out;
  }
  function mergeTrialIssuer(a, b) {
    if (!a || !a.kid) return (b && b.kid) ? b : undefined;
    if (!b || !b.kid) return a;
    var ca = !!(a.chain && a.chain.length), cb = !!(b.chain && b.chain.length);
    if (ca !== cb) return ca ? a : b;
    if (a.kid === b.kid) return a;
    return ((a.at || 0) < (b.at || 0) || ((a.at || 0) === (b.at || 0) && a.kid < b.kid)) ? a : b;
  }

  function trialIssuerReady() {
    var t = state && state.trialIssuer;
    return !!(t && t.jwk && t.chain && t.chain.length);
  }

  function randomTrialId() {
    var abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var b = crypto.getRandomValues(new Uint8Array(10));
    var s = "";
    for (var i = 0; i < 10; i++) s += abc[b[i] % abc.length];
    return s;
  }

  async function issueTrial(to) {
    var iss = state.trialIssuer;
    var ch = await verifyChain(iss.chain, Date.now());
    if (!ch.ok || ch.pub !== iss.pub) throw new Error("chain");
    var me = localDisplayName() || "";
    var id = randomTrialId();
    var now = Date.now();
    var x = now + BETA_DAYS * 86400000;
    var pb = jsonB64({ v: 2, i: id, a: now, x: x, t: to, f: me, c: iss.chain });
    var code = "VYD2." + pb + "." + await ecSign(iss.jwk, pb);
    var h = await trialHash(code);
    ensureTx();
    if (!state.trials) state.trials = {};
    state.trials[id] = { id: id, to: to, by: me, at: now, x: x, code: code, h: h, kid: iss.kid };
    persist(true);
    return { code: code, x: x };
  }

  function trialStateOf(t, now) {
    if (t.cancelAt) return "Annulé";
    if (t.srv) return t.usedAt ? "Commencé" : (now >= (Number(t.x) || 0) ? "Terminé" : "En attente");
    if (now >= (Number(t.x) || 0)) return "Terminé";
    if (t.usedAt) return "Commencé";
    return "En attente";
  }

  function renderTrialList() {
    var box = $("trial-list");
    if (!box || !state) return;
    box.innerHTML = "";
    var now = Date.now();
    var list = Object.keys(state.trials || {}).map(function (k) { return state.trials[k]; });
    list.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    if (!list.length) {
      var e = document.createElement("p");
      e.className = "hint";
      e.textContent = "Aucun essai envoyé pour l’instant.";
      box.appendChild(e);
      return;
    }
    list.forEach(function (t) {
      var st = trialStateOf(t, now);
      var row = document.createElement("div");
      row.className = "staff-row trial-row";
      row.setAttribute("data-trial", t.id);
      var left = document.createElement("div");
      var name = document.createElement("p");
      name.className = "staff-name";
      name.textContent = t.to || "—";
      var meta = document.createElement("p");
      meta.className = "staff-meta";
      meta.textContent = formatDateFr(toISODate(new Date(t.at || now))) + (t.by ? " · par " + t.by : "") + " · " + st;
      left.appendChild(name);
      left.appendChild(meta);
      row.appendChild(left);
      if (st === "En attente" && isAdmin() && !isKicked()) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-danger";
        btn.textContent = "Annuler l'essai";
        btn.addEventListener("click", function () { cancelTrial(t.id); });
        row.appendChild(btn);
      }
      box.appendChild(row);
    });
  }

  function cancelTrial(id) {
    var t = state.trials && state.trials[id];
    if (!t) return;
    askConfirm("Annuler l'essai de " + (t.to || "cette personne") + " ?", t.srv ? "Ce lien d’invitation ne permettra plus de démarrer un essai." : "Le lien ne permettra plus de créer un cabinet. Un cabinet déjà créé avec cet essai continue de fonctionner.", function () {
      ensureTx();
      var r = state.trials && state.trials[id];
      if (!r) return;
      if (r.srv && r.ik) essaiPost("/invite/cancel", { iid: r.id, ik: r.ik }).catch(function () {});
      r.cancelAt = Date.now();
      persist(true);
      renderTrialList();
      toast("Essai annulé.");
      trialSync();
    });
  }

  /* Côté émetteur : publie les annulations, voit les premiers usages, certifie les cabinets créés.
     Côté cabinet créé par essai : récupère son certificat. Aucun serveur : un tour sur les relais. */
  async function trialSync() {
    if (trialSyncBusy || !unlocked || !state || isKicked()) return;
    essaiInviteRefresh();
    trialSyncBusy = true;
    try {
      var now = Date.now();
      var iss = state.trialIssuer;
      var canSign = !!(iss && iss.jwk);
      var subs = [], pubs = [], watch = [];
      var trials = state.trials || {};
      var ids = Object.keys(trials);
      for (var i = 0; i < ids.length; i++) {
        var t = trials[ids[i]];
        if (!t || !t.code || !t.h || now > (t.x || 0) + 30 * 86400000) continue;
        if (t.cancelAt) {
          if (canSign && t.kid === iss.kid && now < t.x) pubs.push({ t: trialTopic(t.h, "rev"), m: await makeRevRecord(iss.jwk, t.id, t.h) });
          continue;
        }
        if (!t.usedAt || (t.childPub && !t.certAt)) { subs.push(trialTopic(t.h, "use")); watch.push(t); }
      }
      var wantCert = !!(iss && iss.jwk && !(iss.chain && iss.chain.length) && iss.req);
      if (wantCert) subs.push(trialTopic(iss.req, "cert"));
      if (!subs.length && !pubs.length) return;
      var r = await trialRelay(subs, pubs, 1500);
      if (!r.reached) return;
      var upd = {};
      for (var w = 0; w < watch.length; w++) {
        var tw = watch[w];
        var L = r.got[trialTopic(tw.h, "use")] || [];
        for (var j = 0; j < L.length; j++) {
          var b = await readUseRecord(tw.code, L[j]);
          if (b) { upd[tw.id] = { usedAt: tw.usedAt || Number(b.at) || now, childPub: tw.childPub || String(b.p || "") }; break; }
        }
      }
      var certPubs = [];
      if (trialIssuerReady()) {
        var ch = await verifyChain(iss.chain, now);
        for (var c = 0; c < watch.length; c++) {
          var tc = watch[c];
          var u = upd[tc.id] || {};
          var cp = tc.childPub || u.childPub;
          if (!cp || tc.certAt || tc.kid !== iss.kid || !ch.ok || ch.depth >= TRIAL_MAX_DEPTH) continue;
          var body = jsonB64({ v: 1, k: cp, d: ch.depth + 1, x: now + 365 * 86400000, n: "" });
          var cert = body + "." + await ecSign(iss.jwk, body);
          certPubs.push({ t: trialTopic(tc.h, "cert"), m: JSON.stringify({ c: [cert].concat(iss.chain) }), id: tc.id });
        }
      }
      if (certPubs.length) {
        var r2 = await trialRelay(null, certPubs, 900);
        if (r2.reached) certPubs.forEach(function (p) { upd[p.id] = Object.assign(upd[p.id] || {}, { certAt: Date.now() }); });
      }
      var newChain = null;
      if (wantCert) {
        var LC = r.got[trialTopic(iss.req, "cert")] || [];
        for (var k = 0; k < LC.length; k++) {
          try {
            var o = JSON.parse(LC[k]);
            var cc = await verifyChain(o.c, now);
            if (cc.ok && cc.pub === iss.pub) { newChain = o.c; break; }
          } catch (eC) {}
        }
      }
      var changed = false;
      ensureTx();
      Object.keys(upd).forEach(function (id) {
        var t2 = state.trials && state.trials[id];
        if (!t2) return;
        Object.keys(upd[id]).forEach(function (f) { if (upd[id][f] && !t2[f]) { t2[f] = upd[id][f]; changed = true; } });
      });
      if (newChain && state.trialIssuer && state.trialIssuer.kid === iss.kid && !(state.trialIssuer.chain && state.trialIssuer.chain.length)) {
        state.trialIssuer.chain = newChain;
        changed = true;
      }
      if (changed) { persist(true); renderTrialList(); }
    } catch (e) {
    } finally {
      trialSyncBusy = false;
    }
  }

  /* Lien d’activation (une fois par cabinet, ouvert par un administrateur) : #vessai=… */
  async function tryTrialActivation() {
    var raw = "";
    try { raw = sessionStorage.getItem(SS_TRIAL_ACT) || ""; } catch (e) {}
    if (!raw || !unlocked || !state) return;
    try { sessionStorage.removeItem(SS_TRIAL_ACT); } catch (e) {}
    if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur du cabinet."); return; }
    try {
      var o = unJsonB64(raw);
      var ch = await verifyChain(o.c, Date.now());
      if (!ch.ok || !o.jwk || pubOfJwk(o.jwk) !== ch.pub) throw new Error("bad");
      ensureTx();
      if (trialIssuerReady()) { toast("Ce cabinet peut déjà offrir des essais."); return; }
      state.trialIssuer = { kid: ch.kid, pub: ch.pub, jwk: { kty: "EC", crv: "P-256", x: o.jwk.x, y: o.jwk.y, d: o.jwk.d }, chain: o.c, at: Date.now() };
      persist(true);
      toast("Ce cabinet peut maintenant offrir des essais.");
    } catch (e2) {
      toast("Lien d’activation non valable.");
    }
  }

  function betaSmsText(code, to, x) {
    return "Salut" + (to ? " " + to : "") + " ! Je te propose d’essayer Vydel, une appli que nous avons créée pour les tournées IDEL. Idéale aussi pour les remplaçants.\n\n"
      + "Ce n’est pas un logiciel de facturation : c’est le complément. La checklist du jour, les passages, le relais entre collègues. Fini les papiers et les messages WhatsApp éparpillés : tout est regroupé dans l’appli (qui est prévu, ce qui est fait, transmissions, messages).\n\n"
      + "Les données sont chiffrées sur le téléphone. Ce n’est pas un dossier médical, juste le passage. Sans le PIN du cabinet, rien n’est lisible.\n\n"
      + "Tu peux envoyer des transmissions même sans connexion — pratique en zone rurale ou dans l’ascenseur.\n\n"
      + "Une fois lancée, elle devient vite indispensable. Voici ton essai de " + BETA_DAYS + " jours :\n\n"
      + "1) Ouvre ce lien : " + inviteAppUrl() + "#ve=" + code + "\n"
      + "2) Crée ton propre cabinet (choisis ton PIN de 6 chiffres).\n\n"
      + "Essai personnel, à démarrer avant le " + formatDateFr(toISODate(new Date(x || (Date.now() + BETA_DAYS * 86400000)))) + " — ne le transfère pas. Si le lien ne s’ouvre pas : ouvre " + inviteAppUrl() + ", touche « J’ai reçu un essai » et colle ce message.\n\n"
      + "Tu joues avec, et tu me dis ce qui coince ou ce qui manque. Merci !\n\n"
      + "© 2026 Orva Labs. Tous droits réservés.";
  }

  function simpleTrialText(to) {
    return "Salut" + (to ? " " + to : "") + " ! Je te propose d’essayer Vydel, une appli pour les tournées IDEL. Idéale aussi pour les remplaçants.\n\n"
      + "Ce n’est pas un logiciel de facturation ni un dossier médical : c’est la checklist du jour, les passages et le relais entre collègues.\n\n"
      + "1) Ouvre ce lien : " + VYDEL_APP_URL + "\n"
      + "2) Touche « Démarrer l’essai de 14 jours » et crée ton propre cabinet (PIN de 6 chiffres).\n\n"
      + "Tu me dis ce qui coince ou ce qui manque. Merci !\n\n"
      + "© 2026 Orva Labs. Tous droits réservés.";
  }

  function showBetaDraft(code, to, x) {
    lastBetaText = betaSmsText(code, to, x);
    var prev = $("beta-preview");
    if (prev) {
      prev.hidden = false;
      prev.textContent = lastBetaText;
    }
    if ($("beta-actions")) $("beta-actions").hidden = false;
  }

  function copyBetaText() {
    if (!lastBetaText) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lastBetaText).then(function () {
        toast("Message copié — envoie-le tel quel.");
      }).catch(function () { toast("Copie impossible."); });
    } else toast("Copie impossible.");
  }

  function shareBetaText() {
    if (!lastBetaText) return;
    if (navigator.share) {
      navigator.share({ title: "Vydel — essai de 14 jours", text: lastBetaText }).catch(function () {});
      return;
    }
    copyBetaText();
  }

  function trialError(msg) {
    var e = $("trial-error");
    if (!e) { if (msg) toast(msg); return; }
    e.hidden = !msg;
    e.textContent = msg || "";
  }

  async function generateBetaForDev() {
    trialError("");
    if (!isAdmin() || isKicked()) {
      toast("Réservé aux administrateurs du cabinet.");
      return;
    }
    var to = String(($("trial-to") && $("trial-to").value) || "").trim().slice(0, 24);
    if (!to) { trialError("Indiquez le prénom de l’IDEL invitée."); return; }
    /* 1.99.8 : plus de lien d’activation par cabinet — l’invitation est fabriquée par le serveur des essais. */
    if (true) {
      var link;
      try { link = await essaiInvite(to); } catch (eI) { trialError("Impossible de préparer l’invitation. Vérifiez la connexion et réessayez."); return; }
      lastBetaText = essaiInviteText(link);
      if ($("beta-preview")) { $("beta-preview").hidden = false; $("beta-preview").textContent = lastBetaText; }
      if ($("beta-actions")) $("beta-actions").hidden = false;
      if ($("trial-to")) $("trial-to").value = "";
      renderTrialList();
      toast("Invitation prête à envoyer.");
      return;
    }
    if (false) {
      trialError(state.trialIssuer && state.trialIssuer.req
        ? "Ce cabinet pourra offrir des essais dès que la personne qui vous a invitée se reconnecte."
        : "Ce cabinet n’est pas encore activé pour offrir des essais.");
      trialSync();
      return;
    }
    var k;
    try { k = await issueTrial(to); } catch (e) { trialError("Impossible de préparer l’essai. Réessayez."); return; }
    showBetaDraft(k.code, to, k.x);
    if ($("trial-to")) $("trial-to").value = "";
    renderTrialList();
    toast("Essai prêt à envoyer.");
  }

  function canCreateCabinet() {
    return true; /* vydel-app : création de cabinet libre (essai de 14 jours) */
  }

  function openBetaMintModal() {
    if (!isAdmin() || isKicked()) {
      toast("Réservé aux administrateurs du cabinet.");
      return;
    }
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("beta-preview")) { $("beta-preview").hidden = true; $("beta-preview").textContent = ""; }
    if ($("beta-actions")) $("beta-actions").hidden = true;
    trialError("");
    lastBetaText = "";
    if ($("essai-link")) $("essai-link").textContent = ESSAI_LINK;
    if ($("btn-essai-share")) $("btn-essai-share").hidden = !navigator.share;
    renderTrialList();
    if ($("modal-beta")) $("modal-beta").hidden = false;
    trialSync();
  }

  
  /* Récupération administratrice : un membre déjà dans le cabinet (remplaçante validée,
     même bloquée par l’ancien « Accès retiré » seatLocked, ou Développeur) peut générer
     une invitation nominative pour l’administratrice déjà membre. Elle la colle dans
     « J’ai déjà un cabinet » avec son prénom et son PIN : aucun code de récupération,
     aucun nouveau cabinet, abonnement existant inchangé. Un accès réellement retiré
     (blocked.on) ne peut pas l’utiliser. */
  function adminRecoveryName() {
    var me = foldName(localDisplayName()), hit = "";
    ((state && state.roster) || []).forEach(function (r) {
      if (!hit && r && r.name && r.role === "admin" && foldName(r.name) !== me) hit = String(r.name).trim().slice(0, 24);
    });
    return hit;
  }
  function canAdminRecoveryInvite() {
    var me = localDisplayName();
    return !!(unlocked && secu && sessionPin && me && !isBlockedName(me) && adminRecoveryName() &&
      (seatLocked() || validatedRoleAccess(me) || isDevPhone()));
  }
  function canTransferToApp() { var me=localDisplayName(); return !!(unlocked && secu && sessionPin && me && !isStandalone() && !isBlockedName(me)); }
  async function createTransferInvite() {
    if (!canTransferToApp()) { toast("Disponible depuis le navigateur, une fois connecté au cabinet."); return; }
    var me = localDisplayName(); ensureTx(); var token = randomInvite();
    state.invites.push({ code: token, createdAt: nowMs(), usedAt: null, v: 2, label: me, recovery: 1, transfer: 1 });
    await persist(true);
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-admin-recovery")) $("modal-admin-recovery").hidden = false;
    showInviteDraft(token, me); fanoutRetained();
    toast("Lien de transfert prêt : envoyez-le-vous, puis ouvrez-le depuis l’icône Vydel installée.");
  }
  async function createAdminRecoveryInvite() {
    if (!canAdminRecoveryInvite()) { toast("Récupération réservée à un membre déjà dans ce cabinet."); return; }
    var admin = adminRecoveryName();
    ensureTx();
    var token = randomInvite();
    state.invites.push({ code: token, createdAt: nowMs(), usedAt: null, v: 2, label: admin, recovery: 1 });
    await persist(true);
    if ($("modal-kicked")) $("modal-kicked").hidden = true;
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-admin-recovery")) $("modal-admin-recovery").hidden = false;
    showInviteDraft(token, admin);
    fanoutRetained();
    toast("Invitation de récupération prête pour " + admin + ".");
  }

async function createInvite() {

    if (!isAdmin() || isKicked()) {
      toast("Seul un administrateur peut inviter.");
      return;
    }
    if (seatPlanOn() && rosterCount("admin") >= 2 && rosterCount("collab") >= 3) {
      toast("Cabinet complet : 2 administrateurs et 3 collaborateurs.");
      return;
    }
    /* 1.99.8 : 2 remplaçants au plus par cabinet (invitations en attente + remplaçants qui ont rejoint et ne sont pas retirés) */
    var invRole = $("invite-role") && $("invite-role").value === "assoc" ? "assoc" : "remp";
    if (invRole === "remp" && rempSeatsUsed() >= REMP_MAX) {
      var em = "Limite atteinte : 2 remplaçants actifs ou invitations en attente au plus par cabinet. Pour en inviter un autre, annulez une invitation en attente ou retirez un remplaçant actif dans « Personnes du cabinet ».";
      if ($("invite-error")) { $("invite-error").hidden = false; $("invite-error").textContent = em; }
      toast(em);
      return;
    }
    if ($("invite-error")) $("invite-error").hidden = true;
    ensureTx();
    var token = randomInvite();
    var label = String(($("invite-for") && $("invite-for").value) || "").replace(/\s+/g, " ").trim().slice(0, 24);
    var rec = { code: token, createdAt: nowMs(), usedAt: null, v: 2 };
    if (label) rec.label = label;
    if (invRole === "assoc") rec.role = "assoc"; /* 1.99.12 : invitation d’associé (hors limite des remplaçants) */
    state.invites.push(rec);
    if ($("invite-for")) $("invite-for").value = "";
    await persist(true);
    showInviteDraft(token);
    renderInviteList();
    fanoutRetained();
    toast("Invitation prête à envoyer" + (label ? " pour " + label : "") + ".");
  }

  /* Codes d’avant la 1.91 : de 1.30 à 1.90, chaque appui sur « Ajouter un membre » créait un code tout seul,
     jamais marqué utilisé (le code n’était qu’un texte, on rejoignait avec le PIN). Ils restent dans l’état du
     cabinet mais ne sont pas de vraies invitations : ni « en attente », ni acceptés pour rejoindre.
     Une invitation 1.91 porte v:2 ; repli sur la date (les téléphones 1.90 effacent v en fusionnant). */
  var INVITE_V2_SINCE = Date.UTC(2026, 10, 23, 5, 0, 0); /* publication 1.91 : 23/11/2026 vers 7h10 (Paris) */
  function isLegacyInvite(inv) {
    if (!inv) return true;
    if (inv.v === 2 || inv.label || inv.lastSentAt) return false;
    return !((inv.createdAt || 0) >= INVITE_V2_SINCE);
  }
  /* Ancien code purgeable : jamais utilisé (1.90 ne marquait jamais « utilisé »). Les codes utilisés restent. */
  function isGhostInvite(inv) {
    return !!inv && isLegacyInvite(inv) && !inv.usedAt;
  }
  /* Purge à l’ouverture (tout téléphone 1.91) : retire les anciens codes de l’état du cabinet.
     Ils ne reviennent pas : mergeInvites les écarte aussi à chaque fusion (y compris venant d’un téléphone 1.90). */
  function purgeGhostInvites() {
    if (!state || !state.invites || !state.invites.length) return 0;
    var before = state.invites.length;
    state.invites = state.invites.filter(function (x) { return !isGhostInvite(x); });
    var n = before - state.invites.length;
    if (n && unlocked && key && meta) persist(true);
    return n;
  }
  /* Invitation valable 48 heures. Une invitation créée sous l’ancien délai de 10 minutes et
     auto-expirée est réactivée avec le même code, sans renvoi, dès qu’un administrateur ouvre
     cette version ; le même code court est redéposé sur le relais. Après 48 heures, annulation
     dans l’état partagé (revokedAt + expAt). Administrateur seulement, aucune donnée patient. */
  var invite48Repairing = {};
  var invite48RetryAt = {};
  function expireStaleInvites() {
    if (!state || !state.invites || !state.invites.length || !unlocked || !key || !meta) return 0;
    try { if (!isAdmin() || isKicked()) return 0; } catch (eA) { return 0; }
    var now = nowMs(), n = 0;
    state.invites.forEach(function (x) {
      if (!x || !x.code || x.usedAt || isLegacyInvite(x)) return;
      var t = inviteLinkAt(x);
      var within48 = t > 0 && (now - t) <= INV_LIVE_MS + INV_SKEW_MS;
      var autoExpired = !!(x.expAt && x.revokedAt && x.revokedAt <= x.expAt && !x.reinvAt && !x.hidAt);
      if (within48 && (autoExpired || !x.revokedAt)) {
        /* Invitation créée sous l’ancien délai de 10 minutes : même code, aucun renvoi.
           On la réactive dans l’état partagé et on redépose silencieusement le même code
           court sur le relais (son dépôt de 10 minutes a pu expirer), pour 48 h.
           sc48At n’est posé qu’APRÈS confirmation du redépôt : si l’appli se ferme ou si
           le relais refuse (ancien dépôt pas encore expiré), on réessaie à la réouverture
           puis toutes les 30 s, au lieu de croire le code réparé. */
        if (autoExpired) { delete x.revokedAt; delete x.expAt; n++; }
        var code = normInviteCode(x.code);
        if (code && !x.sc48At && secu && sessionPin && !invite48Repairing[code] && now >= (invite48RetryAt[code] || 0)) {
          invite48Repairing[code] = 1;
          makeInviteLink(code).then(function (link) {
            if (invShortByLink[link] !== code) throw new Error("sc");
            delete invite48Repairing[code];
            delete invite48RetryAt[code];
            (state.invites || []).forEach(function (y) {
              if (y && normInviteCode(y.code) === code && !y.usedAt) { y.live48At = Date.now(); y.sc48At = Date.now(); }
            });
            persist(true);
          }).catch(function () {
            delete invite48Repairing[code];
            invite48RetryAt[code] = Date.now() + 30000;
          });
        }
        return;
      }
      if (x.revokedAt) return;
      if (within48) return;
      x.revokedAt = t > 0 ? Math.min(now, t + INV_LIVE_MS) : now;
      x.expAt = x.revokedAt;
      n++;
    });
    if (n) persist(true);
    return n;
  }
  /* NOTE-LAETITIA : invitation que l’administrateur peut retirer de l’historique (elle ne compte déjà plus). */
  function inviteHideable(inv) {
    if (!inv || !inv.code || inv.hidAt || isGhostInvite(inv)) return false;
    if (!inv.usedAt && !inv.revokedAt && !isInviteExpired(inv)) return false; /* en attente : « Révoquer » */
    if (!inv.usedAt) return true;
    var who = String(inv.usedBy || ""), rw = who ? roleOf(who) : null;
    if (inv.revokedAt) return true; /* place déjà libérée */
    if (rw && rw.role === "remp" && rw.st === "no") return true; /* remplaçant refusé */
    if (who && isBlockedName(who)) return true; /* personne retirée */
    return false; /* remplaçant actif, arrivée en attente, associé : jamais retiré d’ici */
  }
  function hideInvite(code) {
    if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur."); return; }
    code = String(code || "").trim().toUpperCase();
    ensureTx();
    var now = Date.now(), n = 0;
    (state.invites || []).forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code && inviteHideable(x)) {
        if (!x.usedAt && !x.revokedAt) { x.revokedAt = now; x.expAt = now; }
        x.hidAt = now; n++;
      }
    });
    if (!n) return;
    persist(true);
    renderInviteList();
    toast("Invitation retirée de la liste.");
  }
  function addHideBtn(card, inv) {
    var acts = card.querySelector(".invite-acts");
    if (!acts) { acts = document.createElement("div"); acts.className = "invite-acts"; card.appendChild(acts); }
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost invite-hide";
    b.textContent = "Retirer de la liste";
    b.setAttribute("aria-label", "Retirer l’invitation " + inv.code + " de la liste");
    b.addEventListener("click", function () {
      askConfirm(
        "Retirer cette invitation de la liste ?",
        "L’invitation " + inv.code + (inv.label ? " (" + inv.label + ")" : "") + " ne permet plus de rejoindre le cabinet. Elle ne compte plus dans la limite de 2 remplaçants. Cela ne retire l’accès à personne et ne touche à aucun patient.",
        function () { hideInvite(inv.code); }
      );
    });
    acts.appendChild(b);
  }

  /* 1.99.8 : « Inviter un remplaçant » — 2 places par cabinet. Une place est prise par :
     - une invitation en attente (créée, ni utilisée, ni révoquée) ;
     - une invitation utilisée par une personne qui n’a pas été retirée (et qui n’est pas administrateur).
     Une place se libère quand l’invitation en attente est révoquée (annulation) ou quand la personne est retirée.
     1.99.49 : un remplaçant refusé (« Refuser », st « no ») ne prend plus de place ; l’administrateur peut aussi
     « Libérer la place » d’une invitation utilisée dans l’historique (elle est marquée révoquée, l’accès de personne ne change). */
  var REMP_MAX = 2;
  /* 1.99.128-app : compter des personnes distinctes, jamais des lignes d’historique.
     Validation (activeOnly) : seuls les remplaçants réellement actifs comptent, plus les anciennes
     arrivées identifiées sans entrée de rôle. Refusés, en attente, expirés, révoqués, retirés,
     masqués, doublons et invitations utilisées inconnues ne bloquent jamais une validation.
     Invitation : actifs + arrivées en attente + invitations encore valables, dédupliqués. */
  function rempSeatsUsed(exceptName, activeOnly) {
    ensureTx();
    var counted = {}, ex = exceptName ? foldName(exceptName) : "";
    function add(name) {
      var k = foldName(name || "");
      if (!k || k === ex || counted[k] || isBlockedName(name) || rosterRole(name) === "admin") return;
      counted[k] = 1;
    }
    Object.keys(state.roles || {}).forEach(function (k) {
      var r = state.roles[k];
      if (!r || !r.name || r.role !== "remp") return;
      if (r.st === "ok" || (!activeOnly && r.st === "wait")) add(r.name);
    });
    (state.invites || []).forEach(function (inv) {
      if (!inv || !inv.code || inv.hidAt || inv.revokedAt || isLegacyInvite(inv) || inv.role === "assoc") return;
      if (inv.usedAt) {
        var who = String(inv.usedBy || "");
        if (!who) return; /* historique inconnu : aucune personne active identifiable */
        var rw = roleOf(who);
        if (rw) return; /* le rôle fait foi : actif/en attente déjà compté, refusé/associé libre */
        add(who); /* ancienne arrivée identifiée sans entrée de rôle */
        return;
      }
      if (activeOnly || isInviteExpired(inv)) return;
      var label = String(inv.label || "").trim();
      if (label) {
        var rl = roleOf(label);
        if (rl && (rl.role === "assoc" || rl.st === "no")) return;
        add(label);
      } else {
        counted["invite:" + String(inv.code).toUpperCase()] = 1;
      }
    });
    return Object.keys(counted).length;
  }
  /* 1.99.49 : invitation utilisée qui prend encore une place et que l’administrateur peut libérer dans l’historique
     (personne inconnue ou pas encore validée ; un remplaçant validé se retire dans « Personnes du cabinet »). */
  function inviteSeatFreeable(inv) {
    return false; /* 1.99.128-app : l’historique ne prend plus de place, rien à libérer */
    if (!inv || !inv.code || !inv.usedAt || inv.revokedAt || isLegacyInvite(inv) || inv.role === "assoc") return false;
    var who = String(inv.usedBy || "");
    var rw = who ? roleOf(who) : null;
    if (rw && (rw.role === "assoc" || rw.st === "no" || (rw.role === "remp" && rw.st === "ok"))) return false;
    if (who && (isBlockedName(who) || rosterRole(who) === "admin")) return false;
    return true;
  }
  function freeInviteSeat(code) {
    if (!isAdmin() || isKicked()) { toast("Réservé à un administrateur."); return; }
    code = normInviteCode(code);
    ensureTx();
    var now = Date.now(), n = 0;
    state.invites.forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code && x.usedAt && !x.revokedAt) { x.revokedAt = now; n++; }
    });
    if (!n) return;
    persist(true);
    renderInviteList();
    try { renderStaff(); } catch (eS) {}
    toast("Place libérée.");
  }
  function renderRempCount() {
    var el = $("remp-count");
    if (!el || !state) return;
    var n = Math.min(rempSeatsUsed(), REMP_MAX);
    el.textContent = "Remplaçants : " + n + " sur " + REMP_MAX + " (invitations en attente comprises).";
  }

  function liveInvites() {
    ensureTx();
    return (state.invites || []).filter(function (inv) {
      return inv && inv.code && !inv.usedAt && !inv.revokedAt && !isLegacyInvite(inv) && !isInviteExpired(inv);
    }).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
  }

  function pastInvites() {
    ensureTx();
    return (state.invites || []).filter(function (inv) {
      return inv && inv.code && (inv.usedAt || inv.revokedAt || isInviteExpired(inv)) && !isGhostInvite(inv) && !inv.hidAt; /* NOTE-LAETITIA : expirée = historique tout de suite */
    }).sort(function (a, b) { return inviteEndAt(b) - inviteEndAt(a); });
  }

  function revokeInvite(code) {
    if (!isAdmin() || isKicked()) return;
    code = normInviteCode(code);
    ensureTx();
    var now = Date.now();
    state.invites.forEach(function (x) {
      if (x && String(x.code || "").toUpperCase() === code && !x.usedAt && !x.revokedAt) x.revokedAt = now;
    });
    persist(true);
    renderInviteList();
    toast("Invitation " + code + " révoquée.");
  }

  function inviteDateLabel(t) {
    try {
      if (!t || !isFinite(Number(t))) return "date inconnue";
      var d = new Date(Number(t));
      if (isNaN(d.getTime())) return "date inconnue";
      return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) + " à " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  function inviteCard(inv, past) {
    var card = document.createElement("div");
    card.className = "invite-card" + (past ? " invite-card-past" : "");
    var head = document.createElement("div");
    head.className = "invite-card-head";
    var who = document.createElement("strong");
    who.className = "invite-who" + (inv.label ? "" : " invite-who-none");
    who.textContent = (inv.label || "Sans nom") + (inv.role === "assoc" ? " · associé(e)" : "");
    var st = document.createElement("span");
    var expired = isInviteExpired(inv);
    st.className = "invite-state " + (inv.usedAt ? "is-used" : inv.revokedAt ? "is-revoked" : expired ? "is-revoked" : "is-wait");
    st.textContent = inv.usedAt ? "Utilisée le " + inviteDateLabel(inv.usedAt) : inv.revokedAt ? (inv.reinvAt ? "Expirée, réinvitée" : inv.expAt ? "Expirée, place libérée" : "Révoquée") : expired ? "Expirée, place libérée" : "En attente · " + inviteLeftLabel(inv);
    if (!inv.usedAt && !inv.revokedAt && !expired) { st.setAttribute("data-inv-code", inv.code); st.classList.add("invite-left"); }
    head.appendChild(who);
    head.appendChild(st);
    var code = document.createElement("p");
    code.className = "invite-code";
    code.textContent = inv.code;
    var meta = document.createElement("p");
    meta.className = "invite-meta";
    var bits = ["Créée le " + inviteDateLabel(inv.createdAt)];
    if (inv.lastSentAt) bits.push("dernier envoi le " + inviteDateLabel(inv.lastSentAt));
    if (inv.usedAt && inv.usedBy) bits.push("par " + inv.usedBy);
    if (inv.revokedAt) bits.push((inv.usedAt ? "place libérée le " : inv.expAt && !inv.reinvAt ? "expirée le " : "révoquée le ") + inviteDateLabel(inv.revokedAt));
    meta.textContent = bits.join(" · ");
    card.appendChild(head);
    card.appendChild(code);
    card.appendChild(meta);
    if (!inv.usedAt && (expired || (inv.revokedAt && inv.expAt && !inv.reinvAt))) {
      card.classList.add("invite-card-expired"); onbExpiredActs(card, inv); /* NOTE-LAETITIA : expirée = dans l’historique, avec « Réinviter » */
    } else if (!past) {
      onbInviteSteps(card, inv);
      var acts = document.createElement("div");
      acts.className = "invite-acts";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary";
      btn.textContent = "Renvoyer";
      btn.addEventListener("click", function () { openInviteResend(inv.code); });
      var rev = document.createElement("button");
      rev.type = "button";
      rev.className = "btn btn-ghost invite-revoke";
      rev.textContent = "Révoquer";
      rev.setAttribute("aria-label", "Révoquer l’invitation " + inv.code);
      rev.addEventListener("click", function () {
        askConfirm(
          "Révoquer l’invitation ?",
          "Le lien " + inv.code + (inv.label ? " (" + inv.label + ")" : "") + " ne permettra plus de rejoindre le cabinet.",
          function () { revokeInvite(inv.code); }
        );
      });
      acts.appendChild(btn);
      acts.appendChild(rev);
      card.appendChild(acts);
    } else if (isAdmin() && !isKicked() && inviteSeatFreeable(inv)) {
      var acts2 = document.createElement("div");
      acts2.className = "invite-acts";
      var free = document.createElement("button");
      free.type = "button";
      free.className = "btn btn-ghost invite-revoke invite-free";
      free.textContent = "Libérer la place";
      free.setAttribute("aria-label", "Libérer la place de l’invitation " + inv.code);
      free.addEventListener("click", function () {
        askConfirm(
          "Libérer la place ?",
          "L’invitation " + inv.code + (inv.usedBy ? " (utilisée par " + inv.usedBy + ")" : "") + " ne comptera plus dans la limite de 2 remplaçants. Cela ne retire l’accès à personne : pour cela, utilisez « Retirer » dans « Personnes du cabinet ».",
          function () { freeInviteSeat(inv.code); }
        );
      });
      acts2.appendChild(free);
      card.appendChild(acts2);
    }
    if (past && isAdmin() && !isKicked() && inviteHideable(inv)) addHideBtn(card, inv); /* NOTE-LAETITIA */
    if (past && inv.usedAt && inv.usedBy) onbErrLink(card, inv.usedBy);
    return card;
  }

  var inviteHistOpen = false;

  function renderInviteList() {
    try { renderRempCount(); } catch (eR) {}
    var box = $("invite-list");
    if (!box) return;
    box.innerHTML = "";
    var list = liveInvites();
    if (!list.length) {
      var empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = "Aucune invitation en attente.";
      box.appendChild(empty);
    }
    list.forEach(function (inv) { box.appendChild(inviteCard(inv, false)); });
    var ttlFoot = document.createElement("p");
    ttlFoot.className = "hint invite-ttl-foot";
    ttlFoot.textContent = "Une invitation non utilisée s’annule toute seule 48 heures après son envoi, et ne compte plus dans la limite de 2 remplaçants. Les invitations expirées passent dans l’historique : la liste reste courte.";
    box.appendChild(ttlFoot);
    var past = pastInvites().slice(0, 15);
    if (past.length) {
      var det = document.createElement("details");
      det.className = "invite-hist";
      det.open = inviteHistOpen;
      det.addEventListener("toggle", function () { inviteHistOpen = det.open; });
      var sum = document.createElement("summary");
      sum.textContent = "Historique (" + past.length + ")";
      det.appendChild(sum);
      past.forEach(function (inv) { det.appendChild(inviteCard(inv, true)); });
      box.appendChild(det);
    }
  }

  /* Renvoyer : confirmation dans l’appli avant de partager (le lien est préparé pendant ce temps). */
  var resendCode = "";
  var resendReady = null;

  function openInviteResend(code) {
    ensureTx();
    var inv = (state.invites || []).filter(function (x) { return x && x.code === code; })[0];
    if (!inv) return;
    resendCode = code;
    resendReady = showInviteDraft(code);
    $("resend-text").textContent = "Renvoyer l’invitation " + code + " à " + (inv.label || "personne non indiquée") + " ?";
    $("resend-meta").textContent = "Créée le " + inviteDateLabel(inv.createdAt) + ", " +
      (inv.lastSentAt ? "dernier envoi le " + inviteDateLabel(inv.lastSentAt) : "jamais envoyée depuis l’appli") + ".";
    $("modal-invite-resend").hidden = false;
  }

  if ($("btn-resend-yes")) $("btn-resend-yes").addEventListener("click", function () {
    $("modal-invite-resend").hidden = true;
    var code = resendCode;
    if (inviteLinkReady && lastInviteCode === code) { shareInviteText(); return; }
    (resendReady || Promise.resolve()).then(function () {
      if (lastInviteCode === code) shareInviteText();
    });
  });
  if ($("btn-resend-no")) $("btn-resend-no").addEventListener("click", function () {
    $("modal-invite-resend").hidden = true;
  });

  function openStaffModal(create) {
    if (!isAdmin() || isKicked()) return;
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("seat-add")) $("seat-add").hidden = !seatPlanOn();
    if ($("staff-hint")) {
      $("staff-hint").textContent = seatPlanOn()
        ? "2 administrateurs et 3 collaborateurs maximum. Seul un administrateur peut ajouter ou retirer. Le prénom ajouté doit être celui saisi dans l’appli. Le PIN se donne en personne."
        : "Retirer cache la tournée à cette personne. Pour un stagiaire, changez aussi le PIN.";
    }
    renderInviteList();
    renderStaff();
    renderRempCount();
    if ($("invite-error")) $("invite-error").hidden = true;
    if ($("modal-staff")) $("modal-staff").hidden = false;
    /* Plus de création automatique : l’admin indique d’abord « Pour qui ? », puis « Créer une invitation ». */
    if (create && $("invite-for")) setTimeout(function () { try { $("invite-for").focus(); } catch (eF) {} }, 150);
  }

  if ($("btn-seat-add")) $("btn-seat-add").addEventListener("click", function () {
    addSeatPerson($("seat-name") ? $("seat-name").value : "", $("seat-role") ? $("seat-role").value : "collab");
    if ($("seat-name")) $("seat-name").value = "";
  });
  if ($("btn-invite")) $("btn-invite").addEventListener("click", function () { createInvite(); });
  if ($("btn-invite-copy")) $("btn-invite-copy").addEventListener("click", copyInviteText);
  if ($("btn-invite-share")) $("btn-invite-share").addEventListener("click", shareInviteText);
  if ($("btn-invite-whatsapp")) $("btn-invite-whatsapp").addEventListener("click", function () { sendInviteDirect("whatsapp"); });
  if ($("btn-invite-sms")) $("btn-invite-sms").addEventListener("click", function () { sendInviteDirect("sms"); });
  if ($("btn-invite-mail")) $("btn-invite-mail").addEventListener("click", function () { sendInviteDirect("mail"); });
  if ($("btn-beta-mint")) $("btn-beta-mint").addEventListener("click", openBetaMintModal);
  if ($("btn-beta-gen")) $("btn-beta-gen").addEventListener("click", function () { generateBetaForDev(); });
  if ($("btn-beta-copy")) $("btn-beta-copy").addEventListener("click", copyBetaText);
  if ($("btn-beta-share")) $("btn-beta-share").addEventListener("click", shareBetaText);
  if ($("btn-close-beta")) $("btn-close-beta").addEventListener("click", function () {
    if ($("modal-beta")) $("modal-beta").hidden = true;
  });
  if ($("btn-beta-enter")) $("btn-beta-enter").addEventListener("click", function () {
    essaiShowScreen(); return;
    if ($("beta-error")) $("beta-error").hidden = true;
    if ($("beta-key-input")) $("beta-key-input").value = "";
    showScreen("screen-beta");
    setTimeout(function () {
      try { $("beta-key-input").focus(); } catch (e) {}
    }, 80);
  });
  if ($("btn-beta-back")) $("btn-beta-back").addEventListener("click", function () {
    showScreen("screen-welcome");
  });
  async function submitBetaKey() {
    var err = $("beta-error");
    var inp = $("beta-key-input");
    var raw = inp ? inp.value : "";
    var go = $("btn-beta-go");
    if (go && go.disabled) return;
    if (err) { err.hidden = false; err.textContent = "Vérification…"; }
    if (go) go.disabled = true;
    var res;
    try {
      res = await parseAndVerifyBeta(raw);
      if (res.ok) {
        var chk = await trialRelayCheck(res);
        if (!chk.ok) res = chk;
      }
    } finally {
      if (go) go.disabled = false;
    }
    if (!res.ok) {
      if (err) { err.hidden = false; err.textContent = res.err; }
      return;
    }
    if (err) err.hidden = true;
    pendingTrialRes = res;
    setBetaSession(res.id, res.code);
    toast("Essai valable : choisis ton PIN pour créer ton cabinet.");
    pinFirst = "";
    openPin("setup", "Choisissez un PIN", "6 chiffres — ton cabinet.");
  }
  if ($("btn-beta-go")) $("btn-beta-go").addEventListener("click", function () { submitBetaKey(); });
  if ($("beta-key-input")) $("beta-key-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); submitBetaKey(); }
  });
  if ($("btn-invite-menu")) $("btn-invite-menu").addEventListener("click", function () {
    openStaffModal(true);
  });
  $("btn-change-pin").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    if (!isAdmin()) {
      toast("Seul un administrateur peut changer le PIN.");
      return;
    }
    openPin("change-old", "PIN actuel", "Saisissez le PIN actuel.");
  });

  if ($("btn-new-day")) $("btn-new-day").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    askConfirm(
      "Attention",
      "Nouvelle journée décoche TOUS les patients marqués Fait aujourd’hui, sur tous les téléphones. Les fiches restent. Continuer ?",
      function () {
        var day = todayISO();
        var t = Date.now();
        Object.keys(state.done).forEach(function (id) {
          if (state.done[id] && state.done[id].d === day) {
            rememberFait(id, true);
            state.done[id] = { d: null, t: t };
          }
        });
        lastFait = [];
        render();
        persist(false);
        syncWatchToIdb();
        refreshPlanFaitIfOpen(day);
      }
    );
  });

  $("btn-retry-share").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    startShare();
  });

  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || "")); };
      r.onerror = function () { reject(r.error || new Error("read")); };
      r.readAsText(file);
    });
  }

  function isBackupEnvelope(obj) {
    if (!obj || typeof obj !== "object") return false;
    if (!obj.salt || !obj.iv || !obj.ct) return false;
    if (obj.kind && obj.kind !== "tournee-backup") return false;
    return obj.kind === "tournee-backup" || !obj.kind;
  }


  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function joursLabel(p) {
    var rot = rotationOf(p);
    if (rot) return "Tous les " + rot.n + " jours à partir du " + formatDateFr(rot.start);
    var jours = (p && p.jours) || [];
    if (!jours.length) return "Tous les jours";
    var names = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
    return jours.map(function (d) { return names[d] || ""; }).filter(Boolean).join(", ");
  }

  function downloadOwnData() {
    if (!isAdmin() || isKicked()) {
      toast("Seul un administrateur peut télécharger.");
      return;
    }
    if (!unlocked || !state) {
      toast("Déverrouillez d’abord.");
      return;
    }
    ensureTx();
    var day = todayISO();
    var patients = (state.patients || []).filter(function (p) { return p && !p.example; });
    patients.sort(function (a, b) { return displayName(a).localeCompare(displayName(b), "fr"); });
    var parts = [];
    parts.push("<!doctype html><html lang=\"fr\"><meta charset=\"utf-8\"><title>Vydel — données du cabinet</title>");
    parts.push("<style>body{font:16px/1.45 -apple-system,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#1c2424}h1{font-size:22px}h2{font-size:18px;margin-top:28px}article{border:1px solid #ddd;border-radius:12px;padding:12px 14px;margin:10px 0}img{max-width:100%;border-radius:8px;margin-top:8px}.muted{color:#5c6b6b;font-size:14px}</style>");
    parts.push("<h1>Vydel — données du cabinet</h1>");
    parts.push("<p class=\"muted\">Export du " + escHtml(day) + ". À garder sur cet ordinateur. Pas envoyé à Orva Labs.</p>");
    parts.push("<h2>Patients (" + patients.length + ")</h2>");
    patients.forEach(function (p) {
      parts.push("<article><h3>" + escHtml(displayName(p)) + "</h3>");
      if (p.tel) parts.push("<p>Portable " + escHtml(p.tel) + "</p>");
      if (p.telFixe) parts.push("<p>Fixe " + escHtml(p.telFixe) + "</p>");
      if (p.adresse) parts.push("<p>" + escHtml(p.adresse) + "</p>");
      parts.push("<p>" + escHtml(joursLabel(p)) + "</p>");
      if (p.ordoExp) parts.push("<p>Fin d’ordonnance " + escHtml(ordoCatLabel(ordoCatOf(p.ordoCat))) + " : " + escHtml(p.ordoExp) + "</p>");
      if (p.ordoExp2) parts.push("<p>Fin d’ordonnance " + escHtml(ordoCatLabel(ordoCatOf(p.ordoCat2))) + " : " + escHtml(p.ordoExp2) + "</p>");
      if (p.medecin || p.medecinTel) parts.push("<p>Médecin : " + escHtml(p.medecin || "") + (p.medecinTel ? " · " + escHtml(p.medecinTel) : "") + "</p>");
      if (p.remarques) parts.push("<p>" + escHtml(p.remarques) + "</p>");
      parts.push("</article>");
    });
    parts.push("<h2>Passages faits</h2>");
    var days = Object.keys(state.history || {}).sort().reverse();
    if (!days.length) parts.push("<p class=\"muted\">Aucun passage enregistré.</p>");
    days.forEach(function (d) {
      var fait = (state.history[d] && state.history[d].fait) || {};
      var lines = [];
      Object.keys(fait).forEach(function (id) {
        var rec = fait[id];
        if (!rec || !rec.done) return;
        lines.push(escHtml(rec.name || "Patient") + (rec.by ? " · " + escHtml(rec.by) : ""));
      });
      if (!lines.length) return;
      parts.push("<article><h3>" + escHtml(d) + "</h3><p>" + lines.join("<br>") + "</p></article>");
    });
    parts.push("<h2>Transmissions</h2>");
    var txDays = Object.keys(state.transmissions || {}).sort().reverse();
    var anyTx = false;
    txDays.forEach(function (d) {
      var rec = state.transmissions[d];
      var items = (rec && rec.items) || [];
      if (!items.length) return;
      anyTx = true;
      parts.push("<article><h3>" + escHtml(d) + "</h3>");
      items.forEach(function (it) {
        if (!it) return;
        var who = it.from ? escHtml(it.from) + " · " : "";
        var pat = it.patientName ? escHtml(it.patientName) + " — " : "";
        parts.push("<p>" + who + pat + escHtml(it.text || "") + "</p>");
      });
      parts.push("</article>");
    });
    if (!anyTx) parts.push("<p class=\"muted\">Aucune transmission.</p>");
    parts.push("<p class=\"muted\">© 2026 Orva Labs. Archive du cabinet, pour lui seul.</p>");
    var blob = new Blob([parts.join("")], { type: "text/html;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "vydel-donnees-" + day + ".html";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1200);
    toast("Données téléchargées. Ouvre le fichier sur Mac ou PC.");
  }

  async function backupNow() {
    if (!unlocked || !key || !meta || !meta.salt) {
      toast("Déverrouillez d’abord.");
      return;
    }
    try {
      if (!sessionPin) { toast("Déverrouillez d’abord."); return; }
      /* Sauvegarde : PBKDF2 600 000 tours, sel frais, nombre de tours écrit dans le fichier. */
      var bSalt = crypto.getRandomValues(new Uint8Array(16));
      var env = await encryptState(state, await deriveKey(sessionPin, bSalt, 600000), bSalt);
      var file = {
        kind: "tournee-backup",
        ver: 2,
        n: 600000,
        salt: env.salt,
        iv: env.iv,
        ct: env.ct
      };
      var blob = new Blob([JSON.stringify(file)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "tournee-" + todayISO() + ".tournee";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 800);
      toast("Sauvegarde enregistrée. Gardez-la au chaud.");
    } catch (e) {
      toast("Sauvegarde impossible.");
    }
  }

  async function restoreFromFile(file) {
    if (!sessionPin) {
      toast("Déverrouillez d’abord.");
      return;
    }
    try {
      var obj = JSON.parse(await readFileText(file));
      if (!isBackupEnvelope(obj)) throw new Error("kind");
      var bIters = Number(obj.n) || 100000; /* anciennes sauvegardes (ver 1) : 100 000 tours */
      if (bIters < 100000 || bIters > 2000000) throw new Error("iters");
      var aes = await deriveKey(sessionPin, unb64(obj.salt), bIters);
      var imported = await decryptEnvelope(obj, aes);
      if (!imported || typeof imported !== "object") throw new Error("empty");
      state = mergeState(state, imported);
      ensureTx();
      lastFait = faitTodayIds();
      lastFaitReady = true;
      lastTxMap = txStampMap();
      lastTxReady = true;
      await persist(true);
      render();
      renderTransmissions();
      if (currentTab === "messages") renderMessages();
      syncWatchToIdb();
      toast("Restauration OK.");
    } catch (e) {
      toast("Sauvegarde illisible. Même PIN ?");
    }
  }

  if ($("btn-export-data")) $("btn-export-data").addEventListener("click", function () {
    askConfirm(
      "Télécharger les données du cabinet ?",
      "Le fichier est lisible sur Mac ou PC. Garde-le. Ne l’envoie pas. Seul un administrateur peut le faire.",
      downloadOwnData
    );
  });
  if ($("btn-backup")) $("btn-backup").addEventListener("click", function () {
    if (!isAdmin() || isKicked()) {
      toast("Seul un administrateur peut sauvegarder.");
      return;
    }
    backupNow();
  });
  if ($("btn-restore")) $("btn-restore").addEventListener("click", function () {
    if (!isAdmin() || isKicked()) {
      toast("Seul un administrateur peut restaurer.");
      return;
    }
    if (!sessionPin) {
      toast("Déverrouillez d’abord.");
      return;
    }
    askConfirm(
      "Restaurer une archive ?",
      "Le fichier va se mélanger à ce cabinet. À faire seulement avec une sauvegarde de ce cabinet, et le même PIN. Annule si tu n’es pas sûr.",
      function () {
        var inp = $("restore-file");
        if (!inp) return;
        inp.value = "";
        inp.click();
      }
    );
  });
  if ($("restore-file")) $("restore-file").addEventListener("change", function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f) return;
    restoreFromFile(f);
  });


  function askConfirm(title, text, fn) {
    $("confirm-title").textContent = title;
    $("confirm-text").textContent = text;
    confirmFn = fn;
    $("modal-confirm").hidden = false;
  }
  $("confirm-yes").addEventListener("click", function () {
    $("modal-confirm").hidden = true;
    var fn = confirmFn;
    confirmFn = null;
    if (fn) fn();
  });
  $("confirm-no").addEventListener("click", function () {
    $("modal-confirm").hidden = true;
    confirmFn = null;
  });

  function mergeCabinetNote(a, b) {
    var ok = function (n) { return n && typeof n === "object" && (n.t || 0) > 0; };
    if (!ok(a)) return ok(b) ? { text: String(b.text || "").slice(0, 240), by: String(b.by || "").slice(0, 24), t: b.t } : undefined;
    if (!ok(b)) return { text: String(a.text || "").slice(0, 240), by: String(a.by || "").slice(0, 24), t: a.t };
    var w = (b.t || 0) >= (a.t || 0) ? b : a;
    return { text: String(w.text || "").slice(0, 240), by: String(w.by || "").slice(0, 24), t: w.t };
  }


  function mergePeopleColors(a, b) {
    var out = {};
    function consider(src) {
      Object.keys(src || {}).forEach(function (k) {
        var r = src[k];
        if (!r || !r.name) return;
        var key = foldName(r.name);
        if (!key || key === "developpeur") return;
        var color = String(r.color || "").toLowerCase();
        if (color && !planPaletteEntry(color)) return;
        var c = {
          name: String(r.name).trim().slice(0, 24),
          color: color,
          t: Number(r.t) || 0,
          by: String(r.by || "").slice(0, 24)
        };
        if (!out[key] || c.t >= out[key].t) out[key] = c;
      });
    }
    consider(a);
    consider(b);
    return out;
  }

  function mergeState(a, b) {
    var deleted = {};
    var da = a.deleted || {};
    var db = b.deleted || {};
    Object.keys(da).concat(Object.keys(db)).forEach(function (id) {
      deleted[id] = Math.max(da[id] || 0, db[id] || 0);
    });
    var map = {};
    (a.patients || []).concat(b.patients || []).forEach(function (p) {
      if (!p || !p.id) return;
      if (deleted[p.id] && deleted[p.id] >= (p.updatedAt || 0)) return;
      var prev = map[p.id];
      if (!prev || (p.updatedAt || 0) >= (prev.updatedAt || 0)) map[p.id] = p;
    });
    var done = {};
    function consider(src) {
      Object.keys(src.done || {}).forEach(function (id) {
        var rec = src.done[id];
        if (!rec) return;
        if (!done[id] || (rec.t || 0) >= (done[id].t || 0)) done[id] = rec;
      });
    }
    consider(a);
    consider(b);
    var transmissions = mergeTransmissions(a.transmissions, b.transmissions);
    var mergedState = {
      patients: Object.keys(map).map(function (k) { return map[k]; }),
      done: done,
      deleted: deleted,
      transmissions: transmissions,
      patientTx: mergePatientTx(a.patientTx, b.patientTx),
      invites: mergeInvites(a.invites, b.invites),
      planning: mergePlanning(a.planning, b.planning),
      peopleColors: mergePeopleColors(a.peopleColors, b.peopleColors),
      history: mergeHistory(a.history, b.history),
      messages: mergeMessages(a.messages, b.messages),
      feedback: mergeMessages(a.feedback, b.feedback),
      presence: mergePresence(a.presence, b.presence),
      blocked: reconcileValidatedBlocked(mergeBlocked(a.blocked, b.blocked), mergeRoles(a.roles, b.roles)),
      cabinetMode: (a.cabinetMode === "split" || b.cabinetMode === "split") ? "split" : "",
      roster: mergeRoster(a.roster, b.roster),
      secu: mergeSecu(a.secu, b.secu),
      rec: mergeRecMeta(a.rec, b.rec),
      secLog: mergeSecLog(a.secLog, b.secLog),
      phMeta: mergePhMeta(a.phMeta, b.phMeta, deleted, function (pid) { return map[pid] || null; }),
      trials: mergeTrials(a.trials, b.trials),
      trialIssuer: mergeTrialIssuer(a.trialIssuer, b.trialIssuer),
      trial: mergeTrialInfo(a.trial, b.trial),
      roles: mergeRoles(a.roles, b.roles),
      imports: mergeImports(a.imports, b.imports),
      cabinetNote: mergeCabinetNote(a.cabinetNote, b.cabinetNote)
    };
    return reconcileValidatedAccess(mergedState);
  }



  /* 1.99.12 : rôles déclarés à l’arrivée (clé = prénom replié). Le plus récent gagne ;
     pour une même place d’associé (mid), l’état payé le plus récemment lu sur le serveur (su) est gardé. */
  function mergeRoles(a, b) {
    var out = {};
    function consider(src) {
      Object.keys(src || {}).forEach(function (k) {
        var r = src[k];
        if (!r || !r.name) return;
        var key = foldName(r.name);
        if (!key) return;
        var c = {
          name: String(r.name).trim().slice(0, 24), role: r.role === "assoc" ? "assoc" : "remp",
          st: ["wait", "ok", "no", "pay"].indexOf(r.st) >= 0 ? r.st : "wait",
          decl: r.decl === "assoc" ? "assoc" : "remp", t: Number(r.t) || 0, by: String(r.by || "").slice(0, 24),
          mid: /^[0-9a-f]{32}$/.test(String(r.mid || "")) ? String(r.mid) : "", paidUntil: Number(r.paidUntil) || 0, sub: String(r.sub || "").slice(0, 20)
        };
        if (r.inv) c.inv = 1;
        c.su = Number(r.su) || 0; /* dernière lecture du serveur (paidUntil / sub) */
        var p = out[key];
        if (!p) { out[key] = c; return; }
        var w = c.t >= p.t ? c : p, o = w === c ? p : c;
        if (!w.mid && o.mid) w.mid = o.mid;
        if (w.mid && w.mid === o.mid && o.su > w.su) { w.paidUntil = o.paidUntil; w.sub = o.sub; w.su = o.su; }
        out[key] = w;
      });
    }
    consider(a);
    consider(b);
    return out;
  }

  function mergeRoster(a, b) {
    var out = {};
    function consider(src) {
      (src || []).forEach(function (rec) {
        if (!rec || !rec.name) return;
        var key = foldName(rec.name);
        if (!key || key === "developpeur" || key === "pepper") return;
        var role = rec.role === "admin" ? "admin" : "collab";
        var ts = rec.t || 0;
        if (!out[key] || ts >= (out[key].t || 0)) {
          out[key] = { name: String(rec.name).trim().slice(0, 24), role: role, t: ts };
        }
      });
    }
    consider(a);
    consider(b);
    return Object.keys(out).map(function (k) { return out[k]; });
  }

  /* 1.99.128-app : la validation la plus récente gagne sur un ancien retrait ;
     un retrait postérieur à la validation continue de bloquer. */
  function reconcileValidatedBlocked(blocked, roles) {
    Object.keys(roles || {}).forEach(function (k) {
      var r = roles[k];
      if (!r || r.role !== "remp" || r.st !== "ok" || !r.name) return;
      var key = foldName(r.name), b = blocked[key];
      if (b && b.on && (Number(r.t) || 0) >= (Number(b.t) || 0)) {
        blocked[key] = { name: String(r.name).trim().slice(0, 24), t: Math.max(Number(r.t) || 0, Number(b.t) || 0), on: false, by: String(r.by || b.by || "").slice(0, 24) };
      }
    });
    return blocked;
  }

  function mergeBlocked(a, b) {
    var out = {};
    function consider(src) {
      Object.keys(src || {}).forEach(function (k) {
        var rec = src[k];
        if (!rec) return;
        var key = foldName(rec.name || k);
        if (!key || key === "developpeur") return; /* ne plus effacer Marion/Cédric : ils peuvent être remplaçants dans un autre cabinet */
        var t = rec.t || 0;
        if (!out[key] || t >= (out[key].t || 0)) {
          out[key] = {
            name: String(rec.name || k).trim().slice(0, 24),
            t: t,
            on: !!rec.on,
            by: String(rec.by || "").slice(0, 24)
          };
        }
      });
    }
    consider(a);
    consider(b);
    return out;
  }

  function mergePresence(a, b) {
    var byFold = {};
    function consider(src) {
      Object.keys(src || {}).forEach(function (name) {
        var n = String(name || "").trim().slice(0, 24);
        var t = Number((src || {})[name] || 0) || 0;
        if (!n || !t) return;
        var f = foldName(n);
        if (!f || f === "developpeur") return;
        var prev = byFold[f];
        if (!prev || t > prev.t) byFold[f] = { name: n, t: t };
      });
    }
    consider(a);
    consider(b);
    var keys = Object.keys(byFold).sort(function (x, y) {
      return (byFold[y].t || 0) - (byFold[x].t || 0);
    });
    var out = {};
    keys.slice(0, 12).forEach(function (f) {
      out[byFold[f].name] = byFold[f].t;
    });
    return out;
  }

  function mergeMessages(a, b) {
    var map = {};
    function consider(list) {
      (list || []).forEach(function (m) {
        if (!m || !m.id) return;
        var rec = {
          id: String(m.id),
          from: String(m.from || "").slice(0, 24),
          text: String(m.text || "").slice(0, 400),
          t: m.t || 0
        };
        if (m.kind === "sticker" || m.kind === "voice") rec.kind = m.kind;
        if (m.sticker) rec.sticker = String(m.sticker).slice(0, 8);
        if (m.voiceId) rec.voiceId = String(m.voiceId).slice(0, 64);
        if (m.dur) rec.dur = m.dur;
        if (m.deletedAt) {
          rec.deletedAt = m.deletedAt;
          rec.text = "";
          delete rec.sticker;
        }
        var prev = map[rec.id];
        if (!prev) { map[rec.id] = rec; return; }
        var pa = prev.deletedAt || prev.t || 0;
        var pb = rec.deletedAt || rec.t || 0;
        if (pb > pa) map[rec.id] = rec;
        else if (pb === pa && rec.deletedAt && !prev.deletedAt) map[rec.id] = rec;
      });
    }
    consider(a);
    consider(b);
    var out = Object.keys(map).map(function (k) { return map[k]; });
    out.sort(function (x, y) { return (x.t || 0) - (y.t || 0); });
    if (out.length > 300) out = out.slice(out.length - 300);
    return out;
  }

  function mergePlanning(a, b) {
    a = a || {};
    b = b || {};
    var out = {};
    var days = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (day) { days[day] = true; });
    Object.keys(days).forEach(function (day) {
      var ra = a[day];
      var rb = b[day];
      if (!ra) { out[day] = rb; return; }
      if (!rb) { out[day] = ra; return; }
      out[day] = ((rb.updatedAt || 0) >= (ra.updatedAt || 0)) ? rb : ra;
    });
    return out;
  }

  function mergeHistory(a, b) {
    a = a || {};
    b = b || {};
    var out = {};
    var days = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (day) { days[day] = true; });
    Object.keys(days).forEach(function (day) {
      var ra = a[day] || {};
      var rb = b[day] || {};
      var fa = ra.fait || {};
      var fb = rb.fait || {};
      var fait = {};
      var ids = {};
      Object.keys(fa).concat(Object.keys(fb)).forEach(function (id) { ids[id] = true; });
      Object.keys(ids).forEach(function (id) {
        var xa = fa[id];
        var xb = fb[id];
        if (!xa) { fait[id] = xb; return; }
        if (!xb) { fait[id] = xa; return; }
        fait[id] = ((xb.t || 0) >= (xa.t || 0)) ? xb : xa;
      });
      out[day] = {
        updatedAt: Math.max(ra.updatedAt || 0, rb.updatedAt || 0),
        fait: fait
      };
    });
    return out;
  }

  function backfillHistory() {
    if (!state.history) state.history = {};
    var now = Date.now();
    var changed = false;
    Object.keys(state.done || {}).forEach(function (id) {
      var rec = state.done[id];
      if (!rec) return;
      var day = rec.d;
      if (!day || typeof day !== "string") return;
      if (!state.history[day]) state.history[day] = { updatedAt: 0, fait: {} };
      if (!state.history[day].fait) state.history[day].fait = {};
      var existing = state.history[day].fait[id];
      if (existing && existing.done === true) return;
      var p = patientById(id);
      var name = p ? displayName(p) : "Patient";
      var t = rec.t || now;
      state.history[day].fait[id] = { name: name, t: t, done: true };
      if ((state.history[day].updatedAt || 0) < t) state.history[day].updatedAt = t;
      changed = true;
    });
    return changed;
  }

  function mergeVoices(a, b) {
    var map = {};
    (a || []).concat(b || []).forEach(function (v) {
      if (!v || !v.id) return;
      var prev = map[v.id];
      if (!prev) { map[v.id] = v; return; }
      var pd = prev.deletedAt || 0;
      var vd = v.deletedAt || 0;
      if (vd > pd) map[v.id] = v;
      else if (vd === pd && (v.createdAt || 0) >= (prev.createdAt || 0)) map[v.id] = v;
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (x, y) {
      return (x.createdAt || 0) - (y.createdAt || 0);
    });
  }

  function mergeTxItems(a, b) {
    var map = {};
    function consider(list) {
      (list || []).forEach(function (it) {
        if (!it || !it.id) return;
        var rec = {
          id: String(it.id),
          from: String(it.from || "").slice(0, 24),
          text: String(it.text || "").slice(0, 800),
          t: it.t || 0,
          updatedAt: it.updatedAt || it.t || 0
        };
        if (it.kind) rec.kind = String(it.kind).slice(0, 16);
        if (it.patientId) rec.patientId = String(it.patientId).slice(0, 64);
        if (it.patientName) rec.patientName = String(it.patientName).slice(0, 80);
        if (it.voiceId) rec.voiceId = String(it.voiceId).slice(0, 64);
        if (it.photoId && /^[0-9a-f]{12}$/.test(String(it.photoId))) rec.photoId = String(it.photoId);
        if (it.replyTo) rec.replyTo = String(it.replyTo).slice(0, 64);
        if (it.releveType) rec.releveType = String(it.releveType).slice(0, 16);
        if (it.releveVal) rec.releveVal = String(it.releveVal).slice(0, 24);
        if (it.deletedAt) {
          rec.deletedAt = it.deletedAt;
          rec.text = "";
          delete rec.patientName;
          delete rec.releveVal;
        }
        var prev = map[rec.id];
        if (!prev) { map[rec.id] = rec; return; }
        var pa = prev.updatedAt || prev.t || 0;
        var pb = rec.updatedAt || rec.t || 0;
        if (pb > pa) map[rec.id] = rec;
        else if (pb === pa && rec.deletedAt && !prev.deletedAt) map[rec.id] = rec;
      });
    }
    consider(a);
    consider(b);
    var out = Object.keys(map).map(function (k) { return map[k]; });
    out.sort(function (x, y) { return (x.t || 0) - (y.t || 0); });
    if (out.length > 80) out = out.slice(out.length - 80);
    return out;
  }

  function mergeTxRec(ra, rb) {
    if (!ra) return rb;
    if (!rb) return ra;
    var newer = (rb.updatedAt || 0) > (ra.updatedAt || 0) ? rb : ra;
    return {
      text: newer.text || "",
      updatedAt: Math.max(ra.updatedAt || 0, rb.updatedAt || 0),
      voices: mergeVoices(ra.voices, rb.voices),
      items: mergeTxItems(ra.items, rb.items),
      lu: mergeTxLu(ra.lu, rb.lu)
    };
  }

  /* 1.99.34 : « Lu » automatique. Par jour : { prénom: heure de la dernière ouverture de l’onglet Transmissions }.
     Une entrée par personne et par jour (TX_LU_MAX au plus), posée seulement sur les TX_LU_DAYS derniers jours :
     l’état chiffré grossit de quelques dizaines d’octets par personne et par jour, pas par transmission. */
  var TX_LU_MAX = 16;
  var TX_LU_DAYS = 3;
  function mergeTxLu(a, b) {
    var by = {};
    [a, b].forEach(function (src) {
      if (!src || typeof src !== "object") return;
      Object.keys(src).slice(0, 64).forEach(function (n) {
        var name = String(n || "").trim().slice(0, 24);
        var t = Number(src[n]) || 0;
        if (!name || !(t > 0)) return;
        var f = foldName(name);
        if (!f) return;
        if (!by[f] || t > by[f].t) by[f] = { name: name, t: t };
      });
    });
    var keys = Object.keys(by).sort(function (x, y) { return by[y].t - by[x].t; }).slice(0, TX_LU_MAX);
    if (!keys.length) return undefined;
    var out = {};
    keys.forEach(function (f) { out[by[f].name] = by[f].t; });
    return out;
  }
  function markTxLu() {
    if (!unlocked || !state || !state.transmissions || currentTab !== "transmissions") return;
    if (document.visibilityState === "hidden") return;
    var me = localDisplayName();
    if (!me) return;
    var f = foldName(me);
    var now = Date.now();
    var from = addDaysISO(todayISO(), -(TX_LU_DAYS - 1));
    var changed = false;
    Object.keys(state.transmissions).forEach(function (day) {
      if (day < from) return;
      var rec = state.transmissions[day];
      if (!rec) return;
      var mine = 0;
      Object.keys(rec.lu || {}).forEach(function (n) { if (foldName(n) === f) mine = Math.max(mine, Number(rec.lu[n]) || 0); });
      var need = liveTxItems(rec).some(function (it) { return !samePerson(it.from, me) && (Number(it.t) || 0) > mine; });
      if (!need) return;
      var lu = {};
      Object.keys(rec.lu || {}).forEach(function (n) { if (foldName(n) !== f) lu[n] = rec.lu[n]; });
      lu[me] = now;
      var m = mergeTxLu(lu, null);
      if (m) rec.lu = m;
      changed = true;
    });
    if (changed) persist(true);
  }
  function renderTxLu(box, day, post) {
    var rec = state && state.transmissions && state.transmissions[day];
    var lu = (rec && rec.lu) || {};
    var t = Number(post && post.t) || 0;
    var names = Object.keys(lu).filter(function (n) {
      /* 1.99.50 : le prénom « Développeur » (et Pepper) ne s’affiche jamais dans « Lu par », comme dans la présence. */
      return (Number(lu[n]) || 0) >= t && !samePerson(n, post.from) && !isHiddenPresence(n);
    }).map(function (n) { return String(n).slice(0, 24); });
    if (!names.length) return;
    var s = document.createElement("span");
    s.className = "tx-lu";
    s.textContent = "✓ Lu par " + names.join(", ");
    box.appendChild(s);
  }

  function mergeTransmissions(ta, tb) {
    if (!ta && !tb) return {};
    ta = ta || {};
    tb = tb || {};
    var out = {};
    var days = {};
    Object.keys(ta).concat(Object.keys(tb)).forEach(function (day) { days[day] = true; });
    Object.keys(days).forEach(function (day) {
      out[day] = mergeTxRec(ta[day], tb[day]);
    });
    return out;
  }

  function mergeInvites(a, b) {
    var map = {};
    (a || []).concat(b || []).forEach(function (inv) {
      if (!inv || !inv.code) return;
      if (isGhostInvite(inv)) return; /* ancien code d’avant la 1.91 : écarté, ne revient pas par la fusion */
      var k = String(inv.code).toUpperCase();
      var prev = map[k];
      if (!prev) {
        prev = map[k] = { code: k, createdAt: inv.createdAt || 0, usedAt: inv.usedAt || null };
        if (inv.usedBy) prev.usedBy = inv.usedBy;
        if (inv.revokedAt) prev.revokedAt = inv.revokedAt;
        if (inv.label) prev.label = String(inv.label).slice(0, 24);
        if (inv.lastSentAt) prev.lastSentAt = inv.lastSentAt;
        if (inv.v === 2) prev.v = 2;
        if (inv.role === "assoc" || inv.role === "remp") prev.role = inv.role; /* 1.99.12 : invitation d’associé ; 1.99.111 : remplaçant explicite */
        if (inv.recovery) prev.recovery = 1;
        if (inv.rempOk) { prev.rempOk = 1; prev.rempOkAt = Number(inv.rempOkAt) || Number(inv.createdAt) || 0; }
        if (inv.linkAt) prev.linkAt = inv.linkAt; /* 1.99.54 : date du lien (décompte de 48 heures) */
        if (inv.reinvAt) prev.reinvAt = inv.reinvAt;
        if (inv.expAt) prev.expAt = inv.expAt; /* NOTE-LAETITIA : annulée toute seule (48 heures) */
        if (inv.hidAt) prev.hidAt = inv.hidAt; /* NOTE-LAETITIA : retirée de la liste par l’administrateur */
        if (inv.live48At) prev.live48At = inv.live48At;
        if (inv.sc48At) prev.sc48At = inv.sc48At;
        return;
      }
      if (inv.v === 2) prev.v = 2;
      if (inv.role === "assoc" || inv.role === "remp") prev.role = inv.role;
      if (inv.recovery) prev.recovery = 1;
      if (inv.rempOk) { prev.rempOk = 1; if (!prev.rempOkAt || (Number(inv.rempOkAt) || 0) > prev.rempOkAt) prev.rempOkAt = Number(inv.rempOkAt) || Number(inv.createdAt) || prev.rempOkAt || 0; }
      if (inv.label && !prev.label) prev.label = String(inv.label).slice(0, 24);
      if ((inv.lastSentAt || 0) > (prev.lastSentAt || 0)) prev.lastSentAt = inv.lastSentAt;
      if ((inv.createdAt || 0) < (prev.createdAt || 0) || !prev.createdAt) prev.createdAt = inv.createdAt || prev.createdAt;
      /* Usage unique : une date d’utilisation / de révocation ne revient jamais à vide (on garde la première). */
      if (inv.usedAt && (!prev.usedAt || inv.usedAt < prev.usedAt)) {
        prev.usedAt = inv.usedAt;
        if (inv.usedBy) prev.usedBy = inv.usedBy; else delete prev.usedBy;
      } else if (inv.usedAt && inv.usedAt === prev.usedAt && inv.usedBy && !prev.usedBy) prev.usedBy = inv.usedBy; /* 1.99.12 : prénom connu après l’arrivée */
      if (inv.revokedAt && (!prev.revokedAt || inv.revokedAt < prev.revokedAt)) prev.revokedAt = inv.revokedAt;
      if ((inv.linkAt || 0) > (prev.linkAt || 0)) prev.linkAt = inv.linkAt;
      if (inv.reinvAt && !prev.reinvAt) prev.reinvAt = inv.reinvAt;
      if (inv.expAt && (!prev.expAt || inv.expAt < prev.expAt)) prev.expAt = inv.expAt;
      if (inv.hidAt && !prev.hidAt) prev.hidAt = inv.hidAt;
      if ((inv.live48At || 0) > (prev.live48At || 0)) prev.live48At = inv.live48At;
      if ((inv.sc48At || 0) > (prev.sc48At || 0)) prev.sc48At = inv.sc48At;
    });
    Object.keys(map).forEach(function (k) {
      var x = map[k];
      if (x.expAt && x.live48At && x.live48At >= x.expAt && x.revokedAt && x.revokedAt <= x.expAt && !x.reinvAt && !x.hidAt) {
        delete x.revokedAt; delete x.expAt;
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function mergePatientTx(a, b) {
    a = a || {};
    b = b || {};
    var out = {};
    var ids = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (id) { ids[id] = true; });
    Object.keys(ids).forEach(function (id) {
      out[id] = mergeTransmissions(a[id], b[id]);
    });
    return out;
  }

  function detectRemoteFaits(prevIds, nextIds) {
    if (!lastFaitReady) return;
    var prev = {};
    prevIds.forEach(function (id) { prev[id] = true; });
    var grown = [];
    nextIds.forEach(function (id) {
      if (!prev[id]) grown.push(id);
    });
    if (!grown.length) return;
    var names = grown.map(function (id) {
      var p = patientById(id);
      return p ? displayName(p) : "Passage";
    });
    var body;
    if (names.length === 1) body = names[0] + " — fait";
    else body = names.length + " passages cochés : " + names.join(", ");
    toast(body);
    showSysNotif(names.length === 1 ? "Passage fait dans ton cabinet" : names.length + " passages faits dans ton cabinet");
  }

  /* ---- Notifications push (Web Push) ----
     Le serveur ne reçoit qu’un identifiant opaque du cabinet (HMAC de la clé du cabinet),
     l’abonnement push du téléphone et le type d’événement ("tx" | "msg" | "fait" | "alerte" | "photo" | "txphoto" | "txmod" | "planning"). Aucun nom, aucun texte :
     le texte affiché est fixe, dans sw.js. */
  function pushSupported() {
    return !!PUSH_URL && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  function pushIsStandalone() {
    try { if (window.matchMedia("(display-mode: standalone)").matches) return true; } catch (e) {}
    return window.navigator.standalone === true;
  }
  function pushIsIos() {
    var ua = navigator.userAgent || "";
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }
  function pushLoad() {
    try { return JSON.parse(localStorage.getItem(LS_PUSH) || "null") || {}; } catch (e) { return {}; }
  }
  function pushSave(o) {
    try { localStorage.setItem(LS_PUSH, JSON.stringify(o)); } catch (e) {}
  }
  async function pushGroupId() {
    if (!secu || !secu.ckRaw || !crypto.subtle) return "";
    var raw = secu.ckRaw instanceof Uint8Array ? secu.ckRaw : new Uint8Array(secu.ckRaw);
    var hk = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    var sig = new Uint8Array(await crypto.subtle.sign("HMAC", hk, new TextEncoder().encode("vydel-push-v1")));
    var h = "";
    for (var i = 0; i < sig.length; i++) h += ("0" + sig[i].toString(16)).slice(-2);
    return h;
  }
  function pushPost(path, body, keepalive) {
    return fetch(PUSH_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: !!keepalive,
      cache: "no-store"
    }).then(function (r) { if (!r.ok) throw new Error("push " + r.status); return r.json(); });
  }
  function pushB64uToU8(s) {
    s = String(s).replace(/-/g, "+").replace(/_/g, "/");
    var bin = atob(s + "===".slice((s.length + 3) % 4));
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function refreshPushBtn() {
    var b = $("btn-push");
    if (!b) return;
    b.hidden = !pushSupported() || !secu || isKicked();
    b.textContent = pushLoad().on ? "Désactiver les notifications" : "Activer les notifications";
    /* 1.99.25 : une seule entrée « Notifications » dans le menu : « Activer / Désactiver » quand c’est possible, sinon l’ancienne fenêtre (même texte) */
    if ($("btn-ask-notif")) $("btn-ask-notif").hidden = !b.hidden || pushSupported();
  }
  /* 1.99.35 — multi-cabinets : liste des cabinets suivis par ce téléphone (identifiants de groupe, jamais de nom). */
  var PUSH_GS_MAX = 8;
  function pushGs(st) {
    var a = Array.isArray(st && st.gs) ? st.gs.map(String).filter(function (x) { return /^[0-9a-f]{64}$/.test(x); }) : [];
    if (st && st.g && /^[0-9a-f]{64}$/.test(String(st.g)) && a.indexOf(String(st.g)) < 0) a.push(String(st.g));
    return a.slice(-PUSH_GS_MAX);
  }
  async function pushSubscribe() {
    var g = await pushGroupId();
    if (!g) throw new Error("cabinet");
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      var vk = PUSH_VAPID || (await fetch(PUSH_URL + "/vapid", { cache: "no-store" }).then(function (r) { return r.json(); })).k;
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64uToU8(vk) });
    }
    var j = sub.toJSON();
    var subBody = { endpoint: j.endpoint, keys: j.keys };
    await pushPost("/sub", { g: g, sub: subBody });
    /* multi-cabinets : les autres cabinets déjà suivis par ce téléphone gardent l’abonnement (renvoyé à chaque ouverture :
       si l’adresse du téléphone a changé, chaque cabinet reçoit la nouvelle). */
    var gs = pushGs(pushLoad()).filter(function (x) { return x !== g; });
    gs.forEach(function (x) { pushPost("/sub", { g: x, sub: subBody }).catch(function () {}); });
    gs.push(g);
    gs = gs.slice(-PUSH_GS_MAX);
    pushSave({ on: 1, g: g, gs: gs, endpoint: j.endpoint });
    idbPut("push", { g: g, gs: gs, url: PUSH_URL });
    return true;
  }
  async function pushEnable() {
    if (pushIsIos() && !pushIsStandalone()) {
      toast("Sur iPhone, ajoute d’abord Vydel à l’écran d’accueil, puis ouvre-la depuis l’icône.");
      return;
    }
    var perm = Notification.permission;
    if (perm !== "granted") perm = await Notification.requestPermission();
    if (perm !== "granted") {
      toast("Notifications refusées. Autorise-les dans les réglages du téléphone.");
      return;
    }
    try {
      await pushSubscribe();
      toast("Notifications activées");
    } catch (e) {
      toast("Activation impossible pour l’instant. Réessaie avec du réseau.");
    }
    refreshPushBtn();
  }
  async function pushDisable() {
    var st = pushLoad();
    try {
      var reg = await navigator.serviceWorker.ready;
      var sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch (e) {}
    if (st.endpoint) pushGs(st).forEach(function (x) { pushPost("/unsub", { g: x, endpoint: st.endpoint }).catch(function () {}); });
    pushSave({ on: 0 });
    idbDel("push");
    toast("Notifications désactivées");
    refreshPushBtn();
  }
  /* Après déverrouillage : si la clé du cabinet a changé (sécurisation), on se réabonne au bon cabinet. */
  var pushChecked = false;
  async function pushRefresh() {
    if (pushChecked || !pushSupported() || !unlocked) return;
    var st = pushLoad();
    if (!st.on || Notification.permission !== "granted") return;
    pushChecked = true;
    try {
      /* push-fond : même cabinet, mais abonnement perdu (mise à jour, navigateur) ou adresse changée → on le recrée
         et on le renvoie au serveur. pushSubscribe() réutilise l’abonnement existant s’il est encore là. */
      await pushSubscribe();
    } catch (e) { pushChecked = false; }
  }
  /* Prévenir les autres téléphones du cabinet. Contenu générique uniquement : "tx" ou "msg". */
  var pushQueue = {};
  var pushTimer = null;
  function pushPing(kind) {
    if (!pushSupported() || !unlocked || !secu || isKicked()) return;
    pushQueue[kind] = 1;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushFlush, 1500);
  }
  async function pushFlush() {
    var kinds = Object.keys(pushQueue);
    if (!kinds.length) return;
    if (navigator.onLine === false) return; /* repart à l’événement « online » */
    var g;
    try { g = await pushGroupId(); } catch (e) { return; }
    if (!g) return;
    var me = pushLoad().endpoint || "";
    kinds.forEach(function (k) {
      delete pushQueue[k];
      pushPost("/notify", { g: g, k: k, x: me }, true).catch(function () { pushQueue[k] = 1; });
    });
  }
  window.addEventListener("online", function () { setTimeout(pushFlush, 3000); });

  /* Fenêtre « Autoriser les notifications » à l’ouverture : à chaque lancement tant qu’aucun choix n’est fait.
     Jamais par-dessus une autre fenêtre (tutoriel, accueil, confirmation…) : on attend que l’écran soit libre. */
  var pushAskShown = false, pushAskTimer = null;
  function pushAskChoice() {
    try { return localStorage.getItem(LS_PUSH_ASK) || ""; } catch (e) { return ""; }
  }
  /* Proposée tant que ce téléphone n’est pas abonné : permission « default » OU déjà « granted » (ancien bouton
     « Notifications ») sans abonnement. Jamais si la permission est refusée dans le navigateur, ni après « Refuser ».
     Choix « allow » mais abonnement absent/expiré : réaffichée une seule fois. */
  function pushAskEligible() {
    if (pushAskShown) return false;
    if (!pushSupported() || !unlocked || !secu || isKicked()) return false;
    /* 1.99.25 : nouveau cabinet, tournée encore vide (carte « Ajouter un patient ») : pas de fenêtre par-dessus ; elle viendra à une ouverture suivante */
    try { if (localStorage.getItem(LS_ONB_CARD) && localStorage.getItem(LS_ONB_CARD) === ((meta && meta.blobId) || "")) return false; } catch (eOc) {}
    if (Notification.permission === "denied") return false;
    if (pushIsIos() && !pushIsStandalone()) return false; /* iPhone hors écran d’accueil : impossible, on ne propose pas */
    var c = pushAskChoice();
    if (c === "deny") return false;
    if (c === "allow") { try { if (localStorage.getItem(LS_PUSH_ASK_RE)) return false; } catch (e) { return false; } }
    return true;
  }
  /* Abonnement réel de ce téléphone (l’état local peut dire « on » alors que le navigateur l’a perdu). */
  async function pushHasSub() {
    if (!pushLoad().on) return false;
    try { var reg = await navigator.serviceWorker.ready; return !!(await reg.pushManager.getSubscription()); } catch (e) { return false; }
  }
  function screenBusy() {
    if (!$("screen-app") || $("screen-app").hidden) return true;
    if (document.querySelector(".modal:not([hidden])")) return true;
    if ($("modal-tuto") && !$("modal-tuto").hidden) return true;
    return false;
  }
  function schedulePushAsk() {
    if (pushAskTimer || !pushAskEligible()) return;
    var calm = 0, tries = 0;
    pushAskTimer = setInterval(function () {
      tries++;
      if (!pushAskEligible() || tries > 600) { clearInterval(pushAskTimer); pushAskTimer = null; return; }
      calm = screenBusy() ? 0 : calm + 1;
      if (calm < 3) return; /* écran libre depuis 1,5 s */
      clearInterval(pushAskTimer); pushAskTimer = null;
      pushAskShown = true;
      pushHasSub().then(function (has) {
        if (has) return; /* déjà abonné : rien à proposer */
        if (screenBusy()) { pushAskShown = false; schedulePushAsk(); return; } /* une autre fenêtre s’est ouverte entre-temps */
        if (pushAskChoice() === "allow") { try { localStorage.setItem(LS_PUSH_ASK_RE, "1"); } catch (e) {} }
        $("modal-push-ask").hidden = false;
      });
    }, 500);
  }
  if ($("push-ask-allow")) $("push-ask-allow").addEventListener("click", function () {
    try { localStorage.setItem(LS_PUSH_ASK, "allow"); } catch (e) {}
    $("modal-push-ask").hidden = true;
    pushEnable(); /* la demande du navigateur part dans ce toucher (règle iPhone / navigateurs) */
  });
  if ($("push-ask-deny")) $("push-ask-deny").addEventListener("click", function () {
    try { localStorage.setItem(LS_PUSH_ASK, "deny"); } catch (e) {}
    $("modal-push-ask").hidden = true;
  });
  if ($("btn-push")) $("btn-push").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    /* Choix fait depuis le menu = choix définitif : la fenêtre d’ouverture ne revient pas (pas de relance après « Désactiver »). */
    var on = pushLoad().on;
    try { localStorage.setItem(LS_PUSH_ASK, on ? "deny" : "allow"); } catch (e) {}
    if (on) pushDisable(); else pushEnable();
  });
  if ($("btn-menu")) $("btn-menu").addEventListener("click", refreshPushBtn);

  function showSysNotif(body, tag) {
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    tag = tag || "tournee";
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: "NOTIFY",
          title: "Vydel",
          body: body,
          tag: tag
        });
      } else {
        new Notification("Vydel", {
          body: body,
          icon: "./icons/icon-192.png",
          tag: tag
        });
      }
    } catch (e) {}
  }

  async function persist(immediate) {
    if (!key || !meta) return;
    restoreRemotePatients();
    noteLocalPatients();
    if (!persistQuiet && unlocked && meta.blobId) {
      var sg0 = outboxSigOf(state);
      if (sg0 !== outboxSig) { outboxSig = sg0; outboxAdd(); }
    }
    var sigBefore = outboxSigOf(state);
    var env = await sealState(state);
    for (var reseal = 0; reseal < 3 && outboxSigOf(state) !== sigBefore; reseal++) {
      restoreRemotePatients();
      sigBefore = outboxSigOf(state);
      env = await sealState(state);
    }
    lastPubCt = env.ct;
    noteOwnCt(env.ct);
    saveLocalEnv(env);
    clearTimeout(putTimer);
    if (immediate) {
      await putBlob(env);
      return;
    }
    putTimer = setTimeout(function () {
      if (!key || !meta) return;
      sealState(state).then(function (fresh) {
        lastPubCt = fresh.ct;
        noteOwnCt(fresh.ct);
        saveLocalEnv(fresh);
        putBlob(fresh);
      });
    }, PUT_DEBOUNCE);
  }

  async function putBlob(env) {
    if (!meta || !meta.blobId) return false;
    if (mqttHandle && unlocked && !mainSynced) {
      /* Ne jamais écraser le retained du cabinet avec un état local périmé
         avant d'avoir fusionné l'état retenu reçu à la connexion. */
      shareDirty = true;
      if (mainGateTimer !== mainConnGen) { mainGateTimer = mainConnGen; syncLog("publish-blocked-gate", "auto"); }
      return false;
    }
    if (mqttHandle) {
      var sentSeq = outboxGet().seq || 0;
      var hasAck = !!mqttHandle.acks;
      if (mqttHandle.publish(JSON.stringify(env), true, function (err) {
        if (err) { shareDirty = true; syncLog("publish-ack-failed", err && err.message); outboxRetry(); return; }
        outboxAck(sentSeq);
      })) {
        shareDirty = false;
        if (!hasAck) outboxAck(sentSeq);
        else {
          clearTimeout(outboxWaitTimer);
          outboxWaitTimer = setTimeout(function () { if (outboxGet().n > 0) outboxRetry(); }, 12000);
        }
        if (secu && secu.old && !secu.closed) bridgePublish().catch(function () {});
        if (!meta.shareOk) {
          meta.shareOk = true;
          meta.shareErr = "";
          saveMeta();
          showShareBanner();
          render();
        }
        return true;
      }
      // MQTT pas prêt / publish raté : garder dirty et réessayer
      shareDirty = true;
      outboxRetry();
      if (mqttLive) {
        clearTimeout(mqttFlushTimer);
        mqttFlushTimer = setTimeout(function () {
          mqttFlushTimer = null;
          if (unlocked && key && meta && shareDirty) persist(true);
        }, 1800);
      }
      return false;
    }
    /* Plus aucun hébergeur public de secours : on garde l'envoi en attente pour le relais. */
    shareDirty = true;
    scheduleMqttFlush();
    return false;
  }

  async function applyRemoteEnv(env, notify) {
    if (!unlocked || !key || !env || !env.ct) return;
    if (isOwnCt(env.ct) && !mainSynced) {
      markMainSynced("own-retained");
      if (!checkSecuClose() && secu.old && !secu.closed) bridgePublish().catch(function () {});
      return;
    }
    if (env.ct && env.ct === lastPubCt) return;
    if (isOwnCt(env.ct)) return;
    if (secu) {
      var r2;
      try { r2 = await decryptEnvelope(env, secu.ck); } catch (e2) { syncLog("remote-decrypt-failed", e2 && e2.message); return; }
      if (!r2 || typeof r2 !== "object") return;
      if (r2.secuPtr && r2.secuPtr.t && r2.secuPtr.t !== secu.topic) {
        await resolveConflict(r2.secuPtr, r2);
        return;
      }
      delete r2.secuPtr;
      await mergeRemote(r2, notify);
      if (!mainSynced) {
        markMainSynced("retained-merged");
        if (!checkSecuClose() && secu && secu.old && !secu.closed) bridgePublish().catch(function () {});
      }
      return;
    }
    try {
      var aes = key;
      var remote;
      if (env.salt && meta && env.salt !== meta.salt) {
        if (!sessionPin) return;
        try {
          var salt2 = unb64(env.salt);
          aes = await deriveKey(sessionPin, salt2);
          remote = await decryptEnvelope(env, aes);
          key = aes;
          meta.salt = env.salt;
          meta.pinHash = await pinHash(sessionPin, salt2);
          saveMeta();
        } catch (ePin) {
          toast("Le PIN a changé. Saisissez le nouveau PIN.");
          lockNow();
          return;
        }
      } else {
        remote = await decryptEnvelope(env, aes);
      }
      if (remote && remote.secuPtr && remote.secuPtr.t) {
        /* Le cabinet a été sécurisé par un administrateur : on suit automatiquement. */
        await adoptPointer(remote.secuPtr, remote);
        return;
      }
      await mergeRemote(remote, notify);
      markMainSynced("retained-merged");
    } catch (e) { syncLog("remote-apply-failed", e && e.message); }
  }

  async function mergeRemote(remote, notify) {
    try {
      remote = normState(remote);
      noteRemotePatients(remote);
      var prev = lastFait.slice();
      var prevTx = txStampMap();
      var me = localDisplayName();
      var myPresence = 0;
      if (me && state.presence) {
        var mf0 = foldName(me);
        Object.keys(state.presence).forEach(function (n) {
          if (foldName(n) === mf0) myPresence = Math.max(myPresence, state.presence[n] || 0);
        });
      }
      var merged = mergeState(state, remote);
      var hadExtra = stateSig(merged) !== stateSig(remote);
      state = merged;
      /* Reçu des relais : synchro réussie. Si le relais contient déjà tout ce qu’on a, la file est vide. */
      noteSyncOk();
      if (!hadExtra) { outboxSig = outboxSigOf(state); if (outboxGet().n) outboxAck(outboxGet().seq || 0); }
      else outboxSig = outboxGet().n > 0 ? outboxSigOf(state) : outboxSigOf(remote); /* déjà compté : pas de doublon */
      if (!state.transmissions) state.transmissions = {};
      if (!state.patientTx) state.patientTx = {};
      if (!state.planning) state.planning = {};
      if (!state.history) state.history = {};
      if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
      if (me && !isHiddenPresence(me) && myPresence) {
        var mf = foldName(me);
        Object.keys(state.presence).forEach(function (n) {
          if (n !== me && foldName(n) === mf) delete state.presence[n];
        });
        if ((state.presence[me] || 0) < myPresence) {
          state.presence[me] = myPresence;
          hadExtra = true;
        }
      }
      var restored = restoreMorningFaits();
      var next = faitTodayIds();
      if (notify) {
        if (!restored) detectRemoteFaits(prev, next);
        detectRemoteTx(prevTx);
        detectRemoteMsg(lastMsgT);
      }
      lastFait = next;
      lastFaitReady = true;
      lastTxMap = txStampMap();
      lastTxReady = true;
      lastMsgT = maxOtherMsgT();
      lastMsgReady = true;
      if (secu && secuAck()) hadExtra = true;
      if (secu && state.secu && state.secu.at && (!secu.at || state.secu.at < secu.at)) {
        secu.at = state.secu.at;
        var m2a = loadMeta2();
        if (m2a) { m2a.at = secu.at; saveMeta2(m2a); }
      }
      var localEnv = await sealState(state);
      saveLocalEnv(localEnv);
      purgeEmptyVocals();
      purgeCedricVocals();
      render();
      renderPresence();
      renderTransmissions();
      if (currentTab === "messages") renderMessages();
      syncWatchToIdb();
      if (secu) checkSecuClose();
      if (hadExtra) persist(true); /* republication immédiate : ne pas perdre l'union si l'appli se ferme */
      phAfterMerge();
    } catch (e) { syncLog("merge-remote-failed", e && e.message); }
  }

  async function pullRemote(notify) {
    /* Synchro par le relais uniquement : plus de lecture sur un hébergeur public. */
    return;
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(function () {
      if (unlocked) pullRemote(true);
    }, POLL_MS);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  function isStandalone() {
    return !!(window.matchMedia("(display-mode: standalone)").matches || navigator.standalone);
  }
  function isIosDevice() {
    var ua = navigator.userAgent || "";
    return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function refreshInstallBtn() {
    var btn = $("btn-add-home");
    var welcome = $("btn-install");
    var standalone = isStandalone();
    // Ouvert depuis l'icône installée : les deux boutons sont toujours masqués.
    if (btn) btn.hidden = standalone;
    if (welcome) welcome.hidden = standalone || !(deferredInstall || isIosDevice());
    try { if ($("screen-welcome") && !$("screen-welcome").hidden) renderWelcomeOnb(); } catch (eW) {}
  }
  function showInstallBanner() {
    if ($("install-banner")) $("install-banner").hidden = true;
    refreshInstallBtn();
  }
  function openIosInstallHelp() {
    if ($("modal-ios-install")) $("modal-ios-install").hidden = false;
  }
  function tryInstallApp() {
    if (isStandalone()) {
      toast("Déjà sur l’écran d’accueil.");
      return;
    }
    if (deferredInstall) {
      deferredInstall.prompt();
      deferredInstall.userChoice.then(function () {
        deferredInstall = null;
        refreshInstallBtn();
      }).catch(function () {});
      return;
    }
    if (isIosDevice()) {
      openIosInstallHelp();
      return;
    }
    toast("Ouvre cette page dans Chrome, puis réessaie.");
  }
  $("install-dismiss").addEventListener("click", function () {
    localStorage.setItem(LS_INSTALL, "1");
    $("install-banner").hidden = true;
  });

  /* —— File d’envoi persistante (1.91). Le contenu en attente est le dernier état complet,
     déjà chiffré avec la clé du cabinet dans la copie locale ; la file garde seulement
     le compteur, les dates et un numéro de séquence. Vidée uniquement sur accusé (puback, qos 1). —— */
  var LS_OUTBOX = cabLs("tournee.outbox");
  var LS_LAST_SYNC = cabLs("tournee.lastSync");
  var outboxRetryTimer = null;
  var outboxTries = 0;
  var outboxWaitTimer = null;

  /* Signature des changements « utiles » : la présence (qui est en ligne) ne compte pas comme un changement en attente. */
  function outboxSigOf(st) {
    if (!st) return "";
    var c = Object.assign({}, st, { presence: {} });
    return stateSig(c);
  }
  function outboxGet() {
    var o = null;
    try { o = JSON.parse(localStorage.getItem(LS_OUTBOX) || "null"); } catch (e) { o = null; }
    return o && typeof o.n === "number" ? o : { n: 0, first: 0, last: 0, seq: 0 };
  }
  function outboxSave(o) {
    try { localStorage.setItem(LS_OUTBOX, JSON.stringify(o)); } catch (e) {}
    refreshSyncUi();
  }
  function outboxAdd() {
    var o = outboxGet();
    var now = Date.now();
    o.n = (o.n || 0) + 1;
    if (!o.first) o.first = now;
    o.last = now;
    o.seq = (o.seq || 0) + 1;
    outboxSave(o);
    return o.seq;
  }
  function outboxAck(seq) {
    var o = outboxGet();
    noteSyncOk();
    outboxTries = 0;
    clearTimeout(outboxRetryTimer);
    clearTimeout(outboxWaitTimer);
    if (o.seq && seq < o.seq) { outboxSchedule(400); return; } /* une modif plus récente attend encore */
    outboxSave({ n: 0, first: 0, last: 0, seq: o.seq || 0 });
  }
  function outboxSchedule(ms) {
    clearTimeout(outboxRetryTimer);
    outboxRetryTimer = setTimeout(function () {
      outboxRetryTimer = null;
      if (!unlocked || !key || !meta) return;
      if (outboxGet().n > 0 && mqttLive) { shareDirty = true; persist(true); }
    }, ms);
  }
  function outboxRetry() {
    outboxTries = Math.min(outboxTries + 1, 6);
    outboxSchedule(Math.min(60000, 2000 * Math.pow(2, outboxTries - 1)));
  }
  function noteSyncOk() {
    try { localStorage.setItem(LS_LAST_SYNC, String(Date.now())); } catch (e) {}
    refreshSyncUi();
  }
  function hhmm(ts) {
    if (!ts) return "";
    var d = new Date(ts);
    var same = toISODate(d) === todayISO();
    var t = ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
    return same ? t : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) + " " + t;
  }
  /* 1.99.41 — la pastille « Synchronisé » compte aussi les photos.
     Les photos ne passent pas par la file d'envoi des textes (outbox) :
     elles montent par phCloudPushAll (rec.cu = copie confirmée en ligne)
     et descendent par phCloudPull (phMissingIds). Le comptage est
     asynchrone (IndexedDB) et mis en cache ; syncState() reste synchrone
     et lit le cache. Même règle que js/photo-sync.js : hors ligne, une
     photo sans copie est « en attente » tout de suite ; en ligne, elle
     n'est comptée qu'après 3 minutes sans copie confirmée (délai d'envoi),
     via la même horloge localStorage « vydel19938-ph-seen ». Les cabinets
     non synchronisés (phSyncOn() faux) ne comptent aucune photo. */
  var PH_FAIL_AFTER_MS = 3 * 60 * 1000;
  var PH_PENDING_MAX_MS = 30000; /* réévaluation au plus toutes les 30 s */
  var phPendingCache = { n: 0, wait: 0, fail: 0, at: 0 };
  var phPendingBusy = false;
  var phRecvSeen = {}; /* 1.99.41 : première observation d'une photo à recevoir (en mémoire) */
  function phSeenAt(key) {
    try { var v = localStorage.getItem("vydel19938-ph-seen:" + key); return v ? parseInt(v, 10) : 0; } catch (e) { return 0; }
  }
  function phMarkSeen(key) {
    var t = phSeenAt(key);
    if (!t) {
      t = Date.now();
      try { localStorage.setItem("vydel19938-ph-seen:" + key, String(t)); } catch (e) {}
    }
    return t;
  }
  function phClearSeen(key) {
    try { localStorage.removeItem("vydel19938-ph-seen:" + key); } catch (e) {}
  }
  async function phRefreshPending() {
    if (phPendingBusy) return;
    if (!unlocked || !phSyncOn()) { phPendingCache = { n: 0, wait: 0, fail: 0, at: Date.now() }; return; }
    phPendingBusy = true;
    try {
      var now = Date.now();
      var offline = (typeof navigator !== "undefined" && navigator.onLine === false);
      var wait = 0, fail = 0;
      /* Expéditeur : photos de ce téléphone, vivantes, sans copie confirmée. */
      var all = await idbList("ph:");
      for (var i = 0; i < all.length; i++) {
        var r = all[i].v || {};
        var m = r.id && state.phMeta ? state.phMeta[r.id] : null;
        if (!r.ct || !r.iv || !phAlive(m, now)) continue;
        var pp = m ? patientById(m.pid) : null;
        if (pp && isPatientGone(pp)) continue;
        if (r.cu) { phClearSeen("s:" + r.id); continue; }
        if (offline) { wait++; continue; }
        var first = phMarkSeen("s:" + r.id);
        if (now - first >= PH_FAIL_AFTER_MS) fail++;
      }
      /* Destinataire : photos de l'état encore absentes de ce téléphone. */
      var miss = await phMissingIds();
      for (var j = 0; j < miss.length; j++) {
        var id = miss[j];
        if (offline) { wait++; continue; }
        var f2 = phRecvSeen[id] || 0;
        if (!f2) { f2 = now; phRecvSeen[id] = f2; }
        if (now - f2 >= PH_FAIL_AFTER_MS) fail++;
      }
      Object.keys(phRecvSeen).forEach(function (id) {
        if (miss.indexOf(id) === -1) delete phRecvSeen[id];
      });
      phPendingCache = { n: wait + fail, wait: wait, fail: fail, at: Date.now() };
    } catch (e) {
      /* Lecture IndexedDB impossible : on garde le dernier comptage. */
    } finally {
      phPendingBusy = false;
    }
    refreshSyncUi();
  }
  function phPendingRefreshSoon() {
    if (!unlocked || phPendingBusy) return;
    if (Date.now() - phPendingCache.at < PH_PENDING_MAX_MS) return;
    phRefreshPending().catch(function () {});
  }
  function syncState() {
    var shared = !!(meta && meta.blobId);
    var offline = (typeof navigator !== "undefined" && navigator.onLine === false) || (shared && !mqttLive);
    var o = outboxGet();
    var ph = phPendingCache; /* 1.99.41 : photos comprises (cache async, voir phRefreshPending) */
    var n = (o.n || 0) + (ph.n || 0);
    if (offline) return { k: "off", n: n, o: o, ph: ph };
    if (n > 0) return { k: "wait", n: n, o: o, ph: ph };
    return { k: "ok", n: 0, o: o, ph: ph };
  }
  function refreshSyncUi() {
    var pill = $("sync-pill");
    var st = syncState();
    phPendingRefreshSoon(); /* 1.99.41 : réévalue les photos au plus toutes les 30 s */
    var last = 0;
    try { last = Number(localStorage.getItem(LS_LAST_SYNC) || 0); } catch (e) {}
    if (pill) {
      pill.hidden = !unlocked;
      pill.className = "sync-pill sync-" + st.k;
      pill.textContent = st.k === "off" ? "Hors ligne" : st.k === "wait" ? "En attente · " + st.n : "Synchronisé";
      pill.setAttribute("aria-label", pill.textContent + (last ? ", dernière synchro " + hhmm(last) : ""));
    }
    var el = $("offline-banner");
    if (el) {
      el.hidden = !(unlocked && st.k === "off");
      var tx = $("offline-text");
      if (tx) {
        var parts = ["Hors ligne : tout reste lisible et modifiable sur ce téléphone."];
        if (st.o.n > 0) parts.push(st.o.n + " changement" + (st.o.n > 1 ? "s" : "") + " en attente (dernier à " + hhmm(st.o.last) + "), envoyé" + (st.o.n > 1 ? "s" : "") + " au retour du réseau.");
        if (st.ph && st.ph.n > 0) parts.push(st.ph.n + " photo(s) pas encore en ligne" + (st.ph.fail > 0 ? " dont " + st.ph.fail + " en échec" : "") + ".");
        parts.push(last ? "Dernière synchro réussie : " + hhmm(last) + "." : "Pas encore de synchro réussie.");
        tx.textContent = parts.join(" ");
      }
    }
  }
  if ($("sync-pill")) $("sync-pill").addEventListener("click", function () {
    var st = syncState();
    var last = 0;
    try { last = Number(localStorage.getItem(LS_LAST_SYNC) || 0); } catch (e) {}
    var msg = st.k === "off" ? "Hors ligne." : st.k === "wait" ? st.n + " changement(s) en attente d’envoi." : "Tout est envoyé.";
    if (st.ph && st.ph.n > 0) msg += " Dont " + st.ph.n + " photo(s) pas synchronisée(s)" + (st.ph.fail > 0 ? " (" + st.ph.fail + " en échec)" : "") + ".";
    msg += last ? " Dernière synchro : " + hhmm(last) + "." : "";
    if (st.k === "wait" && mqttLive) { shareDirty = true; persist(true); if (st.ph && st.ph.n > 0) phCloudSync(); }
    toast(msg);
  });
  setInterval(refreshSyncUi, 5000);

  function refreshOfflineBanner() {
    var el = $("offline-banner");
    if (!el) return;
    refreshSyncUi();
  }

  window.addEventListener("offline", function () {
    refreshOfflineBanner();
    toast("Hors ligne. Les transmissions restent sur ce téléphone.");
  });
  window.addEventListener("online", function () {
    refreshOfflineBanner();
    outboxTries = 0;
    if (unlocked && key && meta && (shareDirty || outboxGet().n > 0)) { shareDirty = true; persist(true); }
    toast("Réseau de retour. Synchronisation…");
    if (unlocked) { phCloudMiss = {}; setTimeout(phCloudSync, 2000); }
  });

  function showShareBanner() {
    if (!meta) return;
    if (meta.shareOk && meta.blobId) {
      $("share-banner").hidden = true;
      return;
    }
    if (sessionStorage.getItem(LS_SHARE_BANNER)) {
      $("share-banner").hidden = true;
      return;
    }
    $("share-banner").hidden = false;
  }
  $("share-dismiss").addEventListener("click", function () {
    sessionStorage.setItem(LS_SHARE_BANNER, "1");
    $("share-banner").hidden = true;
  });

  /* 1.99.32 : guide de démarrage. Il étend le tutoriel existant (même moteur, mêmes boutons) : 6 étapes au début,
     pour la personne qui crée son cabinet. Installation : bouton natif sur Android Chrome, étapes Safari sur iPhone ;
     sur iPhone, les notifications ne marchent que depuis l’icône de l’écran d’accueil. */
  function guideIsIosSafari() {
    var ua = navigator.userAgent || "";
    return isIosDevice() && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  }
  function guideInstallInfo() {
    if (isStandalone()) return { text: "L’appli est déjà sur l’écran d’accueil. Ouvrez-la toujours depuis son icône." };
    if (deferredInstall) {
      return { text: "Touchez « Installer l’appli » : Android l’ajoute à l’écran d’accueil en un geste.", act: "Installer l’appli", fn: tryInstallApp };
    }
    if (isIosDevice()) {
      if (!guideIsIosSafari()) return { text: "Ouvrez cette page dans Safari (pas dans Chrome), puis : Partager, « Sur l’écran d’accueil », Ajouter." };
      return { text: "Dans Safari :\n1. Touchez Partager (carré avec une flèche vers le haut ; s’il n’est pas visible, il est dans le menu ⋯).\n2. Touchez « Sur l’écran d’accueil » (faites défiler la liste si besoin).\n3. Touchez « Ajouter ».\nOuvrez ensuite Vydel depuis sa nouvelle icône." };
    }
    if (/Android/i.test(navigator.userAgent || "")) return { text: "Dans Chrome : menu ⋮ → « Installer l’appli » (ou « Ajouter à l’écran d’accueil »)." };
    return { text: "Ouvrez cette adresse sur votre téléphone (Chrome sur Android, Safari sur iPhone), puis installez l’appli sur l’écran d’accueil." };
  }
  function guideNotifInfo() {
    if (pushIsIos() && !pushIsStandalone()) {
      return { text: "Sur iPhone, les notifications ne marchent que depuis l’icône de l’écran d’accueil (iOS 16.4 ou plus). Installez d’abord l’appli, ouvrez-la depuis l’icône, puis acceptez la fenêtre « Autoriser les notifications »." };
    }
    return { text: "Acceptez la fenêtre « Autoriser les notifications » (ou Menu → Activer les notifications). Vous êtes prévenue d’une nouveauté dans le cabinet, sans nom ni texte." };
  }
  var GUIDE_STEPS = [
    { guide: true, tab: "tournee", sel: "#btn-add-home", soft: true, title: "Installer l’appli", info: guideInstallInfo },
    { guide: true, tab: "tournee", title: "Les notifications", info: guideNotifInfo },
    { guide: true, tab: "tournee", title: "Le PIN", text: "Le PIN (6 chiffres) ouvre Vydel sur ce téléphone : choisissez-le et retenez-le. On le donne à une collègue en personne, jamais par message. PIN oublié : le code de récupération (Menu → Sécurité)." },
    { guide: true, tab: "tournee", sel: "#btn-menu", soft: true, title: "Inviter des collègues", text: "Menu → Personnes du cabinet → Créer une invitation. Une invitation par personne : envoyez-la, puis donnez le PIN en personne.\nSans réponse ? Touchez « Renvoyer » sur l’invitation : n’en créez pas une seconde pour la même personne.\nUne invitation en trop se retire avec « Révoquer ».\nRemplaçants : 2 au plus, invitations en attente comprises. Si l’appli refuse une 3ᵉ invitation, révoquez d’abord une invitation en attente.\nLa personne invitée ouvre son appli Vydel, touche « Rejoindre avec une invitation », colle le lien ou tape le code, puis le PIN." },
    { guide: true, tab: "tournee", sel: "#list .card-tx-rapide", soft: true, title: "Transmission rapide", text: "L’icône bulle (Transmission rapide) sur la carte d’un patient, même fait/barré en fin de tournée : un mémo sur ce patient, visible par tout le cabinet dans Transmissions. Relais du passage, pas de diagnostic." },
    { guide: true, tab: "tournee", sel: "#list .card-tx-rapide", soft: true, title: "Relevés", text: "Dans cette fenêtre, l’icône « Relevé » : choisissez tension, pouls, glycémie, poids, fréquence respiratoire ou saturation, puis tapez la valeur. Les relevés s’affichent par patient dans Transmissions, pour tout le cabinet. Valeurs brutes, sans interprétation. L’icône « Photo » joint une photo au mémo (elle peut montrer le patient) : elle reste dans le cabinet, protégée par sa clé, et s’efface au bout de 90 jours." }
  ];
  var tutoActFn = null;
  var tutoHeldByRec = false;
  var TUTO_STEPS = GUIDE_STEPS.concat([
    { tab: "tournee", sel: "#tab-tournee", title: "Tournée", text: "C’est la liste du jour : seulement les patients à voir aujourd’hui." },
    { tab: "tournee", sel: "#scope-row", title: "Le jour, Tous, Inactifs", text: "Le jour (ex. Jeudi) = la tournée du jour. Tous = tout le cabinet. Inactifs = mis de côté." },
    { tab: "tournee", sel: "#search", title: "Rechercher", text: "Un seul champ en haut : tapez un nom, une adresse, un mot de transmission ou « ordonnance », tout est cherché d’un coup." },
    { tab: "tournee", sel: "#list .card-name", title: "Le nom du patient", text: "Prénom et nom. Touchez la fiche pour l’ouvrir (jours, n°, médecin, famille)." },
    { tab: "tournee", sel: "#list .card-jours", title: "Jours de passage", text: "L · M · V… = les jours où on passe. Rien d’écrit = tous les jours." },
    { tab: "tournee", sel: "#list .fait", title: "Fait", text: "Cochez quand le passage est fait. Ça se vide tout seul le lendemain. Pas obligatoire." },
    { tab: "tournee", sel: "#list .card-line.tel", title: "Téléphone", text: "Touchez le numéro : ça appelle (vous sortez un moment de l’appli)." },
    { tab: "tournee", sel: "#list .card-line.addr", title: "Adresse", text: "Touchez l’adresse : le GPS s’ouvre." },
    { tab: "tournee", sel: "#list .card-main", title: "Modifier", text: "Touchez le nom : la fiche s’ouvre, pour changer le nom, les jours, les n° ou l’adresse." },
    { tab: "tournee", sel: "#btn-add", title: "Ajouter un patient", text: "Le bouton rond « + » en bas à droite : ajouter une fiche. Décochez les jours sans passage, sinon la personne s’affiche tous les jours." },
    { tab: "transmissions", sel: "#tab-transmissions", title: "Transmissions", text: "Le relais du cabinet pour tout le monde. Pas un dossier médical, pas de diagnostic." },
    { tab: "transmissions", sel: "#tx-today-list", title: "Aujourd’hui", text: "Les transmissions du jour, par patient, et l’historique en dessous. Pour écrire : transmission rapide sur la carte du patient, ou dans sa fiche." },
    { tab: "planning", sel: "#tab-planning", title: "Planning", text: "Le mois du cabinet. Ça suit la date tout seul, rien à reset." },
    { tab: "planning", sel: "#plan-grid", title: "Le calendrier", text: "Touchez un jour pour le sélectionner, puis touchez un prénom en haut pour assigner ce jour à cette personne : c’est enregistré et coloré tout de suite. Appui long sur un prénom : changer sa couleur (une couleur déjà prise par un autre associé ne peut pas être reprise). Glissez le calendrier de droite à gauche pour passer au mois suivant, de gauche à droite pour revenir au mois précédent, comme le calendrier du téléphone." },
    { tab: "messages", sel: "#tab-messages", title: "Messages", text: "Le fil entre associées. Stickers, vocaux. Pastille rouge = du neuf." },
    { tab: "messages", sel: "#msg-composer", title: "Écrire", text: "Un message, un sticker ou un vocal. Ce n’est pas le lieu des retours appli." },
    { tab: "tournee", sel: "#btn-menu", title: "Menu", text: "Prénom, Question SAV, sauvegarde. N’effacez pas les données du site dans Safari." }
  ]);
  var tutoI = 0;
  var tutoPlaceTimer = null;

  function tutoDone() {
    try { localStorage.setItem(LS_TUTO, "1"); } catch (e) {}
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
    if ($("tuto-hole")) $("tuto-hole").hidden = true;
    setTab("tournee");
    setTimeout(maybeAskNotif, 400);
  }

  function placeTutoHole(sel) {
    var hole = $("tuto-hole");
    var card = $("tuto-card");
    if (!hole || !card) return;
    var el = sel ? document.querySelector(sel) : null;
    if (!el || el.hidden || (el.getClientRects && !el.getClientRects().length)) {
      hole.hidden = true;
      card.style.top = "28%";
      return;
    }
    try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e1) {}
    clearTimeout(tutoPlaceTimer);
    tutoPlaceTimer = setTimeout(function () {
      var r = el.getBoundingClientRect();
      var pad = 8;
      hole.hidden = false;
      hole.style.top = Math.max(6, r.top - pad) + "px";
      hole.style.left = Math.max(6, r.left - pad) + "px";
      hole.style.width = Math.min(window.innerWidth - 12, r.width + pad * 2) + "px";
      hole.style.height = (r.height + pad * 2) + "px";
      var ch = card.offsetHeight || 160;
      var below = window.innerHeight - r.bottom;
      var top;
      if (below > ch + 24) top = r.bottom + 12;
      else top = r.top - ch - 12;
      if (top < 10) top = 10;
      if (top + ch > window.innerHeight - 10) top = Math.max(10, window.innerHeight - ch - 10);
      card.style.top = top + "px";
    }, 260);
  }

  function showTutoStep() {
    if (tutoBusyModals().length) return;
    while (tutoI < TUTO_STEPS.length) {
      var cand = TUTO_STEPS[tutoI];
      if (!cand.sel) break;
      if (cand.tab) setTab(cand.tab);
      render();
      var el = document.querySelector(cand.sel);
      if (el || cand.soft) break;
      tutoI++;
    }
    var s = TUTO_STEPS[tutoI];
    if (!s) { tutoDone(); return; }
    if (s.tab) setTab(s.tab);
    render();
    if ($("tuto-stepn")) $("tuto-stepn").textContent = (s.guide ? "Démarrage · " : "") + (tutoI + 1) + " / " + TUTO_STEPS.length;
    if ($("tuto-title")) $("tuto-title").textContent = s.title;
    var tinfo = s.info ? s.info() : null;
    if ($("tuto-text")) $("tuto-text").textContent = tinfo ? tinfo.text : s.text;
    tutoActFn = tinfo && tinfo.act ? tinfo.fn : null;
    if ($("btn-tuto-act")) { $("btn-tuto-act").hidden = !(tinfo && tinfo.act); $("btn-tuto-act").textContent = (tinfo && tinfo.act) || ""; }
    if ($("btn-tuto-next")) $("btn-tuto-next").textContent = (tutoI === TUTO_STEPS.length - 1) ? "C’est bon" : "Suivant";
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-patient")) $("modal-patient").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = false;
    setBarsHidden(false);
    placeTutoHole(s.sel);
  }

  function openTuto() {
    if (tutoBusyModals().length) {
      (function wait(n) {
        if (!unlocked) return;
        if (tutoBusyModals().length && n < 1200) { setTimeout(function () { wait(n + 1); }, 400); return; }
        if (tutoBusyModals().length) return;
        openTuto();
      })(0);
      return;
    }
    tutoI = 0;
    listMode = "today";
    setTab("tournee");
    showTutoStep();
  }


  function tutoBusyModals() {
    return ["modal-rec", "modal-rec-use", "modal-prenom", "modal-confirm"].filter(function (id) {
      return $(id) && !$(id).hidden;
    });
  }

  var skipNotifOnce = false; /* 1.99.25 : nouveau cabinet : pas de fenêtre de notifications par-dessus la tournée vide ; elle viendra à l’ouverture suivante */
  function maybeAskTuto() {
    if (!unlocked) return;
    if (skipNotifOnce) { skipNotifOnce = false; return; }
    if (maybeStartOnboarding()) return;
    (function wait(n) {
      if (!unlocked) return;
      if (tutoBusyModals().length && n < 1200) { setTimeout(function () { wait(n + 1); }, 500); return; }
      if (tutoBusyModals().length) return;
      try {
        if (localStorage.getItem(LS_TUTO)) {
          maybeAskNotif();
          return;
        }
      } catch (e) {}
      openTuto();
    })(0);
  }

  if ($("btn-tuto")) $("btn-tuto").addEventListener("click", openTuto);
  if ($("btn-tuto-next")) $("btn-tuto-next").addEventListener("click", function () {
    tutoI++;
    showTutoStep();
  });
  if ($("btn-tuto-skip")) $("btn-tuto-skip").addEventListener("click", tutoDone);
  if ($("btn-tuto-act")) $("btn-tuto-act").addEventListener("click", function () { if (tutoActFn) tutoActFn(); });
  if ($("btn-guide-card")) $("btn-guide-card").addEventListener("click", openTuto);
  window.addEventListener("resize", function () {
    if (!$("modal-tuto") || $("modal-tuto").hidden) return;
    var s = TUTO_STEPS[tutoI];
    if (s) placeTutoHole(s.sel);
  });

  function maybeAskNotif() {
    if (pushSupported()) { schedulePushAsk(); return; } /* 1.99.4 : la fenêtre « Autoriser les notifications » remplace l’ancienne */
    if (!("Notification" in window)) return;
    if (Notification.permission === "granted" || Notification.permission === "denied") return;
    if (sessionStorage.getItem(LS_NOTIF_ASKED)) return;
    $("modal-notif").hidden = false;
  }
  $("btn-ask-notif").addEventListener("click", function () {
    $("modal-menu").hidden = true;
    $("modal-notif").hidden = false;
  });
  $("notif-later").addEventListener("click", function () {
    sessionStorage.setItem(LS_NOTIF_ASKED, "1");
    $("modal-notif").hidden = true;
  });
  $("notif-allow").addEventListener("click", function () {
    sessionStorage.setItem(LS_NOTIF_ASKED, "1");
    $("modal-notif").hidden = true;
    if (!("Notification" in window)) return;
    Notification.requestPermission().then(function (perm) {
      if (perm === "granted") toast("Notifications activées");
    });
  });

  /* IndexedDB : clé non extractible + noms seuls, pour le SW */
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbPut(k, v) {
    try {
      var db = await idbOpen();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(v, k);
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
    } catch (e) {}
  }

  async function idbDel(k) {
    try {
      var db = await idbOpen();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").delete(k);
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      db.close();
    } catch (e) {}
  }

  function syncWatchToIdb() {
    if (!unlocked || !key || !meta) return;
    refreshPushBtn();
    schedulePushAsk();
    pushRefresh();
    /* Le service worker ne lit plus l'état : aucune clé, aucun nom dans IndexedDB. */
    idbDel("cryptoKey");
    idbDel("watch");
  }

  function clearWatchKey() {
    idbDel("cryptoKey");
  }


  var deferredInstall = null;
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredInstall = e;
    refreshInstallBtn();
  });
  try {
    var dmq = window.matchMedia("(display-mode: standalone)");
    var onDm = function () { refreshInstallBtn(); };
    if (dmq.addEventListener) dmq.addEventListener("change", onDm);
    else if (dmq.addListener) dmq.addListener(onDm);
  } catch (e) {}
  window.addEventListener("appinstalled", function () {
    deferredInstall = null;
    refreshInstallBtn();
    toast("Ajoutée à l’écran d’accueil.");
  });
  if ($("btn-install")) $("btn-install").addEventListener("click", tryInstallApp);
  // Écran d'ouverture (aucun cabinet) : afficher le bouton tout de suite (Safari iPhone).
  refreshInstallBtn();
  if ($("btn-add-home")) $("btn-add-home").addEventListener("click", tryInstallApp);
  if ($("btn-ios-install-ok")) $("btn-ios-install-ok").addEventListener("click", function () {
    if ($("modal-ios-install")) $("modal-ios-install").hidden = true;
  });
  if ($("modal-ios-install")) $("modal-ios-install").addEventListener("click", function (e) {
    if (e.target === $("modal-ios-install")) $("modal-ios-install").hidden = true;
  });

  if ("serviceWorker" in navigator) {
    /* 1.99.45 : demander un stockage persistant au démarrage
       (best-effort : sans rien casser si le navigateur refuse),
       pour réduire le risque d'éviction du cache par iOS. */
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    navigator.serviceWorker.addEventListener("message", function (ev) {
      var msg = ev.data || {};
      if ((msg.type === "REMOTE_FAIT" || msg.type === "REMOTE_TX" || msg.type === "REMOTE_MSG" || msg.type === "REMOTE_PLANNING") && unlocked) {
        pullRemote(true);
      }
      if (msg.type === "ESSAI_J2" && unlocked) essaiSync(true);
      /* 1.99.43 : le nouveau service worker prévient la page quand il prend
         le contrôle — on applique la mise à jour tout de suite, sans attendre
         le prochain contrôle périodique. */
      if (msg.type === "NEW_VERSION" && msg.ver) {
        /* 1.99.44 : dire au service worker qu'on s'en occupe — rechargement
           tout seul, ou fenêtre si une fiche est ouverte — pour qu'il ne
           recharge pas la page de force par-dessus (le service worker
           recharge de force les pages qui ne répondent pas, c'est-à-dire
           celles restées sur une ancienne version). */
        try {
          if (navigator.serviceWorker && navigator.serviceWorker.controller) {
            var _formOpen = false;
            try { _formOpen = (typeof updateBusy === "function" && updateBusy()); } catch (e) {}
            navigator.serviceWorker.controller.postMessage({ type: _formOpen ? "DONT_NAVIGATE" : "UPDATE_ACK" });
          }
        } catch (e) {}
        autoApplyUpdate(String(msg.ver).replace("tournee-shell-", ""));
      }
    });
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      return Promise.all(regs.map(function (r) { return r.update(); }));
    }).then(function () {
      return navigator.serviceWorker.register("./sw.js?v=1.99.133-app", { updateViaCache: "none" });
    }).catch(function () {});
  }

  function renderTxResume() {
    var box = $("tx-resume");
    if (!box) return;
    // Accueil : plus de bulles / résumé transmissions (uniquement onglet Transmissions)
    box.innerHTML = "";
    box.hidden = true;
  }


  /* 1.99.1 : à l’ouverture de l’onglet Transmissions, on repart en haut (« Aujourd’hui », la plus récente),
     même si la tournée était défilée plus bas ou si un défilement doux était en cours. */
  function txScrollTop() {
    function top() {
      if (currentTab !== "transmissions") return;
      try { window.scrollTo({ top: 0, left: 0, behavior: "instant" }); } catch (e) { window.scrollTo(0, 0); }
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
      if ($("pane-transmissions")) $("pane-transmissions").scrollTop = 0;
      lastScrollY = 0;
    }
    top();
    requestAnimationFrame(function () { top(); requestAnimationFrame(top); });
  }
  /* simplification (menu regroupé) : un groupe sans entrée visible est caché ; il réapparaît dès qu’une de ses entrées revient. */
  function refreshMenuGroups() {
    ["menu-admin", "menu-abo-block", "menu-cabinets", "menu-notifs"].forEach(function (id) {
      var g = document.getElementById(id);
      if (!g) return;
      var any = Array.prototype.some.call(g.querySelectorAll("button, p.hint"), function (el) { return !el.hidden; });
      if (g.hidden !== !any) g.hidden = !any;
    });
  }
  (function () {
    var mm = document.getElementById("modal-menu");
    if (!mm || typeof MutationObserver === "undefined") return;
    refreshMenuGroups();
    new MutationObserver(function (recs) {
      for (var i = 0; i < recs.length; i++) {
        var t = recs[i].target;
        if (t && t.classList && !t.classList.contains("menu-group") && t.id !== "menu-admin") { refreshMenuGroups(); return; }
      }
    }).observe(mm, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  })();
  function setTab(name) {
    if (name !== "transmissions" && name !== "planning" && name !== "messages") name = "tournee";
    var prevTab = currentTab;
    currentTab = name;
    document.documentElement.classList.toggle("tab-tournee", currentTab === "tournee");
    if (unlocked && key) touchPresence(false);
    if (currentTab === "tournee" && prevTab !== "tournee") {
      listMode = "today";
      syncScope();
    }
    fillDayStrip();
    $("pane-tournee").hidden = currentTab !== "tournee";
    $("pane-transmissions").hidden = currentTab !== "transmissions";
    if ($("pane-planning")) $("pane-planning").hidden = currentTab !== "planning";
    if ($("pane-messages")) $("pane-messages").hidden = currentTab !== "messages";
    $("tab-tournee").classList.toggle("active", currentTab === "tournee");
    $("tab-transmissions").classList.toggle("active", currentTab === "transmissions");
    if ($("tab-planning")) $("tab-planning").classList.toggle("active", currentTab === "planning");
    if ($("tab-messages")) $("tab-messages").classList.toggle("active", currentTab === "messages");
    $("tab-tournee").setAttribute("aria-selected", currentTab === "tournee" ? "true" : "false");
    $("tab-transmissions").setAttribute("aria-selected", currentTab === "transmissions" ? "true" : "false");
    if ($("tab-planning")) $("tab-planning").setAttribute("aria-selected", currentTab === "planning" ? "true" : "false");
    if ($("tab-messages")) $("tab-messages").setAttribute("aria-selected", currentTab === "messages" ? "true" : "false");
    $("fab-bar").hidden = currentTab !== "tournee";
    lastScrollY = 0;
    setBarsHidden(false);
    if ($("search-row")) $("search-row").hidden = currentTab !== "tournee";
    /* Masquer la puce mode voiture hors de l’accueil (liste). */
    if ($("car-chip")) $("car-chip").hidden = currentTab !== "tournee";
    if (currentTab === "transmissions") {
      $("app-title").textContent = "Transmissions";
      $("counter").classList.remove("counter-plan", "counter-hist");
      $("counter").textContent = "Historique";
      $("counter").hidden = false;
      updateDayCountBadge("today", 0, 0);
      renderTransmissions();
      markTxSeen();
      txScrollTop();
    } else if (currentTab === "planning") {
      $("app-title").textContent = "Planning";
      $("counter").textContent = monthLabel(planYear, planMonth);
      $("counter").hidden = false;
      renderPlanning();
    } else if (currentTab === "messages") {
      $("app-title").textContent = "Messages";
      $("counter").textContent = localDisplayName() || "Cabinet";
      $("counter").hidden = false;
      renderMessages();
      scrollMsgBottom();
      markMessagesSeen();
    } else {
      $("app-title").textContent = "Vydel";
      $("counter").hidden = false;
      render();
      armOpenScroll(800);
    }
    refreshTopbarCount();
  }

  var lastScrollY = 0;
  var barsHidden = false;
  function setBarsHidden(hide) {
    barsHidden = !!hide;
    if ($("tabbar")) $("tabbar").classList.toggle("tabbar-hide", barsHidden);
    if ($("fab-bar")) $("fab-bar").classList.toggle("tabbar-hide", barsHidden && currentTab === "tournee");
  }
  function onScrollHide(el) {
    if (!el) return;
    var y = el.scrollTop || 0;
    var dy = y - lastScrollY;
    lastScrollY = y;
    if (y < 24) { setBarsHidden(false); return; }
    if (dy > 8) setBarsHidden(true);
    else if (dy < -8) setBarsHidden(false);
  }
  window.addEventListener("scroll", function () {
    if (autoScrolling) return;
    var y = window.scrollY || document.documentElement.scrollTop || 0;
    var dy = y - lastScrollY;
    lastScrollY = y;
    if (y < 24) { setBarsHidden(false); return; }
    if (dy > 8) setBarsHidden(true);
    else if (dy < -8) setBarsHidden(false);
  }, { passive: true });
  document.addEventListener("scroll", function (e) {
    var t = e.target;
    if (!t || t === document || t === document.documentElement || t === document.body) return;
    if (t.scrollTop === undefined) return;
    onScrollHide(t);
  }, true);

  $("tab-tournee").addEventListener("click", function () { setTab("tournee"); });
  $("tab-transmissions").addEventListener("click", function () { setTab("transmissions"); });
  if ($("tab-planning")) $("tab-planning").addEventListener("click", function () { setTab("planning"); });
  if ($("tab-messages")) $("tab-messages").addEventListener("click", function () { setTab("messages"); });


  function localDisplayName() {
    try { return String(localStorage.getItem(LS_NAME) || "").trim(); } catch (e) { return ""; }
  }

  function setLocalDisplayName(n) {
    n = String(n || "").trim();
    if (n.length > 24) n = n.slice(0, 24);
    try { localStorage.setItem(LS_NAME, n); } catch (e) {}
    return n;
  }

  function msgDayKey(t) {
    var d = new Date(t || 0);
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) m = "0" + m;
    if (day.length < 2) day = "0" + day;
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function formatTimeHm(t) {
    var d = new Date(t || 0);
    var h = String(d.getHours());
    var min = String(d.getMinutes());
    if (h.length < 2) h = "0" + h;
    if (min.length < 2) min = "0" + min;
    return h + ":" + min;
  }

  function setPrenomModalRequired(on) {
    prenomRequired = !!on;
    if ($("btn-cancel-prenom")) $("btn-cancel-prenom").hidden = prenomRequired;
    if ($("prenom-title")) $("prenom-title").textContent = prenomRequired ? "Votre prénom" : "Mon prénom";
    if ($("prenom-hint")) {
      $("prenom-hint").textContent = prenomRequired
        ? "Une fois, sur ce téléphone. Ensuite l’appli vous dira bonjour avec ce prénom."
        : "Affiché dans le fil du cabinet, sur ce téléphone.";
    }
  }

  function maybeAskPrenom() {
    if (!unlocked) return;
    if (localDisplayName()) return;
    setPrenomModalRequired(true);
    openPrenomModal(false);
  }

  function openPrenomModal(thenSend) {
    prenomThenSend = !!thenSend;
    if (!prenomRequired) setPrenomModalRequired(false);
    var inp = $("f-display-name");
    if (inp) inp.value = localDisplayName();
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-prenom")) $("modal-prenom").hidden = false;
    try { onbPrenomSync(); } catch (eO) {}
    if (inp) setTimeout(function () { try { inp.focus(); } catch (e) {} }, 80);
  }

  function closePrenomModal() {
    if (prenomRequired) return;
    if ($("modal-prenom")) $("modal-prenom").hidden = true;
    if ($("modal-feedback")) $("modal-feedback").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
    prenomThenSend = false;
  }

  function savePrenom() {
    var inp = $("f-display-name");
    var raw = String(inp ? inp.value : "").trim();
    var cur = localDisplayName();
    if (!raw) {
      if (inp) inp.focus();
      toast("Indiquez un prénom.");
      return;
    }
    if (cur && isReservedName(raw) && foldName(raw) !== foldName(cur)) {
      toast("Ce prénom est réservé.");
      return;
    }
    if (isBlockedName(raw)) {
      toast("Ce prénom n’a plus accès.");
      return;
    }
    /* Ne pas prendre le prénom d'un administrateur existant en changeant de prénom,
       ni en arrivant comme associé/remplaçant. « Déjà membre » (2e téléphone de
       l'administrateur) reste possible : l'invitation et le PIN font foi. */
    var rawIsAdmin = rosterRole(raw) === "admin" || isAdminName(raw);
    if (rawIsAdmin && foldName(raw) !== foldName(cur || "") && (cur || joinRolePending())) {
      toast("Ce prénom est celui d’un administrateur du cabinet. Choisissez-en un autre (ex. Léa M.).");
      return;
    }
    if (!acceptSeatName(raw, cur)) return;
    var n = setLocalDisplayName(raw);
    try { registerJoinRole(); } catch (eJR) {}
    var thenSend = prenomThenSend;
    var wasRequired = prenomRequired;
    if (wasRequired && onbNewCab() && secu && !(state && state.rec && state.rec.id)) setTimeout(function(){ createRecoveryCode(true); }, 350);
    setPrenomModalRequired(false);
    if ($("modal-prenom")) $("modal-prenom").hidden = true;
    if ($("modal-feedback")) $("modal-feedback").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
    prenomThenSend = false;
    fillHello();
    touchPresence(true);
    if (currentTab === "messages") {
      $("counter").textContent = n;
      renderMessages();
    }
    if (thenSend) sendMessage();
    if (wasRequired) setTimeout(maybeAskTuto, 500);
  }

  /* 1.99.128-app : ouverture Messages en bas du fil, sur les derniers
     messages (demande Fabien). La page entière défile aussi
     (#screen-app en min-height, la liste grandit avec le contenu) :
     descendre seulement #msg-list laissait l'ouverture sur le
     premier message. On descend donc la liste ET la fenêtre,
     répété après mise en page (rAF + délais pour les vocaux).
     Uniquement sur l'onglet Messages : une synchro reçue sur un
     autre écran ne fait jamais sauter la page. */
  function scrollMsgBottom() {
    var list = $("msg-list");
    if (!list || currentTab !== "messages") return;
    function go() {
      if (currentTab !== "messages") return;
      list.scrollTop = list.scrollHeight;
      var doc = document.scrollingElement || document.documentElement;
      var y = Math.max(doc ? doc.scrollHeight : 0,
                       document.body ? document.body.scrollHeight : 0);
      try { window.scrollTo({ top: y, left: 0, behavior: "instant" }); }
      catch (e) { window.scrollTo(0, y); }
      if (doc) doc.scrollTop = y;
      lastScrollY = window.scrollY || y;
      setBarsHidden(false);
    }
    go();
    requestAnimationFrame(function () { go(); requestAnimationFrame(go); });
    setTimeout(go, 60);
    setTimeout(go, 180);
  }

  function deleteOwnMessage(id) {
    ensureTx();
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    var me = localDisplayName();
    var i;
    for (i = 0; i < state.messages.length; i++) {
      var m = state.messages[i];
      if (!m || m.id !== id) continue;
      if (m.from !== me) return;
      if (m.deletedAt) return;
      m.deletedAt = Date.now();
      m.text = "";
      delete m.sticker;
      persist(true);
      renderMessages();
      return;
    }
  }

  function bindMsgHold(el, id) {
    var hold = null;
    function start() {
      if (hold) clearTimeout(hold);
      hold = setTimeout(function () {
        hold = null;
        deleteOwnMessage(id);
      }, 550);
    }
    function stop() {
      if (hold) { clearTimeout(hold); hold = null; }
    }
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("mousedown", start);
    el.addEventListener("touchend", stop);
    el.addEventListener("touchcancel", stop);
    el.addEventListener("mouseup", stop);
    el.addEventListener("mouseleave", stop);
  }

  function ensureMsgSeen() {
    try {
      if (localStorage.getItem(LS_MSG_SEEN) == null) {
        localStorage.setItem(LS_MSG_SEEN, String(Date.now()));
      }
    } catch (e) {}
  }

  function msgSeenAt() {
    try { return Number(localStorage.getItem(LS_MSG_SEEN) || 0) || 0; } catch (e) { return 0; }
  }

  function markMessagesSeen() {
    try { localStorage.setItem(LS_MSG_SEEN, String(Date.now())); } catch (e) {}
    updateMsgBadge();
  }

  function unreadMsgCount() {
    if (!state.messages) return 0;
    var seen = msgSeenAt();
    var me = localDisplayName();
    var n = 0;
    var i;
    for (i = 0; i < state.messages.length; i++) {
      var m = state.messages[i];
      if (!m || m.deletedAt) continue;
      if (me && m.from === me) continue;
      if ((m.t || 0) > seen) n++;
    }
    return n;
  }

  function syncAppBadge() {
    var n = 0;
    try { n = unreadMsgCount() + unreadTxCount(); } catch (e) { n = 0; }
    try {
      if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(Math.min(n, 99));
      else if (navigator.clearAppBadge) navigator.clearAppBadge();
    } catch (e2) {}
  }

  function updateMsgBadge() {
    var el = $("badge-messages");
    if (el) {
      if (currentTab === "messages") {
        el.hidden = true;
        el.textContent = "";
      } else {
        var n = unreadMsgCount();
        if (!n) {
          el.hidden = true;
          el.textContent = "";
        } else {
          el.hidden = false;
          el.textContent = n > 9 ? "9+" : String(n);
        }
      }
    }
    updateTxBadge();
  }

  function ensureTxSeen() {
    try {
      if (localStorage.getItem(LS_TX_SEEN) == null) {
        localStorage.setItem(LS_TX_SEEN, String(Date.now()));
      }
    } catch (e) {}
  }

  function txSeenAt() {
    try { return Number(localStorage.getItem(LS_TX_SEEN) || 0) || 0; } catch (e) { return 0; }
  }

  function markTxSeen() {
    try { localStorage.setItem(LS_TX_SEEN, String(Date.now())); } catch (e) {}
    updateTxBadge();
  }

  function unreadTxCount() {
    ensureTx();
    var seen = txSeenAt();
    var me = localDisplayName();
    var n = 0;
    Object.keys(state.transmissions || {}).forEach(function (day) {
      var rec = state.transmissions[day];
      liveTxItems(rec).forEach(function (it) {
        if (me && it.from === me) return;
        if ((it.updatedAt || it.t || 0) > seen) n++;
      });
      if (rec && String(rec.text || "").trim() && (rec.updatedAt || 0) > seen) n++;
    });
    return n;
  }

  function updateTxBadge() {
    var el = $("badge-tx");
    if (el) {
      if (currentTab === "transmissions") {
        el.hidden = true;
        el.textContent = "";
      } else {
        var n = unreadTxCount();
        if (!n) {
          el.hidden = true;
          el.textContent = "";
        } else {
          el.hidden = false;
          el.textContent = n > 9 ? "9+" : String(n);
        }
      }
    }
    syncAppBadge();
  }


  var lastPresencePing = 0;
  var presenceTimer = null;

  function formatLastSeen(ts) {
    var d = Date.now() - (Number(ts) || 0);
    if (d < 90000) return "à l’instant";
    if (d < 3600000) return "il y a " + Math.max(1, Math.round(d / 60000)) + " min";
    if (d < 86400000) return "il y a " + Math.max(1, Math.round(d / 3600000)) + " h";
    if (d < 172800000) return "hier";
    return "il y a " + Math.max(2, Math.round(d / 86400000)) + " j";
  }

  function isHiddenPresence(n) {
    var f = foldName(n);
    // Comptes techniques / agents : jamais dans la ligne de présence
    return f === "developpeur" || f === "pepper";
  }

  function scrubHiddenPresence() {
    if (!state.presence) return false;
    var changed = false;
    Object.keys(state.presence).forEach(function (n) {
      if (isHiddenPresence(n)) {
        delete state.presence[n];
        changed = true;
      }
    });
    return changed;
  }

  function touchPresence(force) {
    if (!unlocked || !key) return;
    var name = localDisplayName();
    if (!name) return;
    if (isHiddenPresence(name)) {
      ensureTx();
      if (scrubHiddenPresence()) persist(false);
      renderPresence();
      return;
    }
    ensureTx();
    if (!state.presence) state.presence = {};
    scrubHiddenPresence();
    var f = foldName(name);
    Object.keys(state.presence).forEach(function (n) {
      if (n !== name && foldName(n) === f) delete state.presence[n];
    });
    var now = Date.now();
    state.presence[name] = now;
    renderPresence();
    if (!force && lastPresencePing && now - lastPresencePing < 60000) return;
    lastPresencePing = now;
    shareDirty = true;
    if (force) {
      persist(true);
      scheduleMqttFlush();
    } else {
      persist(false);
      if (!mqttLive) scheduleMqttFlush();
    }
  }

  function startPresencePulse() {
    if (presenceTimer) clearInterval(presenceTimer);
    var ticks = 0;
    presenceTimer = setInterval(function () {
      if (!unlocked) return;
      ticks += 1;
      // force publish toutes les ~2 min ; sinon refresh local + publish throttlé
      touchPresence(ticks % 3 === 0);
      if (secu && secuAck()) persist(false);
      checkSecuClose();
    }, 40000);
    touchPresence(true);
  }

  function stopPresencePulse() {
    if (presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
  }

  function renderPresence() {
    /* Présences non affichées sous « Bonjour » + citation.
       Les données de présence restent collectées (touchPresence) : personnes du cabinet, planning, « Lu par ». */
    ensureTx();
    if (!state.presence) state.presence = {};
    if (scrubHiddenPresence() && unlocked && key) persist(false);
  }

  function isMsgGone(m) {
    return !!(m && m.deletedAt && (Date.now() - m.deletedAt) >= MSG_GONE_MS);
  }

  function scheduleMsgGoneSweep() {
    if (msgGoneTimer) { clearTimeout(msgGoneTimer); msgGoneTimer = null; }
    var now = Date.now();
    var next = 0;
    (state.messages || []).forEach(function (m) {
      if (!m || !m.deletedAt) return;
      if (now - m.deletedAt >= MSG_GONE_MS) return;
      var at = m.deletedAt + MSG_GONE_MS;
      if (!next || at < next) next = at;
    });
    if (!next) return;
    msgGoneTimer = setTimeout(function () {
      msgGoneTimer = null;
      if (currentTab === "messages") renderMessages();
      else scheduleMsgGoneSweep();
    }, Math.max(250, next - Date.now() + 40));
  }

  function renderMessages() {
    ensureTx();
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    var list = $("msg-list");
    if (!list) return;
    if (currentTab === "messages" && $("counter")) {
      $("counter").textContent = localDisplayName() || "Cabinet";
    }
    list.innerHTML = "";
    var me = localDisplayName();
    var lastDay = "";
    var msgs = state.messages.filter(function (m) { return m && m.id && !isMsgGone(m); });
    if (!msgs.length) {
      list.appendChild(emptyCheck("Rien en attente", "Aucun message. Dites bonjour au cabinet."));
    }
    msgs.forEach(function (m) {
      if (!m || !m.id) return;
      var day = msgDayKey(m.t);
      if (day !== lastDay) {
        lastDay = day;
        var sep = document.createElement("div");
        sep.className = "msg-day";
        sep.textContent = formatDateFr(day);
        list.appendChild(sep);
      }
      var mine = !!(me && m.from === me);
      var row = document.createElement("div");
      row.className = "msg-row " + (mine ? "own" : "other");
      /* Variante A : couleur synchronisée de l'associé (peopleColors),
         pastel en fond de bulle, couleur franche prénom + initiale. */
      var msgColor = planColor(m.from || "Cabinet");
      row.style.setProperty("--msg-strong", msgColor.strong);
      row.style.setProperty("--msg-pastel", msgColor.pastel || msgColor.bg);
      var meta = document.createElement("div");
      meta.className = "msg-meta";
      var metaFrom = document.createElement("span");
      metaFrom.className = "msg-from";
      metaFrom.textContent = m.from || "Cabinet";
      var metaTime = document.createElement("span");
      metaTime.className = "msg-time";
      metaTime.textContent = formatTimeHm(m.t);
      meta.appendChild(metaFrom);
      meta.appendChild(metaTime);
      var wrap = document.createElement("div");
      wrap.className = "msg-bubble-wrap";
      if (!mine) {
        var avatar = document.createElement("div");
        avatar.className = "msg-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = String(m.from || "C").trim().charAt(0).toUpperCase() || "C";
        wrap.appendChild(avatar);
      }
      var bubble = document.createElement("div");
      bubble.className = "msg-bubble" + (m.deletedAt ? " deleted" : "") + (m.kind === "sticker" && !m.deletedAt ? " sticker" : "");
      if (m.deletedAt) {
        bubble.textContent = "Message supprimé";
      } else if (m.kind === "sticker") {
        bubble.textContent = m.sticker || "👍";
      } else if (m.kind === "voice") {
        var url = voiceUrl(m.voiceId);
        if (url) {
          var au = document.createElement("audio");
          au.controls = true;
          au.preload = "metadata";
          au.setAttribute("playsinline", "true");
          au.src = url;
          bubble.appendChild(au);
        } else {
          bubble.textContent = "Vocal en cours de synchro…";
        }
      } else {
        bubble.textContent = m.text || "";
      }
      if (m.kind === "sticker" && !m.deletedAt) {
        meta.className = "msg-meta msg-meta-sticker";
        row.appendChild(meta);
      } else {
        bubble.insertBefore(meta, bubble.firstChild);
      }
      wrap.appendChild(bubble);
      if (mine && !m.deletedAt) {
        var x = document.createElement("button");
        x.type = "button";
        x.className = "msg-x";
        x.setAttribute("aria-label", "Supprimer");
        x.textContent = "×";
        x.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          deleteOwnMessage(m.id);
        });
        wrap.appendChild(x);
        bindMsgHold(row, m.id);
      }
      row.appendChild(wrap);
      list.appendChild(row);
    });
    scheduleMsgGoneSweep();
    /* Nouveau message (envoi, sticker, vocal, synchro) : en bas du fil. */
    scrollMsgBottom();
    updateMsgBadge();
  }

  function sendMessage() {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(true);
      return;
    }
    var el = $("msg-input");
    var text = el ? String(el.value || "").trim() : "";
    if (!text) return;
    if (text.length > 400) text = text.slice(0, 400);
    ensureTx();
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    state.messages.push({
      id: uid(),
      from: name.slice(0, 24),
      text: text,
      t: Date.now()
    });
    if (state.messages.length > 300) {
      state.messages = state.messages.slice(state.messages.length - 300);
    }
    if (el) el.value = "";
    persist(true);
    pushPing("msg");
    renderMessages();
  }

  var MSG_STICKERS = ["👍", "❤️", "🙏", "🚗", "😅", "✅"];

  function needPrenomThen(fn) {
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return false;
    }
    fn();
    return true;
  }

  function pushCabinetMsg(extra) {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return null;
    }
    ensureTx();
    if (!state.messages) state.messages = [];
      if (!state.presence) state.presence = {};
      if (!state.blocked) state.blocked = {};
    var m = {
      id: uid(),
      from: name.slice(0, 24),
      text: "",
      t: Date.now()
    };
    if (extra) {
      Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    }
    state.messages.push(m);
    if (state.messages.length > 300) {
      state.messages = state.messages.slice(state.messages.length - 300);
    }
    persist(true);
    pushPing("msg");
    renderMessages();
    return m;
  }

  function sendSticker(emo) {
    pushCabinetMsg({ kind: "sticker", sticker: emo });
  }

  async function addMsgVoice(buf, mime, dur) {
    if (!unlocked || !key) return;
    if (!buf || buf.byteLength > VOIX_MAX_BYTES) {
      toast("Vocal trop lourd. Raccourcis-le.");
      return;
    }
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    var id = uid();
    voiceBlobs[id] = { mime: mime || "audio/webm", b64: b64(buf) };
    await publishVoice(id);
    pushCabinetMsg({ kind: "voice", voiceId: id, dur: dur || 0 });
    toast("Vocal envoyé");
  }

  function fillStickers() {
    var box = $("msg-stickers");
    if (!box || box.getAttribute("data-ready")) return;
    box.setAttribute("data-ready", "1");
    MSG_STICKERS.forEach(function (e) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "msg-sticker";
      b.textContent = e;
      b.setAttribute("aria-label", "Sticker");
      b.addEventListener("click", function () { sendSticker(e); });
      box.appendChild(b);
    });
  }
  fillStickers();

  function foldName(n) {
    n = String(n || "").toLowerCase().trim();
    n = n.replace(/[àáâä]/g, "a").replace(/[èéêë]/g, "e").replace(/[ìíîï]/g, "i");
    n = n.replace(/[òóôö]/g, "o").replace(/[ùúûü]/g, "u").replace(/ç/g, "c");
    return n.replace(/\s+/g, "");
  }

  function isAdminFold(f) {
    return false; /* vydel-app : aucun administrateur par prénom */
  }

  function seatPlanOn() {
    return !!(state && state.cabinetMode === "split");
  }

  function rosterRole(n) {
    ensureTx();
    var f = foldName(n);
    if (!f) return "";
    var hit = "";
    (state.roster || []).forEach(function (rec) {
      if (rec && foldName(rec.name) === f) hit = rec.role === "admin" ? "admin" : "collab";
    });
    return hit;
  }

  function rosterCount(role) {
    ensureTx();
    var n = 0;
    (state.roster || []).forEach(function (rec) {
      if (!rec || !rec.name || isHiddenPresence(rec.name)) return;
      if (isBlockedName(rec.name)) return;
      var r = rec.role === "admin" ? "admin" : "collab";
      if (r === role) n++;
    });
    return n;
  }

  function upsertRoster(name, role) {
    ensureTx();
    var clean = String(name || "").trim().slice(0, 24);
    var f = foldName(clean);
    if (!f || isHiddenPresence(clean)) return false;
    var next = [];
    var found = false;
    (state.roster || []).forEach(function (rec) {
      if (!rec || !rec.name) return;
      if (foldName(rec.name) === f) {
        found = true;
        next.push({ name: clean, role: role, t: Date.now() });
      } else next.push(rec);
    });
    if (!found) next.push({ name: clean, role: role, t: Date.now() });
    state.roster = next;
    return true;
  }

  function dropRoster(name) {
    ensureTx();
    var f = foldName(name);
    state.roster = (state.roster || []).filter(function (rec) {
      return rec && foldName(rec.name) !== f;
    });
  }

  function renameRoster(from, to) {
    if (!seatPlanOn()) return;
    var role = rosterRole(from);
    if (!role) return;
    dropRoster(from);
    upsertRoster(to, role);
  }

  function ensureSeatForMe() {
    if (!seatPlanOn() || !unlocked) return;
    var me = localDisplayName();
    if (!me || isHiddenPresence(me) || isDevPhone()) return;
    if (rosterRole(me)) return;
    if (rosterCount("admin") === 0) {
      upsertRoster(me, "admin");
      persist(true);
    }
  }

  function acceptSeatName(raw, cur) {
    if (!seatPlanOn() || isHiddenPresence(raw) || isDevPhone()) return true;
    if (isReservedName(raw) && foldName(raw) !== foldName(cur || "")) {
      toast("Ce prénom est réservé.");
      return false;
    }
    var jr = joinRolePending();
    if (jr && !cur && rosterCount("admin") > 0) {
      /* 1.99.12 : nouvel arrivant (associé ou remplaçant) — un prénom déjà connu du cabinet est refusé */
      if (rosterRole(raw) || roleOf(raw)) {
        toast("Ce prénom est déjà utilisé dans ce cabinet. Choisissez-en un autre (ex. Léa M.), ou revenez en arrière et choisissez « Déjà membre ».");
        return false;
      }
      return true;
    }
    var role = rosterRole(raw);
    if (role) {
      if (role === "admin" && cur && foldName(cur) !== foldName(raw)) {
        toast("Ce prénom est celui d’un administrateur du cabinet. Choisissez-en un autre (ex. Léa M.).");
        return false;
      }
      if (cur && foldName(cur) !== foldName(raw)) renameRoster(cur, raw);
      return true;
    }
    if (roleOf(raw) && cur && foldName(cur) === foldName(raw)) return true;
    if (rosterCount("admin") === 0) {
      upsertRoster(raw, "admin");
      return true;
    }
    toast("Un administrateur doit d’abord ajouter ce prénom. 2 administrateurs et 3 collaborateurs maximum.");
    return false;
  }

  function seatLocked() {
    if (!seatPlanOn() || !unlocked) return false;
    var me = localDisplayName();
    if (!me || isHiddenPresence(me) || isDevPhone()) return false;
    if (rosterRole(me)) return false;
    if (roleOf(me)) return false; /* 1.99.12 : arrivée déclarée → porte « rôle » (roleGate) */
    return rosterCount("admin") > 0;
  }

  function addSeatPerson(name, role) {
    if (!isAdmin() || isKicked()) {
      toast("Seul un administrateur peut ajouter.");
      return;
    }
    var clean = String(name || "").trim().slice(0, 24);
    if (!clean) {
      toast("Indiquez un prénom.");
      return;
    }
    if (isHiddenPresence(clean) || isReservedName(clean)) {
      toast("Ce prénom est réservé.");
      return;
    }
    if (rosterRole(clean)) {
      toast("Ce prénom est déjà dans le cabinet.");
      return;
    }
    role = role === "admin" ? "admin" : "collab";
    if (role === "admin" && rosterCount("admin") >= 2) {
      toast("2 administrateurs maximum.");
      return;
    }
    if (role === "collab" && rosterCount("collab") >= 3) {
      toast("3 collaborateurs maximum.");
      return;
    }
    upsertRoster(clean, role);
    if (state.blocked && state.blocked[foldName(clean)]) {
      state.blocked[foldName(clean)].on = false;
      state.blocked[foldName(clean)].t = Date.now();
    }
    persist(true);
    renderStaff();
    toast(clean + " ajouté" + (role === "admin" ? " comme administrateur." : " comme collaborateur."));
  }


  function isDevPhone() {
    return false; /* vydel-app : pas de téléphone « Développeur » */
  }

  function isAdminName(n) {
    return isAdminFold(foldName(n));
  }

  function isReservedName(n) {
    var f = foldName(n);
    return f === "developpeur" || isAdminFold(f);
  }

  function isAdmin() {
    if (isDevPhone()) return true;
    if (seatPlanOn()) return rosterRole(localDisplayName()) === "admin";
    return isAdminName(localDisplayName());
  }

  function isBlockedName(n) {
    if (!n || isReservedName(n)) return false;
    ensureTx();
    var rec = (state.blocked || {})[foldName(n)];
    return !!(rec && rec.on);
  }

  function isKicked() {
    return unlocked && !!localDisplayName() && (isBlockedName(localDisplayName()) || !!roleGate());
  }

  function applyAccessGate() {
    var kicked = isKicked() || seatLocked();
    var rg = unlocked && localDisplayName() && !isBlockedName(localDisplayName()) ? roleGate() : null;
    renderRoleGate(rg);
    if ($("kicked-text")) {
      $("kicked-text").textContent = (seatLocked() && !isKicked())
        ? "Un administrateur doit d’abord ajouter ce prénom. 2 administrateurs et 3 collaborateurs maximum."
        : (seatPlanOn()
          ? "Un administrateur a retiré cet accès."
          : "Un administrateur a retiré cet accès.");
    }
    if ($("modal-kicked")) $("modal-kicked").hidden = !kicked || !!rg;
    if ($("btn-staff")) $("btn-staff").hidden = !isAdmin() || kicked;
    if ($("btn-invite-menu")) $("btn-invite-menu").hidden = !isAdmin() || kicked;
    if ($("btn-admin-recovery")) $("btn-admin-recovery").hidden = !canAdminRecoveryInvite();
    if ($("btn-transfer-app")) $("btn-transfer-app").hidden = !canTransferToApp();
    if ($("btn-kicked-recovery")) $("btn-kicked-recovery").hidden = !canAdminRecoveryInvite();
    if ($("btn-beta-mint")) $("btn-beta-mint").hidden = !isAdmin() || kicked;
    if ($("btn-change-pin")) $("btn-change-pin").hidden = !isAdmin() || kicked;
    if ($("menu-archives")) $("menu-archives").hidden = !isAdmin() || kicked;
    if (kicked) {
      if ($("list")) $("list").innerHTML = "";
      if ($("msg-list")) $("msg-list").innerHTML = "";
      if ($("tx-history")) $("tx-history").innerHTML = "";
    }
  }

  function staffNames() {
    ensureTx();
    var map = {};
    function add(n, role) {
      n = String(n || "").trim().slice(0, 24);
      if (!n) return;
      var f = foldName(n);
      if (!f || f === "developpeur") return;
      if (!map[f]) map[f] = { name: n, role: role || "asso", seen: 0 };
      if (role === "admin") map[f].role = "admin";
      if (role === "dev") map[f].role = "dev";
    }
    if (seatPlanOn()) {
      (state.roster || []).forEach(function (rec) {
        if (!rec || !rec.name || isHiddenPresence(rec.name)) return;
        add(rec.name, rec.role === "admin" ? "admin" : "collab");
      });
    }
    if (!seatPlanOn()) Object.keys(state.presence || {}).forEach(function (n) { add(n, isAdminName(n) ? "admin" : "asso"); });
    if (!seatPlanOn()) (state.messages || []).forEach(function (m) {
      if (m && m.from) add(m.from, isAdminName(m.from) ? "admin" : "asso");
    });
    Object.keys(state.blocked || {}).forEach(function (k) {
      var rec = state.blocked[k];
      if (rec && rec.name) add(rec.name, "asso");
    });
    Object.keys(state.roles || {}).forEach(function (k) {
      var r = state.roles[k];
      if (r && r.name && r.st !== "wait" && r.st !== "no") add(r.name, "collab");
    });
    var me = localDisplayName();
    if (!seatPlanOn() && me && foldName(me) !== "developpeur") add(me, isAdminName(me) ? "admin" : "asso");
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.sort(function (a, b) {
      var ra = a.role === "admin" || a.role === "dev" ? 0 : 1;
      var rb = b.role === "admin" || b.role === "dev" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, "fr");
    });
    return list;
  }

  /* 1.99.51 : vrai si la personne a utilisé au moins une invitation de remplaçant (v2, pas d’invitation d’associé) et n’a pas d’entrée de rôle.
     Sans cette preuve (ancien membre arrivé avec le PIN, collaborateur ajouté à la main), le libellé ne change pas. Ne modifie aucune donnée. */
  function usedOnlyRempInvite(n) {
    var f = foldName(n), remp = false, assoc = false;
    if (!f) return false;
    (state.invites || []).forEach(function (inv) {
      if (!inv || !inv.code || !inv.usedAt || !inv.usedBy || isLegacyInvite(inv) || foldName(inv.usedBy) !== f) return;
      if (inv.role === "assoc") assoc = true; else remp = true;
    });
    return remp && !assoc;
  }

  function renderStaff() {
    var names = staffNames();
    function fill(box) {
    if (!box) return;
    box.innerHTML = "";
    names.forEach(function (p) {
      var row = document.createElement("div");
      row.className = "staff-row";
      var left = document.createElement("div");
      var name = document.createElement("p");
      name.className = "staff-name";
      name.textContent = p.name;
      var meta = document.createElement("p");
      meta.className = "staff-meta";
      if (p.role === "admin") meta.textContent = adminSubLabel();
      else if (p.role === "dev") meta.textContent = "Développeur";
      else if (isBlockedName(p.name)) meta.textContent = "Accès retiré";
      else if (roleOf(p.name)) meta.textContent = roleLabel(roleOf(p.name));
      else if (usedOnlyRempInvite(p.name)) meta.textContent = "Remplaçant(e)"; /* 1.99.51 : pas d’entrée de rôle, mais arrivée avec une invitation de remplaçant (et aucune d’associé) : affichage seulement */
      else meta.textContent = seatPlanOn() ? "Collaborateur" : "Associé";
      left.appendChild(name);
      left.appendChild(meta);
      row.appendChild(left);
      if (isAdmin() && seatPlanOn() && p.role !== "admin" && rosterCount("admin") < 2 && !isBlockedName(p.name)) {
        var promo = document.createElement("button");
        promo.type = "button";
        promo.className = "btn btn-ghost";
        promo.textContent = "Nommer admin";
        promo.addEventListener("click", function () {
          if (rosterCount("admin") >= 2) { toast("2 administrateurs maximum."); return; }
          upsertRoster(p.name, "admin");
          persist(true);
          renderStaff();
        });
        row.appendChild(promo);
      }
      var pRole = roleOf(p.name);
      if (isAdmin() && !isKicked() && pRole && pRole.role === "remp" && pRole.st === "ok" && !isBlockedName(p.name)) {
        var linkBtn = document.createElement("button");
        linkBtn.type = "button";
        linkBtn.className = "btn btn-primary";
        linkBtn.textContent = "Envoyer le lien du cabinet";
        linkBtn.addEventListener("click", function () { prepareValidatedRempInvite(p.name); });
        row.appendChild(linkBtn);
      }
      if (isAdmin() && !isReservedName(p.name) && !(seatPlanOn() && p.role === "admin")) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = isBlockedName(p.name) ? "btn btn-ghost" : "btn btn-danger";
        btn.textContent = isBlockedName(p.name) ? "Réintégrer" : "Retirer";
        btn.addEventListener("click", function () {
          if (isBlockedName(p.name)) restorePerson(p.name);
          else removePerson(p.name);
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    });
    }
    fill($("staff-list"));
    try { renderRoleList(); } catch (eRL) {}
    if ($("seat-count")) {
      $("seat-count").textContent = seatPlanOn()
        ? (rosterCount("admin") + " / 2 administrateurs · " + rosterCount("collab") + " / 3 collaborateurs")
        : "";
    }
  }

  function removePerson(name) {
    if (!isAdmin()) {
      toast("Seul un administrateur peut retirer.");
      return;
    }
    if (seatPlanOn()) {
      if (rosterRole(name) === "admin") {
        toast("On ne retire pas un administrateur.");
        return;
      }
    } else if (isReservedName(name)) {
      toast("Impossible de retirer un administrateur.");
      return;
    }
    var rAs = roleOf(name);
    askConfirm("Retirer " + name + " ?", "Cette personne ne verra plus la tournée. Pour couper vraiment l’accès, changez aussi le PIN."
      + (rAs && rAs.role === "assoc" && rAs.mid ? " Son abonnement d’associé n’est pas arrêté par ce retrait : il se résilie sur vydel.fr/resilier.html." : ""), function () {
      ensureTx();
      if (!state.blocked) state.blocked = {};
      state.blocked[foldName(name)] = {
        name: String(name).trim().slice(0, 24),
        t: Date.now(),
        on: true,
        by: localDisplayName()
      };
      if (seatPlanOn()) dropRoster(name);
      persist(true);
      renderStaff();
      applyAccessGate();
      toast(name + " retiré.");
    });
  }

  function restorePerson(name) {
    if (!isAdmin()) return;
    var rr = roleOf(name);
    if (seatPlanOn() && !(rr && rr.role === "remp" && rr.st === "ok")) {
      var role = "collab";
      if (rosterCount("collab") >= 3) {
        toast("3 collaborateurs maximum.");
        return;
      }
      upsertRoster(name, role);
    }
    ensureTx();
    if (!state.blocked) state.blocked = {};
    state.blocked[foldName(name)] = {
      name: String(name).trim().slice(0, 24),
      t: Date.now(),
      on: false,
      by: localDisplayName()
    };
    persist(true);
    renderStaff();
    applyAccessGate();
    toast(name + " réintégré.");
  }

  if ($("btn-staff")) $("btn-staff").addEventListener("click", function () {
    openStaffModal(false);
  });
  if ($("btn-close-staff")) $("btn-close-staff").addEventListener("click", function () {
    if ($("modal-staff")) $("modal-staff").hidden = true;
  });
  if ($("modal-staff")) $("modal-staff").addEventListener("click", function (e) {
    if (e.target === $("modal-staff")) $("modal-staff").hidden = true;
  });
  if ($("btn-kicked-ok")) $("btn-kicked-ok").addEventListener("click", function () {
    if ($("modal-kicked")) $("modal-kicked").hidden = true;
    lockNow();
  });
  if ($("btn-kicked-recovery")) $("btn-kicked-recovery").addEventListener("click", function () { createAdminRecoveryInvite(); });
  if ($("btn-admin-recovery")) $("btn-admin-recovery").addEventListener("click", function () { createAdminRecoveryInvite(); });
  if ($("btn-transfer-app")) $("btn-transfer-app").addEventListener("click", function () { createTransferInvite(); });
  if ($("btn-admin-recovery-share")) $("btn-admin-recovery-share").addEventListener("click", shareInviteText);
  if ($("btn-admin-recovery-copy")) $("btn-admin-recovery-copy").addEventListener("click", copyInviteText);
  if ($("btn-admin-recovery-close")) $("btn-admin-recovery-close").addEventListener("click", function () { if ($("modal-admin-recovery")) $("modal-admin-recovery").hidden = true; });



  function renderFeedback() {
    ensureTx();
    var box = $("feedback-list");
    if (!box) return;
    box.innerHTML = "";
    var hint = $("feedback-hint");
    var dev = isDevPhone();
    if (hint) {
      hint.textContent = dev
        ? "Les retours du cabinet."
        : "Une idée, un truc à changer, un bug.";
    }
    if (!dev) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var list = (state.feedback || []).slice().sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
    if (!list.length) {
      var empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = "Aucun retour pour l’instant.";
      box.appendChild(empty);
      return;
    }
    list.forEach(function (f) {
      if (!f || f.deletedAt) return;
      var item = document.createElement("div");
      item.className = "fb-item";
      var meta = document.createElement("p");
      meta.className = "fb-meta";
      meta.textContent = (f.from || "Cabinet") + "  ·  " + formatTimeHm(f.t);
      var tx = document.createElement("p");
      tx.className = "fb-text";
      tx.textContent = f.text || "";
      item.appendChild(meta);
      item.appendChild(tx);
      box.appendChild(item);
    });
  }

  function openFeedback() {
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    if ($("modal-menu")) $("modal-menu").hidden = true;
    renderFeedback();
    if ($("f-feedback")) $("f-feedback").value = "";
    feedbackError("");
    if ($("modal-feedback")) $("modal-feedback").hidden = false;
  }

  function sendFeedback() {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    var el = $("f-feedback");
    var text = el ? String(el.value || "").trim() : "";
    if (!text) {
      toast("Écrivez un retour.");
      return;
    }
    if (text.length > 400) text = text.slice(0, 400);
    /* 1.99.13 : rien ne part (ni e-mail, ni copie dans le cabinet) si le texte ressemble à une info de patient. */
    var hit = feedbackPatientHit(text);
    feedbackError(hit ? "Envoi bloqué : le texte semble contenir " + hit + ". N’écrivez aucune information sur un patient : retirez-la, puis renvoyez." : "");
    if (hit) return;
    if (isDevPhone()) {
      /* Téléphone du développeur : le retour reste dans le cabinet, aucun e-mail. */
      keepFeedback(name, text);
      toast("Retour enregistré.");
      return;
    }
    if (RETOUR_URL) {
      var btnS = $("btn-send-feedback");
      if (btnS) btnS.disabled = true;
      postFeedback(name, text).then(function (r) {
        if (btnS) btnS.disabled = false;
        if (r === "limit") { feedbackError("Limite atteinte : 5 retours par jour depuis ce téléphone. Réessayez demain."); return; }
        if (r !== "ok") { toast("Retour non envoyé : vérifiez Internet, puis réessayez."); return; }
        keepFeedback(name, text);
        toast("Retour envoyé au développeur.");
      });
      return;
    }
    toast("Retour non envoyé : réessayez plus tard.");
  }

  function keepFeedback(name, text) {
    var el = $("f-feedback");
    ensureTx();
    state.feedback.push({
      id: uid(),
      from: name.slice(0, 24),
      text: text,
      t: Date.now()
    });
    if (state.feedback.length > 80) {
      state.feedback = state.feedback.slice(state.feedback.length - 80);
    }
    if (el) el.value = "";
    persist(true);
    renderFeedback();
  }

  /* Filtre local (1.99.13) : n° de sécurité sociale, date de naissance, nom d’un patient de la liste de ce téléphone.
     Rend une description de ce qui est trouvé, ou "" si rien. Rien ne quitte le téléphone pour ce contrôle. */
  function fbNorm(x) { return String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
  function feedbackPatientHit(text) {
    var t = String(text || "");
    if (/(^|[^0-9])[12][\s.\-]?\d{2}[\s.\-]?(0[1-9]|1[0-2]|[2-9]\d)[\s.\-]?(\d{2}|2[ABab])[\s.\-]?\d{3}[\s.\-]?\d{3}([\s.\-]?\d{2})?([^0-9]|$)/.test(t)) return "un numéro de sécurité sociale";
    var nt = fbNorm(t);
    if (/(^|[^a-z])nee?\s+(le|en)\s/.test(nt) || /date\s+de\s+naissance|\bddn\b/.test(nt)) return "une date de naissance";
    var yNow = new Date().getFullYear();
    var re = /(^|[^0-9])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})(?![0-9])/g, m;
    while ((m = re.exec(t))) {
      var y = Number(m[4]);
      if (m[4].length === 2 || (y >= 1900 && y < yNow - 1)) return "une date de naissance";
    }
    if (/(^|[^0-9])\d{1,2}(er)?\s+(janv|fevr|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec)[a-z]*\.?\s+(19\d{2}|20\d{2})(?![0-9])/.test(nt)) {
      var my = nt.match(/(19\d{2}|20\d{2})(?![0-9])/);
      if (my && Number(my[1]) < yNow - 1) return "une date de naissance";
    }
    var pts = (state && state.patients) || [];
    for (var i = 0; i < pts.length; i++) {
      var pt = pts[i];
      if (!pt || pt.example) continue;
      var nom = fbNorm(pt.nom).trim();
      if (nom.length < 3) continue;
      var esc = nom.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      if (new RegExp("(^|[^a-z0-9])" + esc + "([^a-z0-9]|$)").test(nt)) return "le nom d’un patient (" + String(pt.nom).trim().slice(0, 40) + ")";
    }
    return "";
  }
  function feedbackError(msg) {
    var e = $("feedback-error");
    if (!e && msg) {
      var ta = $("f-feedback");
      if (!ta || !ta.parentNode) { toast(msg); return; }
      e = document.createElement("p");
      e.id = "feedback-error";
      e.className = "error";
      e.setAttribute("role", "alert");
      ta.parentNode.insertBefore(e, ta.nextSibling);
    }
    if (!e) return;
    e.textContent = msg || "";
    e.hidden = !msg;
  }
  function feedbackDeviceId() {
    var k = "tournee.fbDev", v = "";
    try { v = localStorage.getItem(k) || ""; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(v)) {
      v = b64url(crypto.getRandomValues(new Uint8Array(16)));
      try { localStorage.setItem(k, v); } catch (e2) {}
    }
    return v;
  }
  /* Retour par notre Worker (sans FormSubmit) : rend "ok", "limit" ou "err". Le Worker ne garde rien. */
  function postFeedback(from, text) {
    return fetch(RETOUR_URL + "/retour", {
      method: "POST", mode: "cors", credentials: "omit", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ n: String(from || "").slice(0, 24), t: String(text || "").slice(0, 400), d: feedbackDeviceId() })
    }).then(function (r) { return r.ok ? "ok" : (r.status === 429 ? "limit" : "err"); }).catch(function () { return "err"; });
  }

  if ($("btn-feedback")) $("btn-feedback").addEventListener("click", openFeedback);
  if ($("btn-send-feedback")) $("btn-send-feedback").addEventListener("click", sendFeedback);
  if ($("btn-close-feedback")) $("btn-close-feedback").addEventListener("click", function () {
    if ($("modal-feedback")) $("modal-feedback").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
  });
  if ($("modal-feedback")) $("modal-feedback").addEventListener("click", function (e) {
    if (e.target === $("modal-feedback")) $("modal-feedback").hidden = true;
  });

  if ($("btn-mon-prenom")) $("btn-mon-prenom").addEventListener("click", function () {
    openPrenomModal(false);
  });
  if ($("btn-save-prenom")) $("btn-save-prenom").addEventListener("click", savePrenom);
  if ($("btn-cancel-prenom")) $("btn-cancel-prenom").addEventListener("click", closePrenomModal);
  if ($("modal-prenom")) $("modal-prenom").addEventListener("click", function (e) {
    if (e.target === $("modal-prenom")) closePrenomModal();
  });
  if ($("f-display-name")) $("f-display-name").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      savePrenom();
    }
  });
  if ($("btn-msg-send")) $("btn-msg-send").addEventListener("click", sendMessage);
  if ($("msg-input")) $("msg-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      sendMessage();
    }
  });


  function maxOtherMsgT() {
    var me = localDisplayName();
    var max = 0;
    (state.messages || []).forEach(function (m) {
      if (!m || m.deletedAt) return;
      if (me && m.from === me) return;
      if ((m.t || 0) > max) max = m.t || 0;
    });
    return max;
  }

  function newestOtherMsg() {
    var me = localDisplayName();
    var best = null;
    (state.messages || []).forEach(function (m) {
      if (!m || m.deletedAt) return;
      if (me && m.from === me) return;
      if (!best || (m.t || 0) > (best.t || 0)) best = m;
    });
    return best;
  }

  function detectRemoteMsg(prevMax) {
    if (!lastMsgReady) return;
    var next = maxOtherMsgT();
    if (next <= (prevMax || 0)) return;
    var m = newestOtherMsg();
    var from = m && m.from ? String(m.from) : "";
    var body = from ? ("Nouveau message — " + from) : "Nouveau message";
    if (currentTab !== "messages") {
      toast(body);
      showSysNotif("Nouveau message dans ton cabinet");
    }
    updateMsgBadge();
  }

  function detectRemoteTx(prevMap) {
    if (!lastTxReady) return;
    ensureTx();
    var changedCab = [];
    var changedPeople = [];
    var next = txStampMap();
    Object.keys(next).forEach(function (k) {
      var prev = (prevMap && prevMap[k]) || 0;
      if ((next[k] || 0) <= prev) return;
      if (k.indexOf("p:") === 0) changedPeople.push(k.split(":")[1]);
      else changedCab.push(k);
    });
    if (!changedCab.length && !changedPeople.length) return;
    var body;
    if (changedPeople.length === 1 && !changedCab.length) {
      var p = patientById(changedPeople[0]);
      body = "Nouvelle transmission — " + (p ? displayName(p) : "passage");
    } else if (changedPeople.length > 1 && !changedCab.length) {
      body = changedPeople.length + " transmissions mises à jour";
    } else {
      var today = todayISO();
      var onlyToday = changedCab.length === 1 && changedCab[0] === today && !changedPeople.length;
      body = onlyToday ? "Nouvelle transmission" : "Transmission mise à jour";
    }
    toast(body);
    showSysNotif("Nouvelle transmission dans ton cabinet", "tournee-tx");
  }


  function liveVoices(list) {
    return (list || []).filter(function (v) { return v && v.id && !v.deletedAt; });
  }

  function isIos() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function pickVoixMime() {
    var types = ["audio/mp4", "audio/aac", "audio/webm;codecs=opus", "audio/webm"];
    if (!window.MediaRecorder) return "";
    var i;
    for (i = 0; i < types.length; i++) {
      try { if (MediaRecorder.isTypeSupported(types[i])) return types[i]; } catch (e) {}
    }
    return "";
  }

  function playableMime(mime) {
    var m = String(mime || "").split(";")[0].trim().toLowerCase();
    if (m.indexOf("mp4") >= 0 || m.indexOf("m4a") >= 0 || m.indexOf("aac") >= 0) return "audio/mp4";
    if (m.indexOf("ogg") >= 0) return "audio/ogg";
    if (m.indexOf("mpeg") >= 0 || m.indexOf("mp3") >= 0) return "audio/mpeg";
    if (m.indexOf("wav") >= 0) return "audio/wav";
    return m || "audio/webm";
  }

  function blobToArrayBuffer(blob) {
    if (!blob) return Promise.reject(new Error("empty"));
    if (typeof blob.arrayBuffer === "function") {
      return blob.arrayBuffer();
    }
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error("read")); };
      fr.readAsArrayBuffer(blob);
    });
  }

  function setVoixStatus(text, rec) {
    var label = text || "";
    var st = $("voix-status");
    var btn = $("btn-voix");
    if (st) {
      st.hidden = !(rec && recDest === "tx") && !(label && recDest === "tx");
      st.textContent = (rec && recDest === "tx") ? ("● " + label) : (label || "");
    }
    if (btn) {
      btn.classList.toggle("rec", !!rec && recDest === "tx");
      btn.textContent = (rec && recDest === "tx")
        ? ("Stop " + (label.split(" / ")[0] || "0:00"))
        : "Vocal";
    }
    var rbtn = $("btn-tx-rapide-voix");
    var rst = $("tx-rapide-voix-status");
    if (rbtn) {
      rbtn.classList.toggle("rec", !!rec && recDest === "rapide");
      rbtn.textContent = (rec && recDest === "rapide")
        ? ("Stop " + (label.split(" / ")[0] || "0:00"))
        : (pendingTxVoice ? "Vocal prêt" : "Vocal");
    }
    if (rst) {
      rst.hidden = !(rec && recDest === "rapide") && !(label && recDest === "rapide" && !rec && pendingTxVoice);
      if (rec && recDest === "rapide") rst.textContent = "Enregistrement " + label;
      else if (pendingTxVoice && recDest === "rapide") rst.textContent = "Vocal prêt — Envoyer";
      else rst.textContent = label || "";
    }
    var mst = $("msg-voix-status");
    var mbtn = $("btn-msg-voix");
    if (mst) {
      mst.hidden = !text || recDest !== "msg";
      mst.textContent = text || "";
    }
    if (mbtn) {
      mbtn.classList.toggle("rec", !!rec && recDest === "msg");
      mbtn.textContent = (rec && recDest === "msg") ? "■" : "🎤";
    }
    var rv = document.querySelector(".btn-reply-voix");
    if (rv) {
      rv.classList.toggle("rec", !!rec && recDest === "reply");
      rv.textContent = (rec && recDest === "reply")
        ? ("Stop " + (label.split(" / ")[0] || "0:00"))
        : (pendingReplyVoice ? "Vocal prêt" : "Vocal");
    }
    paintRecLine(!!rec, text);
    if (!rec) {
      ["voix-rec-bars", "voix-rec-bars-rapide"].forEach(function (id) {
        var bars = $(id);
        if (bars) bars.innerHTML = "";
      });
    }
  }

  function isVoixRecording() {
    if (recActive) return true;
    return !!(recMedia && recMedia.state === "recording");
  }

  function mergeFloatChunks(chunks) {
    var total = 0, i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Float32Array(total);
    var off = 0;
    for (i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].length;
    }
    return out;
  }

  function downsampleMono(samples, fromRate, toRate) {
    if (!samples || !samples.length) return samples;
    if (!fromRate || !toRate || fromRate === toRate) return samples;
    var ratio = fromRate / toRate;
    var len = Math.max(1, Math.floor(samples.length / ratio));
    var out = new Float32Array(len);
    var i, idx;
    for (i = 0; i < len; i++) {
      var start = Math.floor(i * ratio);
      var end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      var sum = 0, k;
      for (k = start; k < end; k++) sum += samples[k];
      out[i] = sum / (end - start);
    }
    return out;
  }

  function stopVoixRec(discard) {
    clearInterval(recTimer);
    recTimer = null;
    recStarted = 0;
    recActive = false;
    setVoixStatus("", false);
    if (recPcmNode) {
      try { recPcmNode.onaudioprocess = null; } catch (eP) {}
      try { recPcmNode.disconnect(); } catch (eP2) {}
      recPcmNode = null;
    }
    if (recPcmSource) {
      try { recPcmSource.disconnect(); } catch (eS) {}
      recPcmSource = null;
    }
    if (recPcmGain) {
      try { recPcmGain.disconnect(); } catch (eG) {}
      recPcmGain = null;
    }
    recAnalyser = null;
    if (recMedia) {
      if (discard) {
        try { recMedia.ondataavailable = null; } catch (eD0) {}
        try { recMedia.onstop = null; } catch (eD1) {}
        try { recMedia.onerror = null; } catch (eD2) {}
      }
      try {
        if (recMedia.state !== "inactive") recMedia.stop();
      } catch (e) {}
      recMedia = null;
    }
    if (recStream) {
      try {
        recStream.getTracks().forEach(function (t) { t.stop(); });
      } catch (e2) {}
      recStream = null;
    }
    if (discard) {
      recChunks = [];
      recPcmChunks = [];
    }
  }

  function acceptRecordedVoice(destNow, buf, mimeOut) {
    if (!buf || !buf.byteLength) {
      if (recHold) { var f0 = recHold; recHold = null; f0(null); }
      finishVoiceReady(null);
      toast("Aucun son capté. Autorise le micro et réessaie.");
      return;
    }
    var payload = { buf: buf, mime: playableMime(mimeOut) };
    if (destNow === "rapide") {
      pendingTxVoice = payload;
      if ($("tx-rapide-voix-status")) {
        $("tx-rapide-voix-status").hidden = false;
        $("tx-rapide-voix-status").textContent = "Vocal prêt — Envoyer";
      }
      if ($("btn-tx-rapide-voix")) $("btn-tx-rapide-voix").textContent = "Vocal prêt";
    } else if (destNow === "reply") {
      pendingReplyVoice = payload;
      var replyBtn = document.querySelector(".btn-reply-voix");
      if (replyBtn) replyBtn.textContent = "Vocal prêt";
    }
    if (recHold) {
      var fn = recHold;
      recHold = null;
      fn(payload);
      finishVoiceReady(payload);
      if (destNow === "rapide" || destNow === "reply") return;
    } else {
      finishVoiceReady(payload);
    }
    if (destNow === "msg") {
      addMsgVoice(buf, payload.mime, 0);
      return;
    }
    if (destNow === "rapide" || destNow === "reply") {
      toast("Vocal prêt. Appuie sur Envoyer.");
      return;
    }
    var day = todayISO();
    var itemId = uid();
    addVoiceBlob(day, buf, payload.mime, { itemId: itemId }).then(function (vid) {
      if (!vid) {
        toast("Vocal non enregistré (synchro). Réessaie.");
        return;
      }
      var rec = ensureDayTx(day);
      rec.items.push({
        id: itemId,
        from: (localDisplayName() || "").slice(0, 24),
        text: "Vocal",
        t: Date.now(),
        updatedAt: Date.now(),
        voiceId: vid
      });
      bumpDayTx(day);
      persist(true);
      pushPing("tx");
      renderTransmissions();
      toast("Vocal ajouté");
    });
  }

  function pullMicSamples() {
    /* Une seule source PCM : si ScriptProcessor capture déjà, ne pas
       ajouter aussi les fenêtres de l'analyseur, sinon chaque échantillon
       est doublé et le vocal ressort ralenti x2, voix robot. */
    if (!recAnalyser || recPcmNode) return;
    var n = recAnalyser.fftSize || 2048;
    var arr = new Float32Array(n);
    try {
      if (typeof recAnalyser.getFloatTimeDomainData === "function") {
        recAnalyser.getFloatTimeDomainData(arr);
      } else {
        var bytes = new Uint8Array(n);
        recAnalyser.getByteTimeDomainData(bytes);
        var i;
        for (i = 0; i < n; i++) arr[i] = (bytes[i] - 128) / 128;
      }
      recPcmChunks.push(arr);
    } catch (ePull) {}
  }

  function finalizeMediaChunks(destNow, type) {
    // Derniers échantillons analyseur
    try { pullMicSamples(); pullMicSamples(); } catch (eLast) {}
    var pcm = recPcmChunks.slice();
    var rate = recPcmRate || (recAudioCtx && recAudioCtx.sampleRate) || 44100;
    var mediaChunks = recChunks.slice();
    var lasted = recStarted ? (Date.now() - recStarted) : 0;
    recPcmChunks = [];
    recChunks = [];
    recActive = false;
    stopVoixRec(false);

    function failEmpty() {
      if (recHold) { var early = recHold; recHold = null; early(null); }
      finishVoiceReady(null);
      toast("Vocal vide (pcm " + pcm.length + "). Réessaie 3 s.");
    }

    if (pcm.length) {
      var samples = mergeFloatChunks(pcm);
      samples = downsampleMono(samples, rate, 16000);
      // Accepte dès ~0,05 s, ou dès 0,5 s de durée murale
      if (samples && (samples.length >= 800 || (lasted >= 500 && samples.length >= 160))) {
        var wav = samplesToWav(samples, 16000);
        if (wav && wav.byteLength > 80) {
          acceptRecordedVoice(destNow, wav, "audio/wav");
          return;
        }
      }
    }

    var blob = new Blob(mediaChunks, { type: type || "audio/webm" });
    if (blob && blob.size > 0) {
      blobToArrayBuffer(blob).then(function (raw) {
        acceptRecordedVoice(destNow, raw, type || blob.type || "audio/webm");
      }).catch(failEmpty);
      return;
    }
    failEmpty();
  }

  async function publishVoice(id) {
    if (!key || !meta || !voiceBlobs[id]) return;
    var blob = voiceBlobs[id];
    try {
      var body = { id: id, mime: blob.mime, audio: blob.b64 };
      var env = await sealState(body);
      env.kind = "voix";
      env.vid = id;
      var payload = JSON.stringify(env);
      if (mqttHandle && mqttHandle.publishTo) mqttHandle.publishTo("voix/" + id, payload, true);
      if (secu && secu.old && !secu.closed && mqttHandle && mqttHandle.publishRaw && !oldVoiceIds[id]) {
        /* Transition : copie lisible par les téléphones encore en 1.90. */
        var envOld = await encryptState(body, secu.old.key, unb64(secu.old.salt));
        envOld.kind = "voix";
        envOld.vid = id;
        if (mqttHandle.publishRaw("tournee/" + secu.old.topic + "/voix/" + id, JSON.stringify(envOld), true)) oldVoiceIds[id] = true;
      }
    } catch (e) {}
  }

  async function applyVoiceEnv(env) {
    if (!env || !env.ct) return;
    if (!unlocked || !key) { pendingVoix.push(env); return; }
    try {
      var aes = key;
      if (!secu && env.salt && meta && env.salt !== meta.salt) {
        if (!sessionPin) return;
        aes = await deriveKey(sessionPin, unb64(env.salt));
      }
      var data = await decryptEnvelope(env, aes);
      await applyVoiceData(data);
    } catch (e) {}
  }

  async function applyVoiceData(data) {
    try {
      if (!data || !data.id || !data.audio) return;
      voiceBlobs[data.id] = { mime: playableMime(data.mime || "audio/webm"), b64: data.audio };
      try {
        var u8v = unb64(data.audio);
        var filev = new Blob([u8v], { type: playableMime(data.mime || "audio/webm") });
        voiceBlobs[data.id].blob = filev;
        voiceBlobs[data.id].url = URL.createObjectURL(filev);
      } catch (eBlob) {}
      if (currentTab === "transmissions" || ($("modal-planning") && !$("modal-planning").hidden)) {
        renderVoixLists();
        renderTransmissions();
      }
      if (currentTab === "messages") renderMessages();
    } catch (e) {}
  }

  function voiceUrl(id) {
    var b = voiceBlobs[id];
    if (!b) return "";
    if (b.url) return b.url;
    if (!b.b64) return "";
    try {
      var u8 = unb64(b.b64);
      var blob = new Blob([u8], { type: playableMime(b.mime) });
      b.url = URL.createObjectURL(blob);
      return b.url;
    } catch (e) { return ""; }
  }

  var voicePlayers = [];

  function stopVoicePlayers() {
    voicePlayers.forEach(function (a) {
      try { a.pause(); } catch (e) {}
    });
  }

  var sharedVoiceAudio = null;

  function sharedPlayer() {
    if (!sharedVoiceAudio) {
      sharedVoiceAudio = document.createElement("audio");
      sharedVoiceAudio.setAttribute("playsinline", "true");
      sharedVoiceAudio.setAttribute("webkit-playsinline", "true");
      sharedVoiceAudio.preload = "auto";
      sharedVoiceAudio.style.cssText = "position:fixed;left:-999px;width:1px;height:1px;";
      document.body.appendChild(sharedVoiceAudio);
    }
    return sharedVoiceAudio;
  }

  var voicePlay = { id: "", src: null, started: 0, offset: 0, timer: 0, ui: null };

  function fmtVoix(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60);
    var ss = sec % 60;
    return m + ":" + (ss < 10 ? "0" : "") + ss;
  }

  function paintListen(ui, cur, dur, on) {
    if (!ui) return;
    var time = ui.querySelector(".voix-listen-time");
    var bars = ui.querySelectorAll("i");
    if (time) time.textContent = fmtVoix(cur) + (dur ? " / " + fmtVoix(dur) : "");
    var n = bars.length || 1;
    var cut = dur ? Math.round((cur / dur) * n) : 0;
    var i;
    for (i = 0; i < bars.length; i++) bars[i].classList.toggle("on", on && i < cut);
    if (ui._btn) ui._btn.textContent = on ? "Pause" : "Écouter";
  }

  function stopVoicePlay(resetUi) {
    if (voicePlay.timer) clearInterval(voicePlay.timer);
    voicePlay.timer = 0;
    if (voicePlay.src) {
      try { voicePlay.src.stop(); } catch (e) {}
      voicePlay.src = null;
    }
    if (sharedVoiceAudio) {
      try { sharedVoiceAudio.pause(); } catch (e2) {}
    }
    if (resetUi && voicePlay.ui) paintListen(voicePlay.ui, 0, voicePlay.dur || 0, false);
    voicePlay.id = "";
    voicePlay.ui = null;
  }

  function tickVoice() {
    var dur = voicePlay.dur || 0;
    var cur = voicePlay.offset || 0;
    if (voicePlay.ctx) cur = voicePlay.offset + (voicePlay.ctx.currentTime - voicePlay.started);
    else if (sharedVoiceAudio) cur = sharedVoiceAudio.currentTime || 0;
    if (dur && cur >= dur) {
      stopVoicePlay(true);
      return;
    }
    paintListen(voicePlay.ui, cur, dur, true);
  }

  function playViaBuffer(id, btn, ui, mime) {
    var b = voiceBlobs[id];
    if (!b || !b.b64) return Promise.reject(new Error("no"));
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return Promise.reject(new Error("noctx"));
    if (!recAudioCtx) recAudioCtx = new AC();
    var ctx = recAudioCtx;
    return ctx.resume().then(function () {
      var u8 = unb64(b.b64);
      var raw = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      return ctx.decodeAudioData(raw);
    }).then(function (audioBuf) {
      stopVoicePlay(true);
      var src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      voicePlay.id = id;
      voicePlay.src = src;
      voicePlay.ctx = ctx;
      voicePlay.started = ctx.currentTime;
      voicePlay.offset = 0;
      voicePlay.dur = audioBuf.duration || 0;
      voicePlay.ui = ui;
      src.onended = function () { if (voicePlay.id === id) stopVoicePlay(true); };
      src.start(0);
      paintListen(ui, 0, voicePlay.dur, true);
      voicePlay.timer = setInterval(tickVoice, 200);
    });
  }

  function playStoredVoice(id, btn, ui) {
    var b = voiceBlobs[id];
    var url = voiceUrl(id);
    if (!b && !url) {
      toast("Vocal pas encore arrivé.");
      return;
    }
    var mime = playableMime((b && b.mime) || "audio/wav");
    if (voicePlay.id === id) {
      stopVoicePlay(true);
      return;
    }
    stopVoicePlay(false);
    if (ui) ui._btn = btn;
    if (isIos() && mime.indexOf("webm") >= 0) {
      toast("Ancien vocal Android. Enregistre-en un nouveau.");
      return;
    }
    if (!url && b && b.b64) {
      try {
        var u8 = unb64(b.b64);
        var file = new Blob([u8], { type: mime });
        b.blob = file;
        b.url = URL.createObjectURL(file);
        url = b.url;
      } catch (eUrl) {}
    }
    if (!url) {
      toast("Vocal pas encore arrivé.");
      return;
    }
    var audio = sharedPlayer();
    try { audio.pause(); } catch (eP) {}
    audio.muted = false;
    audio.volume = 1;
    audio.setAttribute("playsinline", "true");
    audio.setAttribute("webkit-playsinline", "true");
    audio.src = url;
    try { audio.load(); } catch (eL) {}
    voicePlay.id = id;
    voicePlay.ui = ui;
    voicePlay.ctx = null;
    voicePlay.src = null;
    voicePlay.dur = 0;
    function arm() {
      var d = audio.duration;
      if (d && isFinite(d) && d > 0) voicePlay.dur = d;
      paintListen(ui, audio.currentTime || 0, voicePlay.dur, true);
      if (!voicePlay.timer) voicePlay.timer = setInterval(tickVoice, 200);
    }
    audio.onloadedmetadata = arm;
    audio.ontimeupdate = arm;
    audio.onended = function () { if (voicePlay.id === id) stopVoicePlay(true); };
    audio.onerror = function () {
      playViaBuffer(id, btn, ui, mime).catch(function () {
        toast("Impossible de lire ce vocal. Enregistre-en un nouveau.");
      });
    };
    var play = audio.play();
    if (play && play.then) {
      play.then(arm).catch(function () {
        playViaBuffer(id, btn, ui, mime).catch(function () {
          toast("Impossible de lire ce vocal. Enregistre-en un nouveau.");
        });
      });
    } else arm();
  }

  var recAudioCtx = null;
  var recAnalyser = null;
  var recLevels = [];
  var recPcmChunks = [];
  var recPcmNode = null;
  var recPcmSource = null;
  var recPcmGain = null;
  var recPcmRate = 0;
  var recActive = false;

  function voiceLevel() {
    if (!recAnalyser) return 0.35;
    var arr = new Uint8Array(recAnalyser.fftSize);
    recAnalyser.getByteTimeDomainData(arr);
    var i, sum = 0;
    for (i = 0; i < arr.length; i++) {
      var v = (arr[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / arr.length) * 4);
  }

  function paintRecLine(show, text) {
    ["voix-rec-line", "voix-rec-line-rapide"].forEach(function (id) {
      var line = $(id);
      if (!line) return;
      var on = !!show && ((id === "voix-rec-line" && recDest === "tx") || (id === "voix-rec-line-rapide" && recDest === "rapide"));
      line.hidden = !on;
      if (!on) return;
      var clock = line.querySelector(".voix-rec-time");
      var bars = line.querySelector(".voix-rec-bars");
      var mmss = String(text || "0:00").split(" / ")[0];
      if (clock) clock.textContent = mmss || "0:00";
      if (bars) {
        var i = document.createElement("i");
        var h = 6 + Math.round(voiceLevel() * 20);
        i.style.height = h + "px";
        bars.appendChild(i);
        while (bars.childNodes.length > 28) bars.removeChild(bars.firstChild);
      }
    });
    var replyLine = document.querySelector(".tx-reply-box .voix-rec-line");
    if (recDest === "reply" && show) {
      if (!replyLine) {
        var box = document.querySelector(".tx-reply-box");
        if (box) {
          replyLine = document.createElement("div");
          replyLine.className = "voix-rec-line";
          replyLine.innerHTML = '<span class="voix-rec-dot"></span><span class="voix-rec-time">0:00</span><span class="voix-rec-bars"></span>';
          box.insertBefore(replyLine, box.firstChild);
        }
      }
      if (replyLine) {
        replyLine.hidden = false;
        var clock2 = replyLine.querySelector(".voix-rec-time");
        var bars2 = replyLine.querySelector(".voix-rec-bars");
        if (clock2) clock2.textContent = String(text || "0:00").split(" / ")[0];
        if (bars2) {
          var b = document.createElement("i");
          b.style.height = (6 + Math.round(voiceLevel() * 20)) + "px";
          bars2.appendChild(b);
          while (bars2.childNodes.length > 28) bars2.removeChild(bars2.firstChild);
        }
      }
    } else if (replyLine) replyLine.hidden = true;
  }

  function appendVoicePlay(row, id) {
    var url = voiceUrl(id);
    if (!url) {
      var wait = document.createElement("span");
      wait.className = "voix-wait";
      wait.textContent = "Vocal en cours de synchro…";
      row.appendChild(wait);
      return;
    }
    var listen = document.createElement("div");
    listen.className = "voix-listen";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "voix-play";
    btn.textContent = "Écouter";
    var bars = document.createElement("span");
    bars.className = "voix-listen-bars";
    var i;
    for (i = 0; i < 24; i++) {
      var bar = document.createElement("i");
      bar.style.height = (8 + ((i * 5) % 14)) + "px";
      bars.appendChild(bar);
    }
    var time = document.createElement("span");
    time.className = "voix-listen-time";
    time.textContent = "0:00";
    listen.appendChild(btn);
    listen.appendChild(bars);
    listen.appendChild(time);
    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      playStoredVoice(id, btn, listen);
    });
    listen.addEventListener("click", function (ev) {
      if (ev.target === btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      playStoredVoice(id, btn, listen);
    });
    row.appendChild(listen);
  }

  function ensureDayTx(day) {
    ensureTx();
    if (!state.transmissions[day]) state.transmissions[day] = { text: "", updatedAt: 0, voices: [], items: [] };
    if (!state.transmissions[day].voices) state.transmissions[day].voices = [];
    if (!state.transmissions[day].items) state.transmissions[day].items = [];
    return state.transmissions[day];
  }

  var pendingTxVoice = null;
  var pendingReplyVoice = null;
  var txReplyTo = "";
  var txReplyDay = "";
  var txReplyParent = null;
  var recHold = null;
  var txSending = false;
  var voiceReadyPromise = null;
  var voiceReadyResolve = null;
  var voiceReadyDest = "";

  function beginVoiceReady(dest) {
    if (voiceReadyResolve) finishVoiceReady(null);
    voiceReadyDest = dest || "";
    voiceReadyPromise = new Promise(function (resolve) {
      voiceReadyResolve = resolve;
    });
    return voiceReadyPromise;
  }

  function finishVoiceReady(payload) {
    if (voiceReadyResolve) {
      var r = voiceReadyResolve;
      voiceReadyResolve = null;
      r(payload || null);
    }
  }

  function awaitVoiceReady(dest) {
    return new Promise(function (resolve) {
      var pending = dest === "rapide" ? pendingTxVoice : (dest === "reply" ? pendingReplyVoice : null);
      if (pending && pending.buf) {
        resolve(pending);
        return;
      }
      var recording = isVoixRecording() && recDest === dest;
      var preparing = !!(voiceReadyResolve && voiceReadyDest === dest);
      if (!recording && !preparing) {
        resolve(pending || null);
        return;
      }
      if (!preparing) beginVoiceReady(dest);
      var p = voiceReadyPromise;
      var done = false;
      function once(v) {
        if (done) return;
        done = true;
        var got = v || (dest === "rapide" ? pendingTxVoice : pendingReplyVoice) || null;
        resolve(got && got.buf ? got : null);
      }
      if (p) p.then(once).catch(function () { once(null); });
      else once(null);
      if (recording) {
        recHold = function (payload) {
          recHold = null;
          if (dest === "rapide" && payload && payload.buf) pendingTxVoice = payload;
          if (dest === "reply" && payload && payload.buf) pendingReplyVoice = payload;
          finishVoiceReady(payload);
        };
        recActive = false;
        try {
          if (recMedia && typeof recMedia.requestData === "function") recMedia.requestData();
        } catch (eReq) {}
        setTimeout(function () {
          try {
            if (recMedia && recMedia.state === "recording") recMedia.stop();
            else finalizeMediaChunks(dest, "audio/wav");
          } catch (e2) {
            try { finalizeMediaChunks(dest, "audio/wav"); }
            catch (e3) {
              if (recHold) { var fn2 = recHold; recHold = null; fn2(null); }
              finishVoiceReady(null);
            }
          }
        }, 280);
      }
    });
  }

  function requestVoixBlob(dest) {
    return awaitVoiceReady(dest);
  }

  async function addVoiceBlob(day, buf, mime, extra) {
    if (!unlocked || !key) return;
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    if (!buf || buf.byteLength > VOIX_MAX_BYTES) {
      toast("Vocal trop lourd. Raccourcis-le.");
      return;
    }
    var rec = ensureDayTx(day);
    if (liveVoices(rec.voices).length >= VOIX_MAX_DAY) {
      toast("Maximum " + VOIX_MAX_DAY + " vocaux pour aujourd’hui.");
      return;
    }
    var id = uid();
    var cleanMime = playableMime(mime);
    var file = new Blob([buf], { type: cleanMime });
    voiceBlobs[id] = { mime: cleanMime, b64: b64(buf), blob: file };
    try { voiceBlobs[id].url = URL.createObjectURL(file); } catch (eUrl) {}
    rec.voices.push({
      id: id,
      createdAt: Date.now(),
      mime: cleanMime,
      from: (localDisplayName() || "").slice(0, 24),
      itemId: (extra && extra.itemId) || ""
    });
    rec.updatedAt = Date.now();
    lastTxMap[day] = rec.updatedAt;
    lastTxReady = true;
    markTxSeen();
    await publishVoice(id);
    persist(true);
    syncWatchToIdb();
    renderVoixLists();
    renderTxResume();
    return id;
  }

  function deleteVoice(day, id) {
    var rec = ensureDayTx(day);
    rec.voices = (rec.voices || []).map(function (v) {
      if (v.id === id) return { id: v.id, createdAt: v.createdAt, mime: v.mime, deletedAt: Date.now() };
      return v;
    });
    rec.updatedAt = Date.now();
    lastTxMap[day] = rec.updatedAt;
    markTxSeen();
    delete voiceBlobs[id];
    persist(true);
    if (mqttHandle && mqttHandle.publishTo) mqttHandle.publishTo("voix/" + id, "{}", true);
    renderVoixLists();
    renderTxResume();
  }

  function renderVoixInto(box, day, waitMsg) {
    if (!box) return;
    box.innerHTML = "";
    var rec = (state.transmissions && state.transmissions[day]) || {};
    liveVoices(rec.voices).forEach(function (v) {
      if (v.itemId) return;
      var row = document.createElement("div");
      row.className = "voix-item";
      appendVoicePlay(row, v.id);
      var who = document.createElement("span");
      who.className = "tx-from-name";
      who.textContent = v.from || "";
      if (who.textContent) row.appendChild(who);
      var del = document.createElement("button");
      del.type = "button";
      del.className = "voix-del";
      del.setAttribute("aria-label", "Supprimer le vocal");
      del.textContent = "×";
      if (v.from && samePerson(v.from, localDisplayName())) {
        del.addEventListener("click", function () { deleteVoice(day, v.id); });
        row.appendChild(del);
      }
      box.appendChild(row);
    });
  }

  function renderVoixLists() {
    renderVoixInto($("voix-list"), todayISO());
    var hist = $("tx-history");
    if (hist) {
      Array.prototype.forEach.call(hist.querySelectorAll("[data-voix-day]"), function (el) {
        renderVoixInto(el, el.getAttribute("data-voix-day"));
      });
    }
    if ($("modal-planning") && !$("modal-planning").hidden && planEditingIso) {
      fillPlanDayTx(planEditingIso);
    }
  }


  function samplesToWav(samples, sampleRate) {
    var n = samples.length;
    var out = new ArrayBuffer(44 + n * 2);
    var view = new DataView(out);
    function put(o, str) {
      var i;
      for (i = 0; i < str.length; i++) view.setUint8(o + i, str.charCodeAt(i));
    }
    put(0, "RIFF");
    view.setUint32(4, 36 + n * 2, true);
    put(8, "WAVE");
    put(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    put(36, "data");
    view.setUint32(40, n * 2, true);
    var off = 44;
    var i;
    for (i = 0; i < n; i++) {
      var x = samples[i];
      if (x > 1) x = 1;
      if (x < -1) x = -1;
      view.setInt16(off, x < 0 ? x * 0x8000 : x * 0x7FFF, true);
      off += 2;
    }
    return out;
  }

  function monoSamples(audio) {
    var chN = audio.numberOfChannels || 1;
    var left = audio.getChannelData(0);
    if (chN === 1) return left;
    var out = new Float32Array(left.length);
    var i, j, sum;
    for (i = 0; i < left.length; i++) {
      sum = 0;
      for (j = 0; j < chN; j++) sum += audio.getChannelData(j)[i] || 0;
      out[i] = sum / chN;
    }
    return out;
  }

  function toSharedVoice(buf, mime) {
    var m = playableMime(mime);
    var original = { buf: buf, mime: m };
    if (m.indexOf("mp4") >= 0 || m.indexOf("wav") >= 0 || m.indexOf("mpeg") >= 0 || m.indexOf("aac") >= 0) {
      return Promise.resolve(original);
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return Promise.resolve(original);
    var ctx = new AC();
    var u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf);
    var copy = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    var kick = (ctx.state === "suspended" && ctx.resume) ? ctx.resume() : Promise.resolve();
    return kick.then(function () {
      return ctx.decodeAudioData(copy);
    }).then(function (audio) {
      var rate = 16000;
      var samples = monoSamples(audio);
      if (audio.sampleRate && audio.sampleRate !== rate) {
        var ratio = audio.sampleRate / rate;
        var len = Math.max(1, Math.floor(samples.length / ratio));
        var down = new Float32Array(len);
        var i, idx;
        for (i = 0; i < len; i++) {
          idx = Math.min(samples.length - 1, Math.floor(i * ratio));
          down[i] = samples[idx];
        }
        samples = down;
      }
      var wav = samplesToWav(samples, rate);
      try { ctx.close(); } catch (eC) {}
      if (!wav || wav.byteLength < 100 || wav.byteLength > VOIX_MAX_BYTES) return original;
      return { buf: wav, mime: "audio/wav" };
    }).catch(function () {
      try { ctx.close(); } catch (eClose) {}
      return original;
    });
  }

  async function toggleVoixRec(dest) {
    dest = dest === "msg" || dest === "rapide" || dest === "reply" ? dest : "tx";
    if (dest === "tx" || dest === "rapide" || dest === "reply") {
      toast("Les vocaux sont désactivés. Envoie un mémo écrit.");
      return;
    }
    if (isVoixRecording()) {
      // Arrêt : fige le PCM, demande les chunks media, puis stop
      recActive = false;
      try {
        if (recMedia && typeof recMedia.requestData === "function") recMedia.requestData();
      } catch (eRd) {}
      setTimeout(function () {
        try {
          if (recMedia && recMedia.state === "recording") {
            recMedia.stop();
          } else {
            // Pas de MediaRecorder : finalise avec PCM seul
            finalizeMediaChunks(recDest, "audio/wav");
          }
        } catch (eSt) {
          finalizeMediaChunks(recDest, "audio/wav");
        }
      }, 280);
      return;
    }
    recDest = dest;
    if (dest === "rapide") pendingTxVoice = null;
    if (dest === "reply") pendingReplyVoice = null;
    if (dest === "rapide" || dest === "reply") beginVoiceReady(dest);
    recStarted = Date.now();
    setVoixStatus("0:00 / 2:00", true);
    function abortVoiceStart(msg) {
      setVoixStatus("", false);
      if (msg) toast(msg);
      if (dest === "rapide" || dest === "reply") finishVoiceReady(null);
    }
    if (!localDisplayName()) {
      openPrenomModal(false);
      abortVoiceStart("Indiquez un prénom.");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      abortVoiceStart("Micro indisponible sur ce téléphone.");
      return;
    }
    var day = todayISO();
    if (dest === "tx" && liveVoices((ensureDayTx(day).voices)).length >= VOIX_MAX_DAY) {
      abortVoiceStart("Maximum " + VOIX_MAX_DAY + " vocaux pour aujourd’hui.");
      return;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      abortVoiceStart("Les vocaux ne sont pas supportés ici.");
      return;
    }
    try {
      recStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }
      });
    } catch (e) {
      try {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (e2) {
        abortVoiceStart("Autorise le micro pour enregistrer.");
        return;
      }
    }
    recChunks = [];
    recPcmChunks = [];
    recActive = false;
    recMedia = null;

    // Contexte audio frais (évite suspended)
    try {
      if (recAudioCtx && recAudioCtx.state !== "closed") {
        try { await recAudioCtx.close(); } catch (eCl) {}
      }
    } catch (eCl2) {}
    try { recAudioCtx = new AC(); } catch (eAc) { recAudioCtx = null; }
    if (!recAudioCtx) {
      abortVoiceStart("Les vocaux ne sont pas supportés ici.");
      try { recStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e3) {}
      recStream = null;
      return;
    }
    try { await recAudioCtx.resume(); } catch (eRs) {}
    recPcmRate = recAudioCtx.sampleRate || 44100;

    // Capture micro : analyseur (toujours) + ScriptProcessor si dispo + MediaRecorder secours
    try {
      recPcmSource = recAudioCtx.createMediaStreamSource(recStream);
      recAnalyser = recAudioCtx.createAnalyser();
      recAnalyser.fftSize = 2048;
      recAnalyser.smoothingTimeConstant = 0;
      recPcmSource.connect(recAnalyser);
      // Grappe audio vivante (iOS)
      try {
        recPcmGain = recAudioCtx.createGain();
        recPcmGain.gain.value = 0.0001;
        recPcmSource.connect(recPcmGain);
        recPcmGain.connect(recAudioCtx.destination);
      } catch (eGain) {}
      // ScriptProcessor en plus si encore supporté
      if (typeof recAudioCtx.createScriptProcessor === "function") {
        try {
          recPcmNode = recAudioCtx.createScriptProcessor(4096, 1, 1);
          recPcmNode.onaudioprocess = function (ev) {
            if (!recActive) return;
            var input = ev.inputBuffer.getChannelData(0);
            if (!input || !input.length) return;
            recPcmChunks.push(new Float32Array(input));
          };
          recPcmSource.connect(recPcmNode);
          if (recPcmGain) recPcmNode.connect(recPcmGain);
          else {
            var g2 = recAudioCtx.createGain();
            g2.gain.value = 0.0001;
            recPcmNode.connect(g2);
            g2.connect(recAudioCtx.destination);
            recPcmGain = g2;
          }
        } catch (eSp) { recPcmNode = null; }
      }
    } catch (ePcm) {
      abortVoiceStart("Enregistrement impossible.");
      try { recStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e4) {}
      recStream = null;
      return;
    }

    if (window.MediaRecorder) {
      var mime = pickVoixMime();
      try {
        recMedia = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
      } catch (eMr) {
        try { recMedia = new MediaRecorder(recStream); } catch (eMr2) { recMedia = null; }
      }
      if (recMedia) {
        var chosenType = recMedia.mimeType || mime || "audio/webm";
        recMedia.ondataavailable = function (ev) {
          if (ev && ev.data && ev.data.size > 0) recChunks.push(ev.data);
        };
        recMedia.onstop = function () {
          var destNow = recDest;
          setTimeout(function () {
            finalizeMediaChunks(destNow, chosenType);
          }, 150);
        };
        try { recMedia.start(100); } catch (eStart) {
          try { recMedia.start(); } catch (eStart2) { recMedia = null; }
        }
      }
    }

    recActive = true;
    recStarted = Date.now();
    setVoixStatus("0:00 / 2:00", true);
    pullMicSamples();
    // Intervalle ≈ durée d’une fenêtre analyseur
    var hop = Math.max(30, Math.floor(1000 * (recAnalyser.fftSize || 2048) / (recPcmRate || 44100)) - 2);
    recTimer = setInterval(function () {
      if (recActive) pullMicSamples();
      var ms = Date.now() - recStarted;
      if (ms >= VOIX_MAX_MS) {
        recActive = false;
        try {
          if (recMedia && typeof recMedia.requestData === "function") recMedia.requestData();
        } catch (eM) {}
        setTimeout(function () {
          try {
            if (recMedia && recMedia.state === "recording") recMedia.stop();
            else finalizeMediaChunks(recDest, "audio/wav");
          } catch (eM2) {
            finalizeMediaChunks(recDest, "audio/wav");
          }
        }, 200);
        return;
      }
      var s = Math.floor(ms / 1000);
      var mm = Math.floor(s / 60);
      var ss = s % 60;
      setVoixStatus(mm + ":" + (ss < 10 ? "0" : "") + ss + " / 2:00", true);
    }, hop);
  }

  function bumpDayTx(day) {
    var rec = ensureDayTx(day);
    rec.updatedAt = Date.now();
    lastTxMap[day] = rec.updatedAt;
    lastTxReady = true;
    markTxSeen();
  }

  var txRapidePid = "";

  /* —— Photos de documents : chiffrées avec la clé du cabinet, une copie chiffrée dans l’IndexedDB de chaque téléphone.
     1.96 (prototype) : réplication de téléphone à téléphone pour tout le cabinet (associés et remplaçants).
     - L’état synchronisé ne porte que des métadonnées (id, patient, type, dates, empreinte, qui l’a), chiffrées avec lui.
     - L’image voyage en morceaux chiffrés (clé du cabinet) sur « …/ph », jamais retained : rien ne reste sur les relais.
     - Un téléphone qui revient demande ce qui lui manque ; n’importe quel téléphone qui a la photo la renvoie.
     - Accès / clé et carte vitale : expiration fixée à la création (90 jours, ou fin d’ordonnance si plus tôt),
       identique sur toutes les copies, jamais prolongée.
     - 1.99 : photo d’ordonnance → plus de limite de 90 jours ; elle vit jusqu’à la fin de l’ordonnance de la fiche
       (la plus tardive des dates de fin postérieures à la prise ; 90 jours s’il n’y en a pas). Recalculée à chaque
       évaluation depuis la fiche patient (synchronisée, dernière modification gagnante) : si la date change, tous les
       téléphones suivent. L’« exp » de l’état n’y sert que d’horizon de nettoyage (il ne fait que grandir) ; une
       expiration d’ordonnance efface la copie locale sans pierre tombale (une fiche pas encore à jour ne doit pas
       effacer la photo partout ; si la date est prolongée ensuite, le téléphone la redemande).
     - Suppression = pierre tombale chiffrée dans l’état ; rien d’expiré ou supprimé n’est renvoyé.
     Cabinet pas encore sécurisé (clé dérivée du PIN) : comportement d’avant, photos sur ce téléphone uniquement. —— */
  var PH_MAX = 6;
  var PH_DAYS = 90;
  var PH_TYPES = { acces: "Accès / clé", ordo: "Ordonnance", vitale: "Carte vitale", tx: "Photo de transmission" };
  var PH_TX_MAX = 12; /* 1.99.33 : photos jointes aux transmissions rapides, par patient, sur 90 jours */
  var PH_CHUNK = 16384;
  var PH_SRC = randHex(6);
  var phPendingType = "";
  var phPendingCat = "";
  var phRenderSeq = 0;
  var phRx = {};
  var phSending = {};
  var phSeenOther = {};
  var phWantAt = 0;
  var phSweepTimer = null;
  var phLastSig = "";
  var phKickedPid = "";
  var phKickedAt = 0;

  function phSyncOn() {
    return !!(unlocked && secu && secu.ck && state && !isKicked());
  }
  function phIsOrdo(r) {
    return !!(r && r.type === "ordo");
  }
  /* 1.99 — photo d’ordonnance : fin de l’ordonnance de la fiche (fin de journée). Si la fiche a 2 ordonnances (1.95),
     on garde la plus tardive des deux qui tombe après la prise de la photo (on ne sait pas laquelle est photographiée :
     la photo reste tant qu’une ordonnance en cours la couvre). Aucune date (ou seulement des dates passées au moment
     de la prise) : 90 jours après la prise. */
  function phOrdoExp(rec, p) {
    var at = Number(rec && rec.at) || 0;
    var ends = ordoDateList(p).map(function (d) { return parseISODate(d).getTime() + 86400000 - 1; }).filter(function (end) {
      return end >= at;
    });
    return ends.length ? Math.max.apply(null, ends) : at + PH_DAYS * 86400000;
  }
  function phPatientOf(pid) {
    return state && state.patients && pid ? patientById(pid) : null;
  }
  /* Expiration d’une entrée de l’état. Ordonnance : recalculée depuis la fiche si on l’a ; sinon la valeur stockée. */
  function phMetaExp(m, p) {
    if (!m) return 0;
    var stored = Number(m.exp) || 0;
    if (m.del || !phIsOrdo(m)) return stored;
    if (p === undefined) p = phPatientOf(m.pid);
    return p ? phOrdoExp(m, p) : stored;
  }
  function phAlive(m, now) {
    return !!(m && !m.del && phMetaExp(m) > (now || Date.now()));
  }
  function phCleanHas(h) {
    var byFold = {};
    Object.keys(h || {}).forEach(function (n) {
      var name = String(n || "").trim().slice(0, 24);
      var t = Number(h[n]) || 0;
      var f = foldName(name);
      if (!f || !t) return;
      if (!byFold[f] || t > byFold[f].t) byFold[f] = { name: name, t: t };
    });
    var out = {};
    Object.keys(byFold).slice(0, 12).forEach(function (f) { out[byFold[f].name] = byFold[f].t; });
    return out;
  }
  function phCleanMeta(m) {
    var id = String(m.id || "");
    if (!/^[0-9a-f]{12}$/.test(id)) return null;
    var exp = Number(m.exp) || 0;
    var pid = String(m.pid || "").slice(0, 64);
    if (m.del) return { id: id, pid: pid, exp: exp, del: Number(m.del) || 1 };
    return {
      id: id,
      pid: pid,
      type: PH_TYPES[m.type] ? m.type : "acces",
      cat: m.type === "ordo" ? ordoCatOf(m.cat) : "",
      catAt: Number(m.catAt) || 0,
      at: Number(m.at) || 0,
      exp: exp,
      by: String(m.by || "").slice(0, 24),
      h: String(m.h || "").replace(/[^0-9a-f]/g, "").slice(0, 32),
      has: phCleanHas(m.has)
    };
  }
  /* Fusion : la pierre tombale gagne, l’expiration ne peut que raccourcir, l’expiré disparaît de l’état.
     1.99 : photo d’ordonnance vivante → « exp » = horizon de nettoyage, le plus grand des deux et de la fin
     d’ordonnance de la fiche fusionnée (patientOf) ; il ne fait que grandir, l’expiration réelle vient de la fiche. */
  function mergePhMeta(a, b, deleted, patientOf) {
    function ordoHorizon(m) {
      var p = patientOf ? patientOf(m.pid) : null;
      return p ? Math.max(Number(m.exp) || 0, phOrdoExp(m, p)) : (Number(m.exp) || 0);
    }
    var now = Date.now();
    var out = {};
    [a, b].forEach(function (src) {
      Object.keys(src || {}).forEach(function (id) {
        var raw = src[id];
        if (!raw || raw.id !== id) return;
        var cur = phCleanMeta(raw);
        if (cur && !cur.del && phIsOrdo(cur)) cur.exp = ordoHorizon(cur);
        if (!cur || !(cur.exp > now)) return;
        var prev = out[id];
        if (!prev) { out[id] = cur; return; }
        var exp = Math.min(prev.exp, cur.exp);
        if (!prev.del && !cur.del && phIsOrdo(prev) && phIsOrdo(cur)) exp = Math.max(prev.exp, cur.exp);
        if (prev.del || cur.del) {
          out[id] = { id: id, pid: prev.pid || cur.pid, exp: exp, del: Math.max(prev.del || 0, cur.del || 0) };
          return;
        }
        var has = {};
        [prev.has, cur.has].forEach(function (h) { Object.keys(h || {}).forEach(function (n) { has[n] = Math.max(has[n] || 0, h[n] || 0); }); });
        var keep = (cur.at || 0) && (cur.at < (prev.at || Infinity)) ? cur : prev;
        var catKeep = (cur.catAt || 0) > (prev.catAt || 0) ? cur : prev;
        out[id] = { id: id, pid: keep.pid, type: keep.type, cat: keep.type === "ordo" ? ordoCatOf(catKeep.cat) : "", catAt: Math.max(prev.catAt || 0, cur.catAt || 0), at: keep.at, exp: exp, by: keep.by, h: keep.h || prev.h || cur.h, has: phCleanHas(has) };
        if (prev.type === "tx" || cur.type === "tx") out[id].type = "tx"; /* une ancienne version a pu la ranger en « accès » */
      });
    });
    Object.keys(out).forEach(function (id) {
      var m = out[id];
      if (!m.del && m.pid && deleted && deleted[m.pid] && deleted[m.pid] >= (m.at || 0)) {
        out[id] = { id: id, pid: m.pid, exp: m.exp, del: deleted[m.pid] };
      }
    });
    return Object.keys(out).length ? out : undefined;
  }

  function idbList(prefix) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        var out = [];
        var tx = db.transaction("kv", "readonly");
        var req = tx.objectStore("kv").openCursor();
        req.onsuccess = function () {
          var c = req.result;
          if (!c) return;
          if (String(c.key).indexOf(prefix) === 0) out.push({ k: c.key, v: c.value });
          c.continue();
        };
        tx.oncomplete = function () { db.close(); resolve(out); };
        tx.onerror = function () { db.close(); resolve(out); };
      });
    }).catch(function () { return []; });
  }
  function phExpiry(rec, p) {
    if (phIsOrdo(rec)) return phOrdoExp(rec, p);
    if (rec && rec.type === "tx") return (rec.at || 0) + PH_DAYS * 86400000; /* photo de transmission : 90 jours, sans lien avec l’ordonnance */
    var lim = (rec.at || 0) + PH_DAYS * 86400000;
    var ends = ordoDateList(p).map(function (d) { return parseISODate(d).getTime() + 86400000 - 1; }).filter(function (end) {
      return end >= (rec.at || 0) && end < lim;
    });
    if (ends.length) lim = Math.max.apply(null, ends);
    return lim;
  }
  /* Expiration effective d’une copie : la plus proche entre la date fixée à la création, la règle 90 j / ordonnance,
     et celle de l’état du cabinet. Une copie reçue tard ne prolonge jamais rien. */
  function phEffExp(rec, p, m) {
    if (phIsOrdo(rec)) {
      /* 1.99 : ordonnance → la fiche décide (prolongation comprise) ; fiche pas encore reçue : la plus lointaine connue. */
      if (p) return phOrdoExp(rec, p);
      return Math.max(Number(rec.exp) || 0, m && !m.del ? phMetaExp(m, null) : 0) || phOrdoExp(rec, null);
    }
    var e = phExpiry(rec, p);
    if (Number(rec.exp) > 0) e = Math.min(e, Number(rec.exp));
    if (m && Number(m.exp) > 0) e = Math.min(e, Number(m.exp));
    return e;
  }
  /* Expiration affichée / vérifiée pour une entrée de l’état (copie pas encore reçue). */
  function phMetaEff(m, p) {
    if (phIsOrdo(m)) return phMetaExp(m, p || null);
    return Math.min(Number(m.exp) || 0, phExpiry(m, p));
  }
  function phTombstone(id, pid, exp) {
    if (!state.phMeta) state.phMeta = {};
    var m = state.phMeta[id];
    state.phMeta[id] = { id: id, pid: (m && m.pid) || pid || "", exp: Math.min((m && m.exp) || Infinity, exp || Infinity, Date.now() + PH_DAYS * 86400000), del: Date.now() };
  }
  async function purgePhotos() {
    var all = await idbList("ph:");
    var now = Date.now();
    var mm = (state && state.phMeta) || {};
    var changed = false;
    for (var i = 0; i < all.length; i++) {
      var r = all[i].v || {};
      var m = r.id ? mm[r.id] : null;
      var p = r.pid ? patientById(r.pid) : null;
      /* Patient pas encore reçu mais photo vivante dans l’état : on garde (il arrive avec l’état). */
      var gone = p ? isPatientGone(p) : !phAlive(m, now);
      var expired = now > phEffExp(r, p, m);
      /* 1.99 : copie d’ordonnance déjà partagée (empreinte) mais plus dans l’état = nettoyée partout : on l’efface aussi
         (évite qu’une date prolongée plus tard ne la fasse revivre sur ce seul téléphone). */
      var orphan = phIsOrdo(r) && !!r.h && !m && phSyncOn();
      if ((m && m.del) || gone || expired || orphan) {
        await idbDel(all[i].k);
        /* Pierre tombale : patient supprimé, ou expiration fixe (accès / carte vitale). Pas pour la fin d’ordonnance :
           chaque téléphone l’applique selon sa fiche, une fiche en retard ne doit rien effacer chez les autres. */
        if (phSyncOn() && m && !m.del && r.id && (gone || !phIsOrdo(r))) { phTombstone(r.id, r.pid, m.exp); changed = true; }
      }
    }
    if (state && state.phMeta) {
      Object.keys(state.phMeta).forEach(function (id) {
        var sm = state.phMeta[id];
        var e = Number(sm.exp) || 0;
        if (!sm.del && phIsOrdo(sm)) {
          /* Horizon de nettoyage d’une ordonnance : suit une date de fin prolongée (ne raccourcit jamais). */
          var sp = phPatientOf(sm.pid);
          var d = sp && !isPatientGone(sp) ? phOrdoExp(sm, sp) : 0;
          if (d > e) { sm.exp = e = d; changed = true; }
        }
        if (!(e > now)) { delete state.phMeta[id]; changed = true; }
      });
    }
    Object.keys(phRx).forEach(function (id) {
      if ((mm[id] && !phAlive(mm[id], now)) || (phRx[id].t || 0) < now - 120000) delete phRx[id];
    });
    if (changed && unlocked && key) persist(false);
    return changed;
  }
  async function phHashHex(u8) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", u8));
    var s = "";
    for (var i = 0; i < 16; i++) s += ("0" + d[i].toString(16)).slice(-2);
    return s;
  }
  function phBlobOf(rec) {
    return concat(unb64(rec.iv), new Uint8Array(rec.ct));
  }
  async function phLocalIds(pid) {
    var list = await idbList(pid ? "ph:" + pid + ":" : "ph:");
    var out = {};
    list.forEach(function (x) { if (x.v && x.v.id) out[x.v.id] = x; });
    return out;
  }
  async function phCountKind(pid, tx) {
    var list = await idbList("ph:" + pid + ":");
    var ids = {};
    list.forEach(function (x) { if (x.v && x.v.id && ((x.v.type === "tx") === tx)) ids[x.v.id] = true; });
    var now = Date.now();
    Object.keys((state && state.phMeta) || {}).forEach(function (id) {
      var m = state.phMeta[id];
      if (m.pid !== pid) return;
      if (m.del) { delete ids[id]; return; }
      if (phAlive(m, now) && ((m.type === "tx") === tx)) ids[id] = true;
    });
    return Object.keys(ids).length;
  }
  async function phCountFor(pid) { return phCountKind(pid, false); }
  async function phCountTx(pid) { return phCountKind(pid, true); }
  function phNoteHave(id, t) {
    var me = localDisplayName();
    var m = state.phMeta && state.phMeta[id];
    if (!me || !phAlive(m)) return false;
    if (!m.has) m.has = {};
    var f = foldName(me);
    var known = Object.keys(m.has).some(function (n) { return foldName(n) === f; });
    if (known) return false;
    m.has[me] = t || Date.now();
    return true;
  }
  async function phSave(dataUrl, type, pidArg, catArg) {
    var pid = pidArg || editingId;
    if (!pid || !key || !dataUrl) return false;
    if (type === "tx") {
      if ((await phCountTx(pid)) >= PH_TX_MAX) { toast(PH_TX_MAX + " photos de transmission au plus pour ce patient (90 jours)."); return false; }
    } else if ((await phCountFor(pid)) >= PH_MAX) { toast("6 photos maximum pour ce patient."); return false; }
    var bytes = unb64(dataUrl.split(",")[1] || "");
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, bytes);
    var id = randHex(6);
    var at = Date.now();
    var me = localDisplayName() || "";
    var rec = { v: 1, pid: pid, id: id, type: type, cat: type === "ordo" ? ordoCatOf(catArg) : "", catAt: type === "ordo" && ordoCatOf(catArg) ? at : 0, at: at, iv: b64(iv), ct: ct, by: me };
    rec.exp = phExpiry(rec, patientById(pid));
    var sync = phSyncOn();
    if (sync) rec.h = await phHashHex(phBlobOf(rec));
    await idbPut("ph:" + pid + ":" + id, rec);
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (eP) {}
    if (sync) {
      if (!state.phMeta) state.phMeta = {};
      var has = {};
      if (me) has[me] = at;
      state.phMeta[id] = { id: id, pid: pid, type: type, cat: rec.cat, catAt: rec.catAt, at: at, exp: rec.exp, by: me, h: rec.h, has: has };
      await persist(true);
      phPush(id);
      phCloudPushAll().catch(function () {});
    }
    return id;
  }
  /* Photos prises avant la réplication (1.91 → 1.95) : on les déclare au cabinet, avec leur expiration d’origine. */
  async function phAdoptLocal() {
    if (!phSyncOn()) return;
    var all = await idbList("ph:");
    var now = Date.now();
    var changed = false;
    if (!state.phMeta) state.phMeta = {};
    for (var i = 0; i < all.length; i++) {
      var r = all[i].v || {};
      if (!r.id || !r.pid || state.phMeta[r.id]) continue;
      if (phIsOrdo(r) && r.h) continue; /* déjà partagée puis nettoyée : pas de retour */
      var p = patientById(r.pid);
      if (!p || isPatientGone(p)) continue;
      var exp = phEffExp(r, p, null);
      if (exp <= now) continue;
      r.exp = exp;
      r.h = r.h || await phHashHex(phBlobOf(r));
      await idbPut(all[i].k, r);
      var who = r.by || localDisplayName() || "";
      var has = {};
      if (localDisplayName()) has[localDisplayName()] = now;
      state.phMeta[r.id] = { id: r.id, pid: r.pid, type: r.type, cat: r.type === "ordo" ? ordoCatOf(r.cat) : "", catAt: Number(r.catAt) || 0, at: r.at, exp: exp, by: who, h: r.h, has: has };
      changed = true;
    }
    if (changed) persist(true);
    phCloudSync();
  }
  function phPublish(obj) {
    if (!phSyncOn() || !mqttHandle || !mqttHandle.publishTo || !mqttLive) return Promise.resolve(false);
    obj.src = PH_SRC;
    return encV2(obj, secu.ck).then(function (env) {
      env.kind = "ph";
      return mqttHandle && mqttHandle.publishTo ? mqttHandle.publishTo("ph", JSON.stringify(env), false) : false;
    });
  }
  async function phPush(id) {
    if (!phSyncOn() || phSending[id]) return;
    var m = state.phMeta && state.phMeta[id];
    if (!phAlive(m)) return;
    var loc = (await phLocalIds(m.pid))[id];
    if (!loc || !loc.v || !loc.v.ct) return;
    var p = patientById(m.pid);
    if (Date.now() > phEffExp(loc.v, p, m)) return;
    phSending[id] = true;
    try {
      var blob = phBlobOf(loc.v);
      var n = Math.ceil(blob.length / PH_CHUNK);
      var hdr = { pid: m.pid, type: m.type, cat: ordoCatOf(m.cat), catAt: Number(m.catAt) || 0, at: m.at, exp: phIsOrdo(m) ? Math.max(Number(m.exp) || 0, phMetaExp(m, p)) : m.exp, by: m.by, h: m.h };
      for (var i = 0; i < n; i++) {
        if (!phAlive(state.phMeta && state.phMeta[id])) break;
        var ok = await phPublish({ op: "chunk", id: id, i: i, n: n, m: hdr, d: b64(blob.subarray(i * PH_CHUNK, (i + 1) * PH_CHUNK)) });
        if (!ok) break;
        await new Promise(function (r) { setTimeout(r, 30); });
      }
    } catch (eS) {
    } finally {
      phSending[id] = false;
    }
  }
  async function phMissingIds() {
    var now = Date.now();
    var mine = await phLocalIds("");
    return Object.keys((state && state.phMeta) || {}).filter(function (id) {
      var m = state.phMeta[id];
      if (!phAlive(m, now) || mine[id]) return false;
      var p = patientById(m.pid);
      return !!p && !isPatientGone(p);
    });
  }
  async function phAskMissing(force) {
    if (!phSyncOn() || !mqttLive) return;
    var now = Date.now();
    if (!force && now - phWantAt < 15000) return;
    var ids = await phMissingIds();
    if (!ids.length) return;
    phWantAt = now;
    await phPublish({ op: "want", ids: ids.slice(0, 40) });
  }
  async function phOnMsg(env) {
    if (!phSyncOn() || !env || !env.ct || !env.iv) return;
    var o;
    try { o = await decryptEnvelope(env, secu.ck); } catch (eD) { return; }
    if (!o || o.src === PH_SRC) return;
    if (o.op === "want") phOnWant(o);
    else if (o.op === "cu") phOnCloudHint(o);
    else if (o.op === "chunk") await phOnChunk(o);
  }
  async function phOnWant(o) {
    var mine = await phLocalIds("");
    (o.ids || []).slice(0, 40).forEach(function (id) {
      id = String(id || "");
      if (!mine[id] || !phAlive(state.phMeta && state.phMeta[id])) return;
      var delay = 150 + Math.floor(Math.random() * 1200);
      setTimeout(function () {
        if ((phSeenOther[id] || 0) > Date.now() - 8000) return; /* un autre téléphone l’envoie déjà */
        phPush(id);
      }, delay);
    });
  }
  async function phOnChunk(o) {
    var id = String(o.id || "");
    if (!/^[0-9a-f]{12}$/.test(id)) return;
    var now = Date.now();
    phSeenOther[id] = now;
    var m = state.phMeta && state.phMeta[id];
    var hm = o.m || {};
    if (m && !phAlive(m, now)) return; /* supprimée ou expirée : refusée */
    var exp = phRxExp(m, hm);
    if (!(exp > now)) return;
    var n = o.n | 0, i = o.i | 0;
    if (n < 1 || n > 64 || i < 0 || i >= n || typeof o.d !== "string") return;
    var rx = phRx[id];
    if (!rx || rx.n !== n) rx = phRx[id] = { n: n, parts: new Array(n), got: 0, t: now };
    if (!rx.parts[i]) { rx.parts[i] = unb64(o.d); rx.got++; }
    rx.t = now;
    if (rx.got === 1 && editingId && editingId === (m ? m.pid : hm.pid)) phRenderSoon();
    if (rx.got < n) return;
    delete phRx[id];
    var total = 0;
    rx.parts.forEach(function (u) { total += u.length; });
    var blob = new Uint8Array(total);
    var off = 0;
    rx.parts.forEach(function (u) { blob.set(u, off); off += u.length; });
    await phAcceptBlob(id, blob, hm, exp);
  }
  /* Expiration d’une copie reçue (relais ou stockage en ligne) : même règle que l’émetteur. */
  function phRxExp(m, hm) {
    hm = hm || {};
    if ((m ? m.type : hm.type) === "ordo") {
      /* 1.99 : ordonnance → fin d’ordonnance de notre fiche (même règle que l’émetteur) ; fiche inconnue : celle annoncée. */
      var op = phPatientOf(String((m && m.pid) || hm.pid || ""));
      return op ? phOrdoExp({ at: (m && m.at) || Number(hm.at) || 0 }, op) : Math.max(Number(hm.exp) || 0, m ? Number(m.exp) || 0 : 0);
    }
    return Math.min(Number(hm.exp) || 0, m ? Number(m.exp) || 0 : Infinity, (Number(hm.at) || 0) + PH_DAYS * 86400000);
  }
  /* Copie complète reçue : vérifiée (empreinte de l’état), puis gardée chiffrée dans l’IndexedDB. */
  async function phAcceptBlob(id, blob, hm, exp) {
    var m = state.phMeta && state.phMeta[id];
    hm = hm || {};
    if (!(exp > Date.now())) return false;
    var pid = String((m && m.pid) || hm.pid || "");
    if (!pid || (await phLocalIds(pid))[id]) return false;
    var h = await phHashHex(blob);
    var want = (m && m.h) || String(hm.h || "");
    if (!want || h !== want || blob.length < 13) return false;
    var rec = {
      v: 1, pid: pid, id: id,
      type: (m && m.type) || (PH_TYPES[hm.type] ? hm.type : "acces"),
      cat: ordoCatOf((m && (m.catAt || 0) >= (Number(hm.catAt) || 0) ? m.cat : hm.cat)),
      catAt: Math.max(Number(m && m.catAt) || 0, Number(hm.catAt) || 0),
      at: (m && m.at) || Number(hm.at) || 0,
      exp: exp, by: String((m && m.by) || hm.by || "").slice(0, 24), h: h,
      iv: b64(blob.subarray(0, 12)), ct: blob.slice(12).buffer
    };
    var cur = state.phMeta && state.phMeta[id];
    if (cur && !phAlive(cur)) return false;
    await idbPut("ph:" + pid + ":" + id, rec);
    if (!state.phMeta) state.phMeta = {};
    if (!state.phMeta[id]) {
      var mc = phCleanMeta({ id: id, pid: pid, type: rec.type, cat: rec.cat, catAt: rec.catAt, at: rec.at, exp: exp, by: rec.by, h: h, has: {} });
      if (mc) state.phMeta[id] = mc;
    }
    phNoteHave(id, Date.now());
    persist(false);
    if (editingId === pid) renderPatientPhotos();
    if (rec.type === "tx") txPhotoRefreshSoon();
    return true;
  }
  var phRenderTimer = null;
  function phRenderSoon() {
    clearTimeout(phRenderTimer);
    phRenderTimer = setTimeout(function () { if (editingId) renderPatientPhotos(); }, 120);
  }
  function phSigFor(pid) {
    var mm = (state && state.phMeta) || {};
    return pid + "|" + Object.keys(mm).filter(function (id) { return mm[id].pid === pid; }).sort().map(function (id) {
      var m = mm[id];
      return id + ":" + (m.del ? "x" : Object.keys(m.has || {}).sort().join(","));
    }).join(";");
  }
  /* Après chaque fusion de l’état : suppressions / expirations appliquées, demande de ce qui manque. */
  function phAfterMerge() {
    if (!phSyncOn()) return;
    purgePhotos().then(function () {
      phAskMissing(false);
      phCloudSync();
      if (editingId && $("modal-patient") && !$("modal-patient").hidden) {
        var sig = phSigFor(editingId);
        if (sig !== phLastSig) renderPatientPhotos();
      }
    }).catch(function () {});
  }
  function phOnConnect() {
    setTimeout(function () { phAskMissing(true).catch(function () {}); phCloudSync(); }, 1500);
  }
  function phStartSweep() {
    if (phSweepTimer) clearInterval(phSweepTimer);
    phSweepTimer = setInterval(function () {
      if (!unlocked) return;
      purgePhotos().then(function (ch) {
        if (ch && editingId) renderPatientPhotos();
        phAskMissing(false);
        phCloudSync();
      }).catch(function () {});
    }, 60000);
  }
  function phStopSweep() {
    if (phSweepTimer) clearInterval(phSweepTimer);
    phSweepTimer = null;
    phRx = {};
    phSending = {};
    phSeenOther = {};
    phWantAt = 0;
    phLastSig = "";
    phCloudMiss = {};
    phCloudK = null;
    phCloudKFor = null;
  }
  /* —— 2.0 : copie chiffrée en ligne (serveur aveugle). ——
     - Le bloc envoyé est exactement celui qui circule déjà par les relais : iv + image chiffrée AES-GCM avec la clé du cabinet.
     - Nom du bloc = HMAC-SHA256(clé dérivée de la clé du cabinet, « n:<id> ») : 64 hex, non devinable, sans lien visible
       avec le cabinet, le patient ou le type. Aucune métadonnée en clair (ni nom, ni date de prise, ni type).
     - Jeton d’effacement = HMAC(« d:<id> ») : seuls les membres du cabinet peuvent le recalculer ; le serveur n’en garde que
       l’empreinte SHA-256.
     - Expiration côté serveur = date d’effacement de la photo (horizon pour une ordonnance) ; suppression / pierre tombale
       → DELETE. Le serveur efface de lui-même à l’expiration (KV).
     - En plus du téléphone à téléphone : rien ne change si le serveur est injoignable. —— */
  var phCloudK = null;
  var phCloudKFor = null;
  var phCloudMiss = {};
  var phCloudGone = {};
  var phCloudBusy = false;
  var phCloudPullBusy = false;
  var PH_CLOUD_MAX_DAYS = 700;
  var PH_CLOUD_RETRY_MAX = 3 * 60000; /* 1.99.10 : une photo pas encore en ligne est redemandée au plus toutes les 3 min */
  var phCloudPullAgain = false;
  var phCloudKickAt = 0;
  function phCloudOn() {
    return !!PH_CLOUD_URL && phSyncOn() && !!secu.ckRaw && typeof fetch === "function" && !!(crypto && crypto.subtle);
  }
  function phHex(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i++) s += ("0" + u8[i].toString(16)).slice(-2);
    return s;
  }
  async function phCloudKey() {
    if (!phCloudK || phCloudKFor !== secu.ckRaw) {
      phCloudKFor = secu.ckRaw;
      var raw = secu.ckRaw instanceof Uint8Array ? secu.ckRaw : new Uint8Array(secu.ckRaw);
      var base = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      var sub = new Uint8Array(await crypto.subtle.sign("HMAC", base, new TextEncoder().encode("vydel-photos-v1")));
      phCloudK = await crypto.subtle.importKey("raw", sub, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    }
    return phCloudK;
  }
  async function phCloudMac(label) {
    var k = await phCloudKey();
    return phHex(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(label))));
  }
  async function phCloudNames(id) {
    var tok = await phCloudMac("d:" + id);
    return {
      name: await phCloudMac("n:" + id),
      tok: tok,
      del: phHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok)))),
      tag: (await phCloudMac("tag")).slice(0, 8)
    };
  }
  function phCloudReq(name, init) {
    init = init || {};
    init.cache = "no-store";
    init.credentials = "omit";
    init.referrerPolicy = "no-referrer";
    return fetch(PH_CLOUD_URL + "/p/" + name, init);
  }
  function phCloudPutHeaders(exp, del, grp) {
    var h = { "Content-Type": "application/octet-stream", "X-Exp": String(exp), "X-Del": del };
    if (grp) h["X-Grp"] = grp;
    return h;
  }
  /* Date d’effacement à donner au serveur : celle de l’état (horizon de nettoyage pour une ordonnance). */
  function phCloudExp(m, p) {
    var e = phIsOrdo(m) ? Math.max(Number(m.exp) || 0, phMetaExp(m, p)) : Math.min(Number(m.exp) || 0, phMetaEff(m, p));
    return Math.min(e, Date.now() + PH_CLOUD_MAX_DAYS * 86400000);
  }
  /* Envoie en ligne les photos que ce téléphone a et que le serveur n’a pas (ou avec une date plus courte). */
  async function phCloudPushAll() {
    if (!phCloudOn() || phCloudBusy || (typeof navigator !== "undefined" && navigator.onLine === false)) return 0;
    phCloudBusy = true;
    var sent = 0;
    var upIds = [];
    try {
      /* 1.99.8 : cabinet en essai → identifiant opaque de ses photos, pour l’effacement à fin d’essai + 30 jours sans abonnement */
      var grp = essaiActive() ? await phCloudMac("grp") : "";
      var all = await idbList("ph:");
      for (var i = 0; i < all.length; i++) {
        if (!phCloudOn()) break;
        var r = all[i].v || {};
        var m = r.id && state.phMeta ? state.phMeta[r.id] : null;
        if (!r.ct || !r.iv || !phAlive(m)) continue;
        var p = patientById(m.pid);
        if (p && isPatientGone(p)) continue;
        var exp = phCloudExp(m, p);
        if (!(exp > Date.now() + 120000)) continue;
        var nm = await phCloudNames(r.id);
        var mark = nm.tag + ":" + Math.floor(exp / 86400000);
        if (r.cu === mark) continue;
        var ok = false;
        try {
          var hd = await phCloudReq(nm.name, { method: "HEAD" });
          if (hd.status === 200 && Number(hd.headers.get("X-Exp") || 0) >= exp - 86400000) ok = true;
          else if (hd.status === 200 || hd.status === 404) {
            var blob = phBlobOf(r);
            var up = await phCloudReq(nm.name, { method: "PUT", headers: phCloudPutHeaders(exp, nm.del, grp), body: blob });
            ok = up.status === 201 || up.status === 409;
            if (up.status === 201) { sent++; upIds.push(r.id); }
          }
        } catch (eN) { ok = false; }
        if (!ok) continue;
        r.cu = mark;
        await idbPut(all[i].k, r);
        if (editingId === r.pid) phRenderSoon();
      }
    } finally {
      phCloudBusy = false;
      phRefreshPending().catch(function () {}); /* 1.99.41 : la pastille compte les photos */
    }
    /* 1.99.10 : les téléphones en ligne la téléchargent tout de suite (sans attendre leur prochain passage). */
    if (upIds.length) phPublish({ op: "cu", ids: upIds.slice(0, 40) }).catch(function () {});
    return sent;
  }
  /* Récupère en ligne les photos de l’état que ce téléphone n’a pas encore (sans attendre un autre téléphone). */
  async function phCloudPull() {
    if (!phCloudOn() || (typeof navigator !== "undefined" && navigator.onLine === false)) return 0;
    if (phCloudPullBusy) { phCloudPullAgain = true; return 0; }
    phCloudPullBusy = true;
    phCloudPullAgain = false;
    var got = 0;
    try {
      var ids = await phMissingIds();
      var now = Date.now();
      for (var i = 0; i < ids.length && i < 40; i++) {
        var id = ids[i];
        var miss = phCloudMiss[id];
        if (miss && miss.until > now) continue;
        if (!phCloudOn()) break;
        var m = state.phMeta[id];
        if (!m || !m.h) continue;
        try {
          var nm = await phCloudNames(id);
          var res = await phCloudReq(nm.name, { method: "GET" });
          if (res.status !== 200) {
            var n = miss ? miss.n + 1 : 1;
            phCloudMiss[id] = { n: n, until: Date.now() + Math.min(PH_CLOUD_RETRY_MAX, 15000 * Math.pow(2, n - 1)) };
            continue;
          }
          var blob = new Uint8Array(await res.arrayBuffer());
          var hm = { pid: m.pid, type: m.type, at: m.at, exp: phIsOrdo(m) ? Math.max(Number(m.exp) || 0, phMetaExp(m)) : m.exp, by: m.by, h: m.h };
          if (await phAcceptBlob(id, blob, hm, phRxExp(m, hm))) { got++; delete phCloudMiss[id]; }
          else phCloudMiss[id] = { n: 9, until: Date.now() + PH_CLOUD_RETRY_MAX };
        } catch (eG) {
          phCloudMiss[id] = { n: 1, until: Date.now() + 20000 };
        }
      }
    } finally {
      phCloudPullBusy = false;
    }
    if (phCloudPullAgain) { phCloudPullAgain = false; setTimeout(function () { phCloudPull().catch(function () {}); }, 300); }
    phRefreshPending().catch(function () {}); /* 1.99.41 : la pastille compte les photos */
    return got;
  }
  /* Pierres tombales de l’état → effacement de la copie en ligne (une fois par session et par photo). */
  async function phCloudDelGone() {
    if (!phCloudOn() || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
    var mm = (state && state.phMeta) || {};
    var dd = (state && state.deleted) || {};
    /* Pierre tombale, ou patient supprimé (même règle que la fusion de l’état : suppression postérieure à la prise). */
    var ids = Object.keys(mm).filter(function (id) {
      var m = mm[id];
      if (!m || phCloudGone[id]) return false;
      return !!m.del || !!(m.pid && dd[m.pid] && dd[m.pid] >= (m.at || 0));
    });
    for (var i = 0; i < ids.length; i++) {
      try {
        var nm = await phCloudNames(ids[i]);
        var res = await phCloudReq(nm.name, { method: "DELETE", headers: { "X-Del-Token": nm.tok } });
        if (res.status === 204 || res.status === 404 || res.status === 403) phCloudGone[ids[i]] = 1;
      } catch (eX) {}
    }
  }
  /* 1.99.10 : relance immédiate (retour au premier plan, réseau revenu, fiche ouverte, copie annoncée par un autre téléphone).
     pid : seulement les photos de cette fiche ; sans pid : toutes. Au plus une relance générale toutes les 5 s. */
  function phCloudKick(pid) {
    if (!phCloudOn()) return Promise.resolve();
    var now = Date.now();
    if (!pid && now - phCloudKickAt < 5000) return Promise.resolve();
    if (!pid) phCloudKickAt = now;
    var mm = (state && state.phMeta) || {};
    Object.keys(phCloudMiss).forEach(function (id) {
      if (!pid || (mm[id] && mm[id].pid === pid)) delete phCloudMiss[id];
    });
    return pid ? phCloudPull().catch(function () {}) : phCloudSync();
  }
  function phOnCloudHint(o) {
    var mm = (state && state.phMeta) || {};
    (o.ids || []).slice(0, 40).forEach(function (id) { id = String(id || ""); if (mm[id]) delete phCloudMiss[id]; });
    phCloudPull().catch(function () {});
  }
  function phCloudSync() {
    if (!phCloudOn()) return Promise.resolve();
    return phCloudDelGone().then(phCloudPull).then(phCloudPushAll).catch(function () {});
  }
  async function phOpen(rec) {
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(rec.iv) }, key, rec.ct);
    return URL.createObjectURL(new Blob([pt], { type: "image/jpeg" }));
  }
  function phRevokeGrid(g) {
    if (!g) return;
    Array.prototype.forEach.call(g.querySelectorAll("img"), function (im) { try { URL.revokeObjectURL(im.src); } catch (e) {} });
    g.innerHTML = "";
  }
  function phNameList(names) {
    if (!names.length) return "";
    if (names.length === 1) return names[0];
    return names.slice(0, -1).join(", ") + " ou " + names[names.length - 1];
  }
  function phOthers(m) {
    var me = foldName(localDisplayName());
    var out = [];
    var anon = false;
    Object.keys((m && m.has) || {}).forEach(function (n) {
      var f = foldName(n);
      if (!f || f === me) return;
      if (isHiddenPresence(n)) { anon = true; return; }
      out.push(n);
    });
    if (anon) out.push("un autre téléphone");
    return out;
  }
  /* Piste 2 : l'emplacement de la photo reste affiché, en une courte ligne (la copie en ligne n'est plus détaillée). */
  function phWhere(item) {
    if (!phSyncOn()) return "Sur ce téléphone uniquement";
    var m = item.m;
    var others = phOthers(m);
    var up = !!(item.v && item.v.cu);
    if (item.local) {
      if (others.length) return "Aussi chez " + others.join(", ").replace(/, ([^,]*)$/, " et $1");
      return up ? "Gardée en ligne" : "Envoi en ligne dès que ce téléphone a du réseau";
    }
    if (phRx[m.id]) return "Téléchargement en cours…";
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "Pas encore sur ce téléphone · se télécharge dès qu’il a du réseau";
    return "Pas encore sur ce téléphone · téléchargement automatique";
  }
  async function fillPhotoGrid(gridId, items, p, seq) {
    var g = $(gridId);
    if (!g) return true;
    phRevokeGrid(g);
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var r = it.v || it.m;
      var fig = document.createElement("figure");
      fig.className = "ph-item" + (it.local ? "" : " ph-wait");
      if (it.local) {
        var url = "";
        try { url = await phOpen(it.v); } catch (eD) { url = ""; }
        if (seq !== phRenderSeq) { if (url) URL.revokeObjectURL(url); return false; }
        if (url) {
          var im = document.createElement("img");
          im.src = url;
          im.alt = PH_TYPES[r.type] || "Photo";
          im.addEventListener("click", (function (u) { return function () { phView(u); }; })(url));
          fig.appendChild(im);
        } else {
          var bad = document.createElement("div");
          bad.className = "ph-bad";
          bad.textContent = "Illisible";
          fig.appendChild(bad);
        }
      } else {
        var wait = document.createElement("div");
        wait.className = "ph-bad ph-pending";
        wait.textContent = "⬇️ Téléchargement…";
        fig.appendChild(wait);
      }
      var cap = document.createElement("figcaption");
      var ex = new Date(it.local ? phEffExp(it.v, p, it.m) : phMetaEff(it.m, p));
      var exOpt = { day: "numeric", month: "short" };
      if (ex.getFullYear() !== new Date().getFullYear()) exOpt.year = "numeric"; /* 1.99 : fin d’ordonnance parfois l’an prochain */
      cap.textContent = (r.type === "ordo" ? "Ordonnance " + ordoCatLabel(ordoCatOf(r.cat || (it.m && it.m.cat))) : (PH_TYPES[r.type] || "Photo")) + " · effacée le " + ex.toLocaleDateString("fr-FR", exOpt);
      var where = document.createElement("span");
      where.className = "ph-where";
      where.textContent = phWhere(it);
      cap.appendChild(where);
      fig.appendChild(cap);
      var del = document.createElement("button");
      del.type = "button";
      del.className = "ph-del";
      del.setAttribute("aria-label", "Supprimer la photo");
      del.textContent = "×";
      del.addEventListener("click", (function (k, id, pid) {
        return function () {
          var sync = phSyncOn();
          askConfirm("Supprimer la photo ?", sync ? "Elle est effacée sur tous les téléphones du cabinet." : "Elle est effacée de ce téléphone.", function () {
            phDelete(k, id, pid);
          });
        };
      })(it.k || "", r.id, r.pid));
      fig.appendChild(del);
      g.appendChild(fig);
    }
    return true;
  }
  async function phClassifyOrdo(k, id, pid, cat) {
    cat = ordoCatOf(cat);
    if (!cat || !id) return;
    var now = Date.now();
    if (k) {
      var list = await idbList("ph:" + pid + ":");
      var found = list.filter(function (x) { return x.k === k; })[0];
      if (found && found.v) { found.v.cat = cat; found.v.catAt = now; await idbPut(k, found.v); }
    }
    if (phSyncOn() && state.phMeta && state.phMeta[id] && !state.phMeta[id].del) {
      state.phMeta[id].cat = cat; state.phMeta[id].catAt = now;
      await persist(true);
    }
    toast("Ordonnance classée : " + ordoCatLabel(cat));
    renderPatientPhotos();
  }
  function phDelete(k, id, pid) {
    var done = k ? idbDel(k) : Promise.resolve();
    if (phSyncOn() && id && state.phMeta && state.phMeta[id]) {
      phTombstone(id, pid, state.phMeta[id].exp);
      persist(true);
      phCloudDelGone().catch(function () {});
    }
    return done.then(renderPatientPhotos);
  }
  function phHidePickers(keepTypes) {
    if ($("ph-source")) $("ph-source").hidden = true;
    if ($("ordo-ph-source")) $("ordo-ph-source").hidden = true;
  }
  function phShowSource(fromOrdo) {
    if ($("ph-source")) $("ph-source").hidden = !!fromOrdo;
    if ($("ordo-ph-source")) $("ordo-ph-source").hidden = !fromOrdo;
  }
  function phSetAddState(full, unsaved) {
    var msgSave = "Enregistrez d’abord la fiche, puis rouvrez-la pour ajouter des photos.";
    var msgFull = "6 photos maximum. Supprimez-en une pour en ajouter.";
    [["ph-msg", "btn-ph-add"], ["ordo-ph-msg", "btn-ordo-ph-add"]].forEach(function (ids) {
      var msg = $(ids[0]), add = $(ids[1]);
      if (add) add.disabled = !!(unsaved || full);
      if (ids[1] === "btn-ph-add") Array.prototype.forEach.call(document.querySelectorAll("#ph-types [data-ph]"), function (b) { b.disabled = !!(unsaved || full); });
      if (msg) {
        if (unsaved) { msg.hidden = false; msg.textContent = msgSave; }
        else if (full) { msg.hidden = false; msg.textContent = msgFull; }
        else { msg.hidden = true; msg.textContent = ""; }
      }
    });
    if (unsaved || full) phHidePickers();
  }
  var PH_TXT_CLOUD = {
    lock: "🔒 Chiffrées · partagées avec le cabinet",
    ordo: "Visibles par tout le cabinet. Effacées à la fin de l’ordonnance, sinon après 90 jours. 6 maximum.",
    photos: "Visibles par tout le cabinet. Effacées à la fin de l’ordonnance, sinon après 90 jours. 6 maximum."
  };
  var PH_TXT = {
    sync: PH_TXT_CLOUD,
    cloud: PH_TXT_CLOUD,
    local: {
      lock: "🔒 Sur ce téléphone uniquement",
      ordo: "Visibles seulement sur ce téléphone. Effacées à la fin de l’ordonnance, sinon après 90 jours. 6 maximum.",
      photos: "Visibles seulement sur ce téléphone. Effacées à la fin de l’ordonnance, sinon après 90 jours. 6 maximum."
    }
  };
  function phSetTexts() {
    var t = phSyncOn() ? (phCloudOn() ? PH_TXT.cloud : PH_TXT.sync) : PH_TXT.local;
    [["ph-lock", t.lock], ["ordo-ph-lock", t.lock], ["ph-hint", t.photos], ["ordo-ph-hint", t.ordo]].forEach(function (x) {
      if ($(x[0]) && $(x[0]).textContent !== x[1]) $(x[0]).textContent = x[1];
    });
  }
  async function renderPatientPhotos() {
    var seq = ++phRenderSeq;
    phRevokeGrid($("ph-grid"));
    phRevokeGrid($("ordo-ph-grid"));
    phSetTexts();
    if (!editingId) {
      phLastSig = "";
      phSetAddState(false, true);
      return;
    }
    var pid = editingId;
    var local = await idbList("ph:" + pid + ":");
    if (seq !== phRenderSeq) return;
    var p = patientById(pid);
    var mm = (state && state.phMeta) || {};
    var now = Date.now();
    var items = [];
    var seen = {};
    local.forEach(function (x) {
      if (x.v && x.v.type === "tx") { seen[x.v.id] = true; return; }
      var m = x.v && x.v.id ? mm[x.v.id] : null;
      if (m && m.del) return;
      if (now > phEffExp(x.v, p, m)) return;
      seen[x.v.id] = true;
      items.push({ local: true, k: x.k, v: x.v, m: m });
    });
    if (phSyncOn()) {
      Object.keys(mm).forEach(function (id) {
        var m = mm[id];
        if (seen[id] || m.pid !== pid || m.type === "tx" || !phAlive(m, now)) return;
        if (now > phMetaEff(m, p)) return;
        items.push({ local: false, m: m });
      });
    }
    phLastSig = phSigFor(pid);
    if (items.some(function (a) { return !a.local; }) && (pid !== phKickedPid || Date.now() - phKickedAt > 10000)) { phKickedPid = pid; phKickedAt = Date.now(); phCloudKick(pid); }
    items.sort(function (a, b) { return ((a.v || a.m).at || 0) - ((b.v || b.m).at || 0); });
    var ordoItems = items.filter(function (a) {
      var r = a.v || a.m;
      if (r.type !== "ordo") return false;
      if (ficheTab === "ordobsi") return ordoCatOf(r.cat || (a.m && a.m.cat)) === "bsi";
      if (ficheTab === "ordoautre") return ordoCatOf(r.cat || (a.m && a.m.cat)) !== "bsi";
      return true;
    });
    if (!(await fillPhotoGrid("ph-grid", items, p, seq))) return;
    if (!(await fillPhotoGrid("ordo-ph-grid", ordoItems, p, seq))) return;
    phSetAddState(items.length >= PH_MAX, false);
  }
  function phView(url) {
    if (!$("modal-ph-view")) return;
    $("ph-view-img").src = url;
    $("modal-ph-view").hidden = false;
  }
  if ($("modal-ph-view")) $("modal-ph-view").addEventListener("click", function () {
    $("modal-ph-view").hidden = true;
    $("ph-view-img").removeAttribute("src");
  });
  if ($("btn-ph-add")) $("btn-ph-add").addEventListener("click", function () {
    phHidePickers(true);
    if ($("ph-types")) $("ph-types").hidden = false;
  });
  if ($("btn-ordo-ph-add")) $("btn-ordo-ph-add").addEventListener("click", function () {
    if (!editingId) return;
    phPendingType = "ordo";
    phPendingCat = ficheTab === "ordobsi" ? "bsi" : "";
    phShowSource(true);
  });
  Array.prototype.forEach.call(document.querySelectorAll("#ph-types [data-ph]"), function (b) {
    b.addEventListener("click", function () {
      phPendingType = b.getAttribute("data-ph");
      phPendingCat = phPendingType === "ordo" ? ordoCatForm.photo : "";
      phShowSource(false);
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll(".ph-source [data-ph-src]"), function (b) {
    b.addEventListener("click", function () {
      var src = b.getAttribute("data-ph-src");
      var inp = src === "gallery" ? $("ph-input-gallery") : $("ph-input");
      if (!inp) return;
      inp.value = "";
      inp.click();
    });
  });
  function phOnChosenFiles(inp) {
    var files = inp && inp.files ? Array.prototype.slice.call(inp.files) : [];
    var type = phPendingType || "acces";
    var cat = type === "ordo" ? ordoCatOf(phPendingCat) : "";
    if (inp) inp.value = "";
    if (!files.length) return;
    var i = 0;
    var saved = 0;
    function next() {
      if (i >= files.length) {
        if (saved) {
          var sync = phSyncOn();
          if (sync) pushPing("photo"); /* 1.99.61 : photo ajoutée dans la fiche (ordonnance, plaie…) → notification (type seul) */
          var cl = sync && phCloudOn();
          var one = sync ? "Photo enregistrée (chiffrée). Une copie chiffrée est gardée en ligne pour tout le cabinet." : "Photo enregistrée sur ce téléphone (chiffrée).";
          var many = sync ? saved + " photos enregistrées (chiffrées). Une copie chiffrée est gardée en ligne pour tout le cabinet." : saved + " photos enregistrées sur ce téléphone (chiffrées).";
          toast(saved === 1 ? one : many);
          phHidePickers();
        }
        renderPatientPhotos();
        return;
      }
      var f = files[i++];
      compressImageFile(f, function (url) {
        if (!url) { toast("Photo illisible ou trop lourde."); next(); return; }
        phSave(url, type, null, cat).then(function (ok) {
          if (ok) saved++;
          next();
        }).catch(function () { toast("Enregistrement impossible."); next(); });
      }, { q: 0.75, limit: 600000 });
    }
    next();
  }
  if ($("ph-input")) $("ph-input").addEventListener("change", function () { phOnChosenFiles($("ph-input")); });
  if ($("ph-input-gallery")) $("ph-input-gallery").addEventListener("change", function () { phOnChosenFiles($("ph-input-gallery")); });

  function compressImageFile(file, cb, opts) {
    var q1 = (opts && opts.q) || 0.58;
    var lim = (opts && opts.limit) || 180000;
    if (!file) { cb(""); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 800;
        var w = img.width, h = img.height;
        if (w > max || h > max) {
          if (w >= h) { h = Math.round(h * max / w); w = max; }
          else { w = Math.round(w * max / h); h = max; }
        }
        var c = document.createElement("canvas");
        c.width = Math.max(1, w);
        c.height = Math.max(1, h);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        var url = c.toDataURL("image/jpeg", q1);
        if (url.length > lim * 0.78) url = c.toDataURL("image/jpeg", Math.min(q1, 0.42));
        cb(url.length > lim ? "" : url);
      };
      img.onerror = function () { cb(""); };
      img.src = reader.result;
    };
    reader.onerror = function () { cb(""); };
    reader.readAsDataURL(file);
  }

  /* 1.99.29 : relevés de constantes (tension, pouls, glycémie, poids, fréquence respiratoire, saturation).
     Saisie depuis la transmission rapide, sur le patient. Chaque relevé est un élément de transmission (kind "releve"),
     donc chiffré et synchronisé avec le cabinet comme les autres. Ni courbe, ni PDF, ni notification (données de santé). */
  var RELEVE_TYPES = {
    tension:  { label: "Tension", unit: "mmHg", two: true, min: [50, 20], max: [300, 200] },
    pouls:    { label: "Pouls", unit: "/min", min: [20], max: [250] },
    glycemie: { label: "Glycémie", unit: "g/L", dec: 2, min: [0.1], max: [9.99] },
    poids:    { label: "Poids", unit: "kg", dec: 1, min: [1], max: [400] },
    freq:     { label: "Fréquence respiratoire", unit: "/min", min: [3], max: [90] },
    sat:      { label: "Saturation", unit: "%", min: [30], max: [100] }
  };
  var RELEVE_ORDER = ["tension", "pouls", "glycemie", "poids", "freq", "sat"];
  var RELEVE_MAX_DAY = 30;
  var relevePid = "";

  function releveNum(raw, def, idx) {
    var s = String(raw == null ? "" : raw).trim().replace(",", ".");
    if (!s || !/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
    var n = Number(s);
    if (!isFinite(n)) return null;
    if (!def.dec && s.indexOf(".") >= 0) return null;
    if (n < def.min[idx] || n > def.max[idx]) return null;
    return def.dec ? String(Number(n.toFixed(def.dec))) : String(Math.round(n));
  }
  function releveParse(type, v1, v2) {
    var def = RELEVE_TYPES[type];
    if (!def) return { err: "Choisis une constante." };
    var a = releveNum(v1, def, 0);
    if (a === null) return { err: def.two ? "Systolique : valeur impossible." : (def.label + " : valeur impossible.") };
    if (def.two) {
      var b = releveNum(v2, def, 1);
      if (b === null) return { err: "Diastolique : valeur impossible." };
      if (Number(b) >= Number(a)) return { err: "La diastolique doit être plus basse que la systolique." };
      return { val: a + "/" + b };
    }
    return { val: a };
  }
  function releveShort(it) {
    var def = RELEVE_TYPES[it && it.releveType];
    if (!def || !it.releveVal) return String((it && it.text) || "");
    return def.label + " " + it.releveVal + " " + def.unit;
  }
  function releveValText(it) {
    var def = RELEVE_TYPES[it && it.releveType];
    return def ? (it.releveVal + " " + def.unit) : String((it && it.text) || "");
  }
  function releveCountDay(rec) {
    var n = 0;
    liveTxItems(rec).forEach(function (it) { if (it.kind === "releve") n++; });
    return n;
  }
  function releveHistoryOf(pid, max) {
    var out = [];
    var tx = (state && state.transmissions) || {};
    Object.keys(tx).sort().reverse().forEach(function (day) {
      liveTxItems(tx[day]).forEach(function (it) {
        if (it.kind === "releve" && String(it.patientId || "") === String(pid)) out.push({ day: day, it: it });
      });
    });
    out.sort(function (a, b) { return (b.it.t || 0) - (a.it.t || 0); });
    return out.slice(0, max || 8);
  }
  function releveDayShort(day) {
    var m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(day || ""));
    return m ? (m[2] + "/" + m[1]) : String(day || "");
  }
  function releveFillTypes() {
    var sel = $("releve-type");
    if (!sel || sel.options.length) return;
    RELEVE_ORDER.forEach(function (k) {
      var o = document.createElement("option");
      o.value = k;
      o.textContent = RELEVE_TYPES[k].label;
      sel.appendChild(o);
    });
  }
  function releveSyncForm() {
    var def = RELEVE_TYPES[($("releve-type") || {}).value];
    if (!def) return;
    if ($("releve-unit")) $("releve-unit").textContent = def.unit;
    if ($("releve-v1-label")) $("releve-v1-label").textContent = def.two ? "Systolique / diastolique" : "Valeur";
    if ($("releve-sep")) $("releve-sep").hidden = !def.two;
    if ($("releve-v2")) $("releve-v2").hidden = !def.two;
    if ($("releve-v1")) $("releve-v1").setAttribute("inputmode", def.dec ? "decimal" : "numeric");
    if ($("releve-v2")) $("releve-v2").setAttribute("inputmode", "numeric");
  }
  function releveRenderLast() {
    var ul = $("releve-last");
    var title = $("releve-last-title");
    if (!ul) return;
    ul.innerHTML = "";
    var hist = releveHistoryOf(relevePid, 6);
    if (title) title.hidden = !hist.length;
    hist.forEach(function (h) {
      var li = document.createElement("li");
      li.textContent = releveDayShort(h.day) + " " + formatTimeHm(h.it.t) + " · " + releveShort(h.it) + (h.it.from ? " · " + h.it.from : "");
      ul.appendChild(li);
    });
  }
  function openReleve(pid) {
    if (!unlocked) return;
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    var p = patientById(pid);
    if (!p || !$("modal-releve")) return;
    releveFillTypes();
    relevePid = pid;
    if ($("releve-patient")) $("releve-patient").textContent = displayName(p);
    if ($("releve-type")) $("releve-type").value = "tension";
    if ($("releve-v1")) $("releve-v1").value = "";
    if ($("releve-v2")) $("releve-v2").value = "";
    if ($("releve-err")) { $("releve-err").hidden = true; $("releve-err").textContent = ""; }
    releveSyncForm();
    releveRenderLast();
    $("modal-releve").hidden = false;
    setTimeout(function () { if ($("releve-v1")) $("releve-v1").focus(); }, 80);
  }
  function closeReleve() {
    relevePid = "";
    if ($("modal-releve")) $("modal-releve").hidden = true;
  }
  function releveError(msg) {
    var e = $("releve-err");
    if (e) { e.textContent = msg; e.hidden = false; }
    else toast(msg);
  }
  function saveReleve() {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    if (!unlocked || !relevePid) return;
    var p = patientById(relevePid);
    if (!p) { closeReleve(); return; }
    var type = $("releve-type") ? $("releve-type").value : "";
    var r = releveParse(type, $("releve-v1") ? $("releve-v1").value : "", $("releve-v2") ? $("releve-v2").value : "");
    if (r.err) { releveError(r.err); return; }
    var day = todayISO();
    var rec = ensureDayTx(day);
    if (releveCountDay(rec) >= RELEVE_MAX_DAY) {
      releveError("Limite de " + RELEVE_MAX_DAY + " relevés par jour atteinte.");
      return;
    }
    var now = Date.now();
    var item = {
      id: uid(),
      from: name.slice(0, 24),
      text: "",
      t: now,
      updatedAt: now,
      kind: "releve",
      patientId: String(p.id),
      patientName: displayName(p).slice(0, 80),
      releveType: type,
      releveVal: r.val
    };
    item.text = releveShort(item);
    rec.items.push(item);
    if (rec.items.length > 80) rec.items = rec.items.slice(rec.items.length - 80);
    bumpDayTx(day);
    persist(true);
    syncWatchToIdb();
    renderTransmissions();
    if (currentTab !== "transmissions") updateTxBadge();
    closeReleve();
    /* la transmission rapide reste ouverte seulement si un mémo y est en cours de rédaction */
    if ($("modal-tx-rapide") && !$("modal-tx-rapide").hidden && !String(($("tx-rapide-text") || {}).value || "").trim() && !txPhotoPending) closeTxRapide();
    toast(navigator.onLine === false
      ? "Relevé enregistré hors ligne. Il partira au retour du réseau."
      : "Relevé enregistré.");
  }
  function renderReleves(box, day, posts) {
    if (!posts || !posts.length) return;
    var me = localDisplayName();
    var byPat = {};
    var order = [];
    posts.forEach(function (it) {
      var key = String(it.patientId || "") || ("n:" + String(it.patientName || "").toLowerCase());
      if (!byPat[key]) { byPat[key] = { name: String(it.patientName || "Patient").trim() || "Patient", items: [] }; order.push(key); }
      byPat[key].items.push(it);
    });
    order.sort(function (a, b) { return String(byPat[a].name).localeCompare(String(byPat[b].name), "fr", { sensitivity: "base" }); });
    var card = document.createElement("article");
    card.className = "msg-row other tx-post tx-releves";
    card.setAttribute("data-releves", day);
    var wrap = document.createElement("div");
    wrap.className = "msg-bubble-wrap";
    var bubble = document.createElement("div");
    bubble.className = "msg-bubble tx-releves-box";
    var title = document.createElement("strong");
    title.className = "tx-releves-title";
    title.textContent = "Relevés";
    bubble.appendChild(title);
    order.forEach(function (key) {
      var g = byPat[key];
      var pat = document.createElement("strong");
      pat.className = "tx-patient-name";
      pat.textContent = "Patient · " + g.name;
      bubble.appendChild(pat);
      var ul = document.createElement("ul");
      ul.className = "tx-releves-list";
      g.items.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
      g.items.forEach(function (it) {
        var li = document.createElement("li");
        li.className = "tx-releve";
        li.setAttribute("data-releve-id", it.id);
        var def = RELEVE_TYPES[it.releveType];
        var ty = document.createElement("span");
        ty.className = "tx-rel-type";
        ty.textContent = def ? def.label : "Relevé";
        var va = document.createElement("span");
        va.className = "tx-rel-val";
        va.textContent = releveValText(it);
        var me2 = document.createElement("span");
        me2.className = "tx-rel-meta";
        me2.textContent = (it.t ? formatTimeHm(it.t) : "") + (it.from ? " · " + it.from : "");
        li.appendChild(ty);
        li.appendChild(va);
        li.appendChild(me2);
        if (me && it.from && samePerson(it.from, me)) {
          var del = document.createElement("button");
          del.type = "button";
          del.className = "tx-rel-del";
          del.setAttribute("aria-label", "Supprimer ce relevé");
          del.textContent = "×";
          del.addEventListener("click", function () {
            if (!confirm("Supprimer ce relevé ?")) return;
            if (deleteTxItem(day, it.id)) {
              renderTransmissions();
              if (typeof updateTxBadge === "function") updateTxBadge();
              toast("Relevé supprimé.");
            }
          });
          li.appendChild(del);
        }
        ul.appendChild(li);
      });
      bubble.appendChild(ul);
    });
    wrap.appendChild(bubble);
    card.appendChild(wrap);
    box.appendChild(card);
  }

  /* 1.99.33 : photo jointe à une transmission rapide (elle peut montrer le patient). Même tuyau que les photos de la fiche :
     compressée, chiffrée avec la clé du cabinet, envoyée aux téléphones, copie chiffrée en ligne, effacée au bout de 90 jours. */
  var txPhotoPending = "";
  var txPhotoId = "";
  var txPhotoUrls = [];
  var txPhotoTimer = null;
  function txPhotoReset() {
    txPhotoPending = "";
    txPhotoId = "";
    if ($("tx-rapide-photo-prev")) $("tx-rapide-photo-prev").hidden = true;
    if ($("tx-rapide-photo-img")) $("tx-rapide-photo-img").removeAttribute("src");
  }
  function txPhotoFree() {
    txPhotoUrls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} });
    txPhotoUrls = [];
  }
  function txPhotoRefreshSoon() {
    clearTimeout(txPhotoTimer);
    txPhotoTimer = setTimeout(function () { if (currentTab === "transmissions") renderTransmissions(); }, 200);
  }
  function txPhotoDrop(id, pid) {
    var m = state && state.phMeta && state.phMeta[id];
    pid = (m && m.pid) || pid || "";
    if (phSyncOn() && m && !m.del) phTombstone(id, pid, m.exp);
    idbList("ph:" + pid + ":" + id).then(function (l) {
      return Promise.all(l.map(function (x) { return idbDel(x.k); }));
    }).then(function () {
      if (phSyncOn()) { persist(true); phCloudDelGone().catch(function () {}); }
    }).catch(function () {});
  }
  function renderItemPhoto(box, post) {
    var fig = document.createElement("figure");
    fig.className = "tx-photo";
    fig.setAttribute("data-photo-id", post.photoId);
    var ph = document.createElement("div");
    ph.className = "tx-photo-wait";
    ph.textContent = "Photo…";
    fig.appendChild(ph);
    box.appendChild(fig);
    var m = state && state.phMeta && state.phMeta[post.photoId];
    var pid = (m && m.pid) || post.patientId || "";
    idbList("ph:" + pid + ":" + post.photoId).then(function (l) {
      var x = l[0];
      if (!x || !x.v || (m && m.del)) {
        ph.textContent = !phSyncOn() ? "Photo gardée sur le téléphone qui l’a prise"
          : (m && phAlive(m)) ? "⬇️ Photo en cours de téléchargement…" : "Photo effacée";
        return null;
      }
      if (Date.now() > phEffExp(x.v, patientById(pid), m)) { ph.textContent = "Photo effacée"; return null; }
      return phOpen(x.v);
    }).then(function (url) {
      if (!url) return;
      txPhotoUrls.push(url);
      var im = document.createElement("img");
      im.src = url;
      im.alt = "Photo jointe à la transmission";
      im.addEventListener("click", function () { phView(url); });
      fig.replaceChild(im, ph);
    }).catch(function () { ph.textContent = "Photo illisible"; });
  }

  function openTxRapide(pid) {
    if (!unlocked) return;
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    var p = patientById(pid);
    if (!p) return;
    txRapidePid = pid;
    if ($("tx-rapide-patient")) $("tx-rapide-patient").textContent = displayName(p);
    if ($("tx-rapide-text")) $("tx-rapide-text").value = "";
    if ($("modal-tx-rapide")) $("modal-tx-rapide").hidden = false;
    setTimeout(function () {
      if ($("tx-rapide-text")) $("tx-rapide-text").focus();
    }, 80);
  }

  function closeTxRapide() {
    if (isVoixRecording() && recDest === "rapide") { stopVoixRec(true); finishVoiceReady(null); }
    if (voiceReadyDest === "rapide") finishVoiceReady(null);
    txRapidePid = "";
    pendingTxVoice = null;
    txPhotoReset();
    if ($("modal-tx-rapide")) $("modal-tx-rapide").hidden = true;
    if ($("tx-rapide-text")) $("tx-rapide-text").value = "";
    if ($("tx-rapide-voix-status")) $("tx-rapide-voix-status").hidden = true;
  }

  function sendTxRapide() {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    if (!unlocked || !txRapidePid) return;
    if (txSending) return;
    var p = patientById(txRapidePid);
    if (!p) {
      closeTxRapide();
      return;
    }
    var el = $("tx-rapide-text");
    var text = el ? String(el.value || "").trim() : "";
    if (!text && !txPhotoPending) {
      toast("Écris un mémo avant d’envoyer.");
      if (el) el.focus();
      return;
    }
    if (text.length > 800) text = text.slice(0, 800);
    if (txPhotoPending && !txPhotoId) {
      var phUrl = txPhotoPending;
      txSending = true;
      phSave(phUrl, "tx", p.id).then(function (id) {
        txSending = false;
        if (!id) { if (!$("toast") || $("toast").hidden) toast("Photo non enregistrée."); return; } /* plafond : phSave a déjà prévenu */
        txPhotoId = id;
        sendTxRapide();
      }).catch(function () { txSending = false; toast("Photo non enregistrée."); });
      return;
    }
    if (!text && txPhotoId) text = "Photo";
    txSending = true;
    pendingTxVoice = null;
    var day = todayISO();
    var rec = ensureDayTx(day);
    var itemId = uid();
    rec.items.push({
      id: itemId,
      from: name.slice(0, 24),
      text: text,
      t: Date.now(),
      updatedAt: Date.now(),
      kind: "rapide",
      patientId: String(p.id),
      patientName: displayName(p).slice(0, 80),
      voiceId: "",
      photoId: txPhotoId || ""
    });
    var nfPhoto = !!txPhotoId; /* 1.99.61 : transmission avec photo → notification « photo » (type seul) */
    if (!txPhotoId) delete rec.items[rec.items.length - 1].photoId;
    if (rec.items.length > 80) rec.items = rec.items.slice(rec.items.length - 80);
    bumpDayTx(day);
    closeTxRapide();
    persist(true);
    pushPing(nfPhoto ? "txphoto" : "tx");
    syncWatchToIdb();
    renderTransmissions();
    if (currentTab !== "transmissions") updateTxBadge();
    txSending = false;
    toast(navigator.onLine === false
      ? "Mémo enregistré hors ligne. Il partira au retour du réseau."
      : "Mémo envoyé.");
  }

  function healReplyKinds() {
    if (!state || !state.transmissions) return;
    Object.keys(state.transmissions).forEach(function (day) {
      var rec = state.transmissions[day];
      if (!rec || !rec.items) return;
      rec.items.forEach(function (it) {
        if (!it || !it.replyTo) return;
        it.kind = "reply";
      });
    });
  }

  function repliesOf(day, parentId) {
    var rec = ensureDayTx(day);
    return liveTxItems(rec).filter(function (it) {
      if (!it || it.replyTo !== parentId) return false;
      if (it.kind !== "reply") it.kind = "reply";
      return true;
    }).sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  }

  function voiceIdForItem(day, post) {
    if (!post) return "";
    if (post.voiceId) return post.voiceId;
    var rec = state.transmissions && state.transmissions[day];
    if (!rec || !post.id) return "";
    var found = "";
    liveVoices(rec.voices).forEach(function (v) {
      if (v && v.itemId && v.itemId === post.id) found = v.id;
    });
    if (found) post.voiceId = found;
    return found;
  }

  function renderItemVoice(box, voiceId, day, post) {
    if (!voiceId) return;
    var row = document.createElement("div");
    row.className = "voix-item";
    appendVoicePlay(row, voiceId);
    box.appendChild(row);
  }

  function renderReplies(box, day, parent) {
    var list = repliesOf(day, parent.id);
    var me = localDisplayName();
    list.forEach(function (rep) {
      var row = document.createElement("div");
      row.className = "tx-reply";
      var who = document.createElement("span");
      who.className = "tx-rapide-entry-meta";
      who.textContent = "↳ " + (rep.from || "Réponse") + (rep.t ? "  ·  " + formatTimeHm(rep.t) : "");
      row.appendChild(who);
      if (rep.text && String(rep.text).trim() !== "Vocal") {
        var body = document.createElement("span");
        body.className = "tx-rapide-entry-text";
        body.textContent = rep.text;
        row.appendChild(body);
      }
      if (voiceIdForItem(day, rep)) renderItemVoice(row, rep.voiceId, day, rep);
      if (me && samePerson(rep.from, me)) {
        var delR = document.createElement("button");
        delR.type = "button";
        delR.className = "btn btn-danger";
        delR.textContent = "Supprimer";
        delR.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          if (!confirm("Supprimer cette réponse ?")) return;
          if (deleteTxItem(day, rep.id)) {
            renderTransmissions();
            toast("Réponse supprimée.");
          }
        });
        row.appendChild(delR);
      }
      box.appendChild(row);
    });
    if (txReplyTo === parent.id) {
      var form = document.createElement("div");
      form.className = "tx-reply-box";
      var ta = document.createElement("textarea");
      ta.className = "tx-area";
      ta.rows = 2;
      ta.maxLength = 800;
      ta.placeholder = "Ta réponse — mémo écrit.";
      form.appendChild(ta);
      var bar = document.createElement("div");
      bar.className = "row-btns";
      var send = document.createElement("button");
      send.type = "button";
      send.className = "btn btn-primary";
      send.textContent = "Envoyer";
      send.addEventListener("click", function () {
        sendTxReply(day, parent, ta.value);
      });
      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-ghost";
      cancel.textContent = "Annuler";
      cancel.addEventListener("click", function () {
        txReplyTo = "";
        txReplyParent = null;
        pendingReplyVoice = null;
        renderTransmissions();
      });
      bar.appendChild(send);
      bar.appendChild(cancel);
      form.appendChild(bar);
      box.appendChild(form);
    }
  }

  function openTxReply(day, post) {
    if (!localDisplayName()) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    txReplyTo = post.id;
    txReplyDay = day;
    txReplyParent = post;
    pendingReplyVoice = null;
    renderTransmissions();
  }

  function sendTxReply(day, parent, raw) {
    var name = localDisplayName();
    if (!name) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return;
    }
    if (txSending) return;
    var text = String(raw || "").trim();
    if (!text) {
      toast("Écris une réponse avant d’envoyer.");
      return;
    }
    if (text.length > 800) text = text.slice(0, 800);
    txSending = true;
    pendingReplyVoice = null;
    var rec = ensureDayTx(day);
    var itemId = uid();
    rec.items.push({
      id: itemId,
      from: name.slice(0, 24),
      text: text,
      t: Date.now(),
      updatedAt: Date.now(),
      kind: "reply",
      replyTo: parent.id,
      patientId: parent.patientId || "",
      patientName: parent.patientName || "",
      voiceId: ""
    });
    txReplyTo = "";
    txReplyParent = null;
    txReplyDay = "";
    bumpDayTx(day);
    persist(true);
    pushPing("tx");
    syncWatchToIdb();
    renderTransmissions();
    txSending = false;
    toast("Réponse envoyée.");
  }

  function samePerson(a, b) {
    return !!a && !!b && foldName(a) === foldName(b);
  }

  function saveTxItem(day, id, text) {
    if (!unlocked || !day || !id) return false;
    var me = localDisplayName();
    if (!me) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return false;
    }
    var rec = ensureDayTx(day);
    text = String(text || "").slice(0, 800);
    var i;
    for (i = 0; i < rec.items.length; i++) {
      var it = rec.items[i];
      if (!it || it.id !== id) continue;
      if (!samePerson(it.from, me)) {
        toast("Tu ne peux modifier que tes transmissions.");
        return false;
      }
      rec.items[i] = {
        id: it.id,
        from: it.from,
        text: text,
        t: it.t || Date.now(),
        updatedAt: Date.now()
      };
      if (it.kind) rec.items[i].kind = it.kind;
      if (it.patientId) rec.items[i].patientId = it.patientId;
      if (it.patientName) rec.items[i].patientName = it.patientName;
      if (it.voiceId) rec.items[i].voiceId = it.voiceId;
      if (it.photoId) rec.items[i].photoId = it.photoId;
      if (it.replyTo) rec.items[i].replyTo = it.replyTo;
      bumpDayTx(day);
      persist(true);
      /* 1.99.61 : transmission modifiée → prévenir les autres téléphones (type seul, aucun nom ni texte) */
      if (String(it.text || "") !== text) pushPing("txmod");
      syncWatchToIdb();
      return true;
    }
    return false;
  }

  function deleteLinkedVoiceOnly(rec, it) {
    if (!rec || !it) return;
    var vid = String(it.voiceId || "");
    var iid = String(it.id || "");
    (rec.voices || []).forEach(function (v) {
      if (!v || v.deletedAt) return;
      var hit = false;
      if (vid && v.id === vid) hit = true;
      else if (iid && v.itemId && String(v.itemId) === iid) hit = true;
      if (!hit) return;
      v.deletedAt = Date.now();
      delete voiceBlobs[v.id];
      if (mqttHandle && mqttHandle.publishTo) mqttHandle.publishTo("voix/" + v.id, "{}", true);
    });
  }

  function deleteTxItem(day, id) {
    if (!unlocked || !day || !id) return false;
    var me = localDisplayName();
    if (!me) {
      openPrenomModal(false);
      toast("Indiquez un prénom.");
      return false;
    }
    var rec = ensureDayTx(day);
    var i;
    var target = null;
    for (i = 0; i < rec.items.length; i++) {
      var it = rec.items[i];
      if (!it || it.id !== id || it.deletedAt) continue;
      if (!samePerson(it.from, me)) {
        toast("Tu ne peux supprimer que tes transmissions.");
        return false;
      }
      target = it;
      break;
    }
    if (!target) return false;
    var now = Date.now();
    target.deletedAt = now;
    target.updatedAt = now;
    target.text = "";
    delete target.patientName;
    delete target.releveVal;
    deleteLinkedVoiceOnly(rec, target);
    if (target.photoId) txPhotoDrop(target.photoId, target.patientId);
    // Si on retire le message parent, on retire aussi SES réponses (pas les autres vocaux).
    if (target.kind !== "reply" && !target.replyTo) {
      rec.items.forEach(function (rep) {
        if (!rep || rep.deletedAt) return;
        if (rep.replyTo !== target.id) return;
        rep.deletedAt = now;
        rep.updatedAt = now;
        rep.text = "";
        delete rep.patientName;
        deleteLinkedVoiceOnly(rec, rep);
      });
    }
    bumpDayTx(day);
    persist(true);
    syncWatchToIdb();
    return true;
  }

  var txEdit = { day: "", id: "" };

  function adoptUnsignedTx(rec, day) {
    if (!rec) return false;
    var txt = String(rec.text || "").trim();
    if (!txt) return false;
    rec.items = rec.items || [];
    var id = "legacy:" + day;
    var i, found = -1;
    for (i = 0; i < rec.items.length; i++) {
      if (rec.items[i] && rec.items[i].id === id) { found = i; break; }
    }
    if (found < 0) {
      rec.items.push({
        id: id,
        from: "Cabinet",
        text: txt.slice(0, 800),
        t: rec.updatedAt || Date.now(),
        updatedAt: rec.updatedAt || Date.now()
      });
    } else if (!String(rec.items[found].from || "").trim()) {
      rec.items[found].from = "Cabinet";
    }
    rec.text = "";
    rec.updatedAt = Date.now();
    return true;
  }

  function txPostsOf(rec, day) {
    var posts = [];
    if (rec && String(rec.text || "").trim()) {
      posts.push({ id: "legacy:" + day, from: "Cabinet", text: String(rec.text), t: rec.updatedAt || 0, legacy: true });
    }
    liveTxItems(rec).forEach(function (it) {
      if (it && (it.kind === "reply" || it.replyTo)) return;
      posts.push(it);
    });
    posts.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
    return posts;
  }

  function isTxRapide(post) {
    if (!post || post.kind === "reply" || post.replyTo || post.kind === "alerte" || post.kind === "releve") return false;
    return !!(post.kind === "rapide" || post.patientId || post.patientName);
  }

  function renderTxRapideRecap(box, day, posts) {
    if (!posts || !posts.length) return;
    var me = localDisplayName();
    var byPat = {};
    var order = [];
    posts.forEach(function (post) {
      var key = String(post.patientId || "") || ("n:" + String(post.patientName || "").toLowerCase()) || ("id:" + post.id);
      if (!byPat[key]) {
        byPat[key] = {
          name: String(post.patientName || "Patient").trim() || "Patient",
          items: []
        };
        order.push(key);
      }
      byPat[key].items.push(post);
    });
    order.sort(function (a, b) {
      return String(byPat[a].name).localeCompare(String(byPat[b].name), "fr", { sensitivity: "base" });
    });

    var card = document.createElement("article");
    card.className = "msg-row other tx-post tx-rapide-recap";
    var wrap = document.createElement("div");
    wrap.className = "msg-bubble-wrap";
    var bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    order.forEach(function (key) {
      var group = byPat[key];
      var block = document.createElement("div");
      block.className = "tx-rapide-block";
      var pat = document.createElement("strong");
      pat.className = "tx-patient-name";
      pat.textContent = group.name;
      block.appendChild(pat);

      group.items.sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
      group.items.forEach(function (post) {
        var mine = !!(me && post.from && samePerson(post.from, me) && !post.legacy);
        var editing = !!(mine && txEdit.day === day && txEdit.id === post.id);
        var entry = document.createElement("div");
        entry.className = "tx-rapide-entry";

        if (editing) {
          var ta = document.createElement("textarea");
          ta.className = "tx-area";
          ta.rows = 3;
          ta.value = post.text || "";
          entry.appendChild(ta);
          var actions = document.createElement("div");
          actions.className = "tx-post-actions";
          var save = document.createElement("button");
          save.type = "button";
          save.className = "btn btn-primary";
          save.textContent = "Enregistrer";
          save.addEventListener("click", function () {
            if (saveTxItem(day, post.id, ta.value)) {
              txEdit = { day: "", id: "" };
              renderTransmissions();
              toast("Transmission modifiée.");
            }
          });
          var cancel = document.createElement("button");
          cancel.type = "button";
          cancel.className = "btn btn-ghost";
          cancel.textContent = "Annuler";
          cancel.addEventListener("click", function () {
            txEdit = { day: "", id: "" };
            renderTransmissions();
          });
          actions.appendChild(save);
          actions.appendChild(cancel);
          entry.appendChild(actions);
        } else {
          var em = document.createElement("span");
          em.className = "tx-rapide-entry-meta";
          var who = String(post.from || "").trim();
          em.textContent = who
            ? (who + (post.t ? "  ·  " + formatTimeHm(post.t) : ""))
            : (post.t ? formatTimeHm(post.t) : "");
          entry.appendChild(em);
          var hasVoice = !!voiceIdForItem(day, post);
          var txt = String(post.text || "").trim();
          if (txt && !(hasVoice && txt === "Vocal") && !(post.photoId && txt === "Photo")) {
            var body = document.createElement("span");
            body.className = "tx-rapide-entry-text";
            body.textContent = txt;
            entry.appendChild(body);
          }
          if (hasVoice) renderItemVoice(entry, post.voiceId, day, post);
          if (post.photoId) renderItemPhoto(entry, post);
          renderTxLu(entry, day, post);
          renderReplies(entry, day, post);
          /* simplification : Répondre · Modifier · Supprimer sur une seule ligne */
          var txRow = document.createElement("div");
          txRow.className = "tx-post-actions tx-actions-line";
          if (txReplyTo !== post.id) {
            var replyBtn = document.createElement("button");
            replyBtn.type = "button";
            replyBtn.className = "btn btn-ghost";
            replyBtn.textContent = "Répondre";
            replyBtn.addEventListener("click", function () { openTxReply(day, post); });
            txRow.appendChild(replyBtn);
          }
          if (mine) {
            var actions2 = txRow;
            var isVoiceOnly = !!(post.voiceId && (!String(post.text || "").trim() || String(post.text || "").trim() === "Vocal"));
            if (!isVoiceOnly) {
              var mod = document.createElement("button");
              mod.type = "button";
              mod.className = "btn btn-ghost";
              mod.textContent = "Modifier";
              mod.addEventListener("click", function () {
                if (!localDisplayName()) {
                  openPrenomModal(false);
                  toast("Indiquez un prénom.");
                  return;
                }
                txEdit = { day: day, id: post.id };
                renderTransmissions();
              });
              actions2.appendChild(mod);
            }
            var del = document.createElement("button");
            del.type = "button";
            del.className = "btn btn-danger";
            del.textContent = "Supprimer";
            del.addEventListener("click", function () {
              if (!localDisplayName()) {
                openPrenomModal(false);
                toast("Indiquez un prénom.");
                return;
              }
              if (!confirm("Supprimer cette transmission rapide ?")) return;
              if (deleteTxItem(day, post.id)) {
                txEdit = { day: "", id: "" };
                renderTransmissions();
                if (typeof updateTxBadge === "function") updateTxBadge();
                toast("Transmission supprimée.");
              }
            });
            actions2.appendChild(del);
          }
          if (txRow.childNodes.length) entry.appendChild(txRow);
        }
        block.appendChild(entry);
      });
      bubble.appendChild(block);
    });

    wrap.appendChild(bubble);
    card.appendChild(wrap);
    box.appendChild(card);
  }

  function renderTxPosts(box, day, posts) {
    var rapides = [];
    var autres = [];
    var releves = [];
    (posts || []).forEach(function (post) {
      if (post && post.kind === "releve") releves.push(post);
      else if (isTxRapide(post)) rapides.push(post);
      else autres.push(post);
    });
    renderTxRapideRecap(box, day, rapides);
    renderReleves(box, day, releves);
    autres.forEach(function (post) { renderTxPost(box, day, post); });
  }

  function renderTxPost(box, day, post) {
    var me = localDisplayName();
    var mine = !!(me && post.from && samePerson(post.from, me) && !post.legacy);
    var canEdit = mine;
    var editing = !!(mine && txEdit.day === day && txEdit.id === post.id);
    var card = document.createElement("article");
    card.className = "msg-row " + (mine ? "own" : "other") + " tx-post" + (post.kind === "alerte" ? " tx-post-alerte" : "");
    var meta = document.createElement("div");
    meta.className = "msg-meta";
    var whoName = String(post.from || "").trim();
    meta.textContent = whoName
      ? (whoName + (post.t ? "  ·  " + formatTimeHm(post.t) : ""))
      : (post.t ? formatTimeHm(post.t) : "");
    card.appendChild(meta);
    if (editing) {
      var ta = document.createElement("textarea");
      ta.className = "tx-area";
      ta.rows = 4;
      ta.value = post.text || "";
      card.appendChild(ta);
      var actions = document.createElement("div");
      actions.className = "tx-post-actions";
      var save = document.createElement("button");
      save.type = "button";
      save.className = "btn btn-primary";
      save.textContent = "Enregistrer";
      save.addEventListener("click", function () {
        if (saveTxItem(day, post.id, ta.value)) {
          txEdit = { day: "", id: "" };
          renderTransmissions();
          toast("Transmission modifiée.");
        }
      });
      var cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "btn btn-ghost";
      cancel.textContent = "Annuler";
      cancel.addEventListener("click", function () {
        txEdit = { day: "", id: "" };
        renderTransmissions();
      });
      actions.appendChild(save);
      actions.appendChild(cancel);
      card.appendChild(actions);
    } else {
      var wrap = document.createElement("div");
      wrap.className = "msg-bubble-wrap";
      var tx = document.createElement("div");
      tx.className = "msg-bubble";
      if (post.kind === "alerte") {
        var lab = document.createElement("strong");
        lab.className = "tx-alerte-label";
        lab.textContent = "Alerte";
        tx.appendChild(lab);
      }
      if (whoName) {
        var who = document.createElement("strong");
        who.className = "tx-from-name";
        who.textContent = whoName;
        tx.appendChild(who);
      }
      if (post.patientName) {
        var pat = document.createElement("strong");
        pat.className = "tx-patient-name";
        pat.textContent = "Patient · " + post.patientName;
        tx.appendChild(pat);
      }
      var hasVoice2 = !!voiceIdForItem(day, post);
      var txt2 = String(post.text || "").trim();
      if (txt2 && !(hasVoice2 && txt2 === "Vocal")) {
        var body = document.createElement("span");
        body.textContent = txt2;
        tx.appendChild(body);
      }
      if (hasVoice2) renderItemVoice(tx, post.voiceId, day, post);
      wrap.appendChild(tx);
      card.appendChild(wrap);
      renderTxLu(card, day, post);
      renderReplies(card, day, post);
      /* simplification : Répondre · Modifier · Supprimer sur une seule ligne */
      var txRow2 = document.createElement("div");
      txRow2.className = "tx-post-actions tx-actions-line";
      if (txReplyTo !== post.id) {
        var replyBtn2 = document.createElement("button");
        replyBtn2.type = "button";
        replyBtn2.className = "btn btn-ghost";
        replyBtn2.textContent = "Répondre";
        replyBtn2.addEventListener("click", function () { openTxReply(day, post); });
        txRow2.appendChild(replyBtn2);
      }
      if (canEdit) {
        var actions2 = txRow2;
        var isVoiceOnly2 = !!(post.voiceId && (!String(post.text || "").trim() || String(post.text || "").trim() === "Vocal"));
        if (!isVoiceOnly2) {
          var mod = document.createElement("button");
          mod.type = "button";
          mod.className = "btn btn-ghost";
          mod.textContent = "Modifier";
          mod.addEventListener("click", function () {
            if (!localDisplayName()) {
              openPrenomModal(false);
              toast("Indiquez un prénom.");
              return;
            }
            txEdit = { day: day, id: post.id };
            renderTransmissions();
          });
          actions2.appendChild(mod);
        }
        var del2 = document.createElement("button");
        del2.type = "button";
        del2.className = "btn btn-danger";
        del2.textContent = "Supprimer";
        del2.addEventListener("click", function () {
          if (!localDisplayName()) {
            openPrenomModal(false);
            toast("Indiquez un prénom.");
            return;
          }
          if (!confirm("Supprimer cette transmission ?")) return;
          if (deleteTxItem(day, post.id)) {
            txEdit = { day: "", id: "" };
            renderTransmissions();
            if (typeof updateTxBadge === "function") updateTxBadge();
            toast("Transmission supprimée.");
          }
        });
        actions2.appendChild(del2);
      }
      if (txRow2.childNodes.length) card.appendChild(txRow2);
    }
    box.appendChild(card);
  }

  function renderTransmissions() {
    if (!$("tx-today-list")) return;
    txPhotoFree();
    ensureTx();
    if (adoptFicheTx()) persist(false);
    if (currentTab === "transmissions") markTxLu(); /* avant le dessin : la coche apparaît tout de suite sur ce téléphone aussi */
    var today = todayISO();
    $("tx-today-label").textContent = formatDateFr(today);
    var rec = ensureDayTx(today);
    if (adoptUnsignedTx(rec, today)) persist(true);
    var list = $("tx-today-list");
    if (list) {
      list.innerHTML = "";
      var posts = txPostsOf(rec, today);
      if (!posts.length && !liveVoices(rec.voices).length) {
        list.appendChild(emptyCheck("Rien en attente", "Aucune transmission aujourd’hui."));
      } else {
        renderTxPosts(list, today, posts);
      }
    }

    var hist = $("tx-history");
    hist.innerHTML = "";
    renderVoixInto($("voix-list"), today);

    var days = Object.keys(state.transmissions).filter(function (d) {
      if (d === today) return false;
      return txRecHasContent(state.transmissions[d]);
    }).sort(function (a, b) {
      if (a < b) return 1;
      if (a > b) return -1;
      return 0;
    });

    if (days.length) {
      var h = document.createElement("p");
      h.className = "tx-hist-title";
      h.textContent = "Historique";
      hist.appendChild(h);
    }

    days.forEach(function (d) {
      var r = state.transmissions[d];
      if (adoptUnsignedTx(r, d)) persist(false);
      var card = document.createElement("article");
      var open = !!txOpen[d];
      card.className = "tx-card" + (open ? " open" : "");
      card.setAttribute("data-day", d);

      var head = document.createElement("button");
      head.type = "button";
      head.className = "tx-card-head";
      var title = document.createElement("h3");
      title.textContent = formatDateFr(d);
      head.appendChild(title);
      var preview = document.createElement("p");
      preview.className = "tx-preview";
      var nVoix = liveVoices(r.voices).length;
      preview.textContent = snippet(txDayText(r), 90) || (nVoix ? (nVoix + " vocal" + (nVoix > 1 ? "x" : "")) : "");
      head.appendChild(preview);
      head.addEventListener("click", function () {
        txOpen[d] = !txOpen[d];
        renderTransmissions();
      });
      card.appendChild(head);

      var body = document.createElement("div");
      body.className = "tx-card-body";
      if (!open) body.hidden = true;
      var postsBox = document.createElement("div");
      postsBox.className = "tx-post-list msg-list";
      renderTxPosts(postsBox, d, txPostsOf(r, d));
      body.appendChild(postsBox);
      var vbox = document.createElement("div");
      vbox.className = "voix-list";
      vbox.setAttribute("data-voix-day", d);
      body.appendChild(vbox);
      renderVoixInto(vbox, d);
      card.appendChild(body);
      hist.appendChild(card);
    });
  }

  // Vocaux transmissions désactivés
  if ($("btn-msg-voix")) $("btn-msg-voix").addEventListener("click", function () { toggleVoixRec("msg"); });
  if ($("btn-tx-rapide-send")) $("btn-tx-rapide-send").addEventListener("click", sendTxRapide);
  if ($("btn-tx-rapide-photo")) $("btn-tx-rapide-photo").addEventListener("click", function () {
    if (!key) return;
    var inp = $("tx-rapide-photo-input");
    if (!inp) return;
    inp.value = "";
    inp.click();
  });
  /* 1.99.36 : « Photo » ouvre directement l’appareil photo (capture), « Galerie » la pellicule ; même compression et mêmes limites. */
  if ($("btn-tx-rapide-camera")) $("btn-tx-rapide-camera").addEventListener("click", function () {
    if (!key) return;
    var inp = $("tx-rapide-camera-input");
    if (!inp) return;
    inp.value = "";
    inp.click();
  });
  ["tx-rapide-photo-input", "tx-rapide-camera-input"].forEach(function (iid) { if ($(iid)) $(iid).addEventListener("change", function () {
    var inp = $(iid);
    var f = inp && inp.files && inp.files[0];
    if (inp) inp.value = "";
    if (!f) return;
    compressImageFile(f, function (url) {
      if (!url) { toast("Photo illisible ou trop lourde."); return; }
      if ($("modal-tx-rapide") && $("modal-tx-rapide").hidden) return;
      txPhotoPending = url;
      txPhotoId = "";
      if ($("tx-rapide-photo-img")) $("tx-rapide-photo-img").src = url;
      if ($("tx-rapide-photo-prev")) $("tx-rapide-photo-prev").hidden = false;
    }, { q: 0.75, limit: 600000 });
  }); });
  if ($("btn-tx-rapide-photo-del")) $("btn-tx-rapide-photo-del").addEventListener("click", txPhotoReset);
  if ($("btn-tx-rapide-releve")) $("btn-tx-rapide-releve").addEventListener("click", function () { if (txRapidePid) openReleve(txRapidePid); });
  if ($("btn-releve-save")) $("btn-releve-save").addEventListener("click", saveReleve);
  if ($("btn-releve-cancel")) $("btn-releve-cancel").addEventListener("click", closeReleve);
  if ($("releve-type")) $("releve-type").addEventListener("change", function () { releveSyncForm(); if ($("releve-err")) $("releve-err").hidden = true; });
  ["releve-v1", "releve-v2"].forEach(function (id) { if ($(id)) $(id).addEventListener("input", function () { if ($("releve-err")) $("releve-err").hidden = true; }); });
  if ($("modal-releve")) $("modal-releve").addEventListener("click", function (e) { if (e.target === $("modal-releve")) closeReleve(); });
  function setTourSlot(slot) {
    if (!splitToursOn()) return;
    tourSlot = slot === "pm" ? "pm" : "am";
    try { localStorage.setItem(cabLs("tournee.tourSlot"), tourSlot); } catch (eTs2) {}
    render();
  }
  if ($("btn-slot-am")) $("btn-slot-am").addEventListener("click", function () { setTourSlot("am"); });
  if ($("btn-slot-pm")) $("btn-slot-pm").addEventListener("click", function () { setTourSlot("pm"); });
  if ($("btn-tx-rapide-cancel")) $("btn-tx-rapide-cancel").addEventListener("click", closeTxRapide);
  if ($("modal-tx-rapide")) $("modal-tx-rapide").addEventListener("click", function (e) {
    if (e.target === $("modal-tx-rapide")) closeTxRapide();
  });


  if ($("btn-carte")) $("btn-carte").addEventListener("click", openTourneeMap);
  if ($("btn-close-map")) $("btn-close-map").addEventListener("click", closeTourneeMap);
  if ($("geo-optin")) $("geo-optin").addEventListener("change", function () {
    try { localStorage.setItem(LS_GEO_OPTIN, this.checked ? "1" : "0"); } catch (e) {}
    if (this.checked) { queueMissingGeocodes(); }
    setTimeout(drawTourneeMap, 80);
  });
  if ($("btn-map-itin")) $("btn-map-itin").addEventListener("click", function () {
    var ads = (state.patients || []).filter(function (p) {
      if (!p || !p.id) return false;
      if (isPatientGone(p)) return false;
      if (!isPatientActif(p)) return false;
      if (!visitsToday(p)) return false;
      return !!normAddr(p.adresse);
    }).map(function (p) { return normAddr(p.adresse); });
    var href = mapsDirHref(ads);
    if (!href) { toast("Ajoutez des adresses d’abord."); return; }
    window.location.href = href;
  });
  if ($("modal-map")) $("modal-map").addEventListener("click", function (e) {
    if (e.target === $("modal-map")) closeTourneeMap();
  });

  /* 1.99.43 : mise à jour AUTOMATIQUE — plus de fenêtre bloquante.
     Dès qu'une version plus récente est détectée (méta en ligne différente
     de APP_VER, nouveau service worker en attente, ou changement de
     contrôleur), l'appli se met à jour toute seule et recharge une fois,
     avec un simple message non bloquant. La fenêtre « Nouvelle version »
     ne sert plus que de repli : si le rechargement automatique a déjà été
     tenté pour cette version sans que la version change (téléphone resté
     sur l'ancienne version), on l'affiche pour proposer « Actualiser ».
     Garde-fous anti-boucle : un seul rechargement automatique par version
     détectée, puis nouvel essai toutes les 5 min si le téléphone est
     toujours sur l'ancienne version (1.99.44 : un essai raté ne doit plus
     condamner la version au seul repli « Actualiser ») ; on ne recharge
     que si la version distante diffère vraiment de APP_VER. Si une fiche
     patient est en cours de modification, on ne recharge pas tout de
     suite : on affiche la fenêtre et on laisse l'utilisateur finir. */
  var autoUpdDone = false;
  var autoUpdAt = 0;
  var autoUpdRemote = "";
  function autoUpdTried(remote) {
    /* 1.99.44 : l'essai automatique expire après 5 min (en mémoire comme
       dans localStorage) : si le téléphone est toujours sur l'ancienne
       version, on réessaie au lieu de ne plus proposer que la fenêtre. */
    if (autoUpdDone && autoUpdRemote === remote && Date.now() - autoUpdAt < 5 * 60 * 1000) return true;
    try {
      var t = Number(localStorage.getItem("vydel-autoupd-" + remote) || 0);
      if (t && Date.now() - t < 5 * 60 * 1000) return true;
    } catch (e) {}
    return false;
  }
  function autoUpdMark(remote) {
    autoUpdDone = true;
    autoUpdAt = Date.now();
    autoUpdRemote = remote;
    try { localStorage.setItem("vydel-autoupd-" + remote, String(Date.now())); } catch (e) {}
  }
  function updateBusy() {
    try {
      if (typeof patientFormOpen === "function" && patientFormOpen()) return true;
      var modals = document.querySelectorAll(".modal:not([hidden])");
      for (var i = 0; i < modals.length; i++) if (modals[i].id !== "modal-update") return true;
      var a = document.activeElement;
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || ""))) return true;
    } catch (e) {}
    return false;
  }
  /* Correctif 31/12/2026 : ne proposer une mise à jour que si la version
     distante est strictement plus récente que APP_VER. Si APP_VER a un
     numéro d'avance ou égal (désalignement meta/APP_VER), aucun rechargement
     ni fenêtre « Actualiser » en boucle. */
  function remoteIsNewer(remote) {
    function num(v) { var m = String(v || "").match(/(\d+)\.(\d+)\.(\d+)/); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; }
    var r = num(remote), c = num(APP_VER);
    if (!r || !c) return remote !== APP_VER;
    for (var i = 0; i < 3; i++) { if (r[i] !== c[i]) return r[i] > c[i]; }
    return false;
  }
  function autoApplyUpdate(remote) {
    if (!remote || !remoteIsNewer(remote) || updateApplying) return;
    if (updateBusy()) { showUpdateModal(remote); return; }
    if (autoUpdTried(remote)) { showUpdateModal(remote); return; }
    autoUpdMark(remote);
    applyAppUpdate();
  }

  function showUpdateModal(remote) {
    if (updateApplying || !remote || remote === APP_VER) return;
    if ($("update-text")) $("update-text").textContent = "Nouvelle version " + remote + " — actualiser pour l’avoir.";
    if ($("modal-update")) $("modal-update").hidden = false;
  }

  function checkAppUpdate() {
    var url = "./index.html?tourneeCheck=1&t=" + Date.now();
    fetch(url, { cache: "no-store", headers: { "Cache-Control": "no-cache" } })
      .then(function (r) { return r.text(); })
      .then(function (html) {
        var remote = null;
        var meta = html.match(/name="tournee-version" content="([^"]+)"/);
        if (meta) remote = meta[1];
        else {
          var m = html.match(/Vydel v(\d+)/i) || html.match(/VYDEL v(\d+)/) || html.match(/Shift Link v(\d+)/) || html.match(/Shift v(\d+)/) || html.match(/Tournée v(\d+)/);
          if (!m) return;
          remote = "v" + m[1];
        }
        autoApplyUpdate(remote);
      })
      .catch(function () {});
    if (navigator.serviceWorker) {
      navigator.serviceWorker.getRegistrations().then(function (regs) {
        (regs || []).forEach(function (r) {
          try { r.update(); } catch (e) {}
          if (r.waiting) {
            /* 1.99.39 : ne rien faire sans comparer les versions :
               on lit la version du SW en attente et on passe par
               autoApplyUpdate, qui ne recharge que si elle diffère de APP_VER. */
            fetch("./sw.js", { cache: "no-store" }).then(function (res) { return res.text(); }).then(function (txt) {
              var m = txt.match(/tournee-shell-([0-9.]+-app)/);
              if (m) autoApplyUpdate(m[1]);
            }).catch(function () {});
          }
        });
      });
    }
  }

  var updateApplying = false;
  function applyAppUpdate() {
    /* Correctif bulle mise à jour : un seul tap suffit. Retour visuel
       immédiat, taps suivants ignorés, activation du nouveau service
       worker puis un seul rechargement. Aucun cache de données, aucun
       localStorage et aucun abonnement push ne sont effacés : cabinet
       et code PIN restent sur l'appareil. */
    if (updateApplying) return;
    updateApplying = true;
    var btn = $("btn-update"), later = $("btn-update-later");
    if ($("update-title")) $("update-title").textContent = "Mise à jour…";
    if ($("update-text")) $("update-text").textContent = "Mise à jour en cours, un instant…";
    if (btn) { btn.disabled = true; btn.textContent = "Mise à jour…"; btn.setAttribute("aria-busy", "true"); }
    if (later) later.disabled = true;
    if ($("modal-update")) $("modal-update").hidden = false;
    try { toast("Mise à jour en cours…"); } catch (e) {}
    var reloaded = false;
    function reloadOnce() {
      if (reloaded) return;
      reloaded = true;
      window.location.replace("./index.html?t=" + Date.now());
    }
    if (!navigator.serviceWorker) { reloadOnce(); return; }
    var controllerChanged = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      controllerChanged = true;
      reloadOnce();
    });
    /* Repli borné : même si aucun nouveau contrôleur n'arrive (déjà actif,
       ou navigateur lent), on recharge une fois. La page étant demandée
       réseau-d'abord, elle récupère la nouvelle version sans boucle. */
    setTimeout(reloadOnce, 700);
    navigator.serviceWorker.getRegistration().then(function (r) {
      if (!r) { reloadOnce(); return null; }
      function activateWaiting() {
        if (r.waiting) {
          try { r.waiting.postMessage({ type: "SKIP_WAIT" }); } catch (e) {}
          return true;
        }
        return false;
      }
      if (activateWaiting()) return null;
      return r.update().catch(function () {}).then(function () {
        if (controllerChanged || activateWaiting()) return;
        var installing = r.installing;
        if (installing) {
          installing.addEventListener("statechange", function () {
            if (installing.state === "installed") activateWaiting();
          });
        } else {
          /* Nouveau SW déjà actif ou aucune attente : recharger suffit. */
          setTimeout(reloadOnce, 120);
        }
      });
    }).catch(function () { setTimeout(reloadOnce, 120); });
  }

  if ($("menu-ver")) $("menu-ver").textContent = "Vydel — " + APP_VER;
  if ($("btn-menu-update")) $("btn-menu-update").addEventListener("click", applyAppUpdate);
  if ($("btn-update")) $("btn-update").addEventListener("click", applyAppUpdate);
  if ($("btn-update-later")) $("btn-update-later").addEventListener("click", function () {
    if ($("modal-update")) $("modal-update").hidden = true;
  });
  if (navigator.serviceWorker) {
    // 1.99.43 : quand le nouveau service worker prend le contrôle, on
    // applique la mise à jour tout de suite (checkAppUpdate recharge
    // automatiquement si la version en ligne diffère de APP_VER).
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      checkAppUpdate();
    });
    navigator.serviceWorker.getRegistration().then(function (reg) {
      if (!reg) return;
      function ready(worker) {
        if (!worker || !navigator.serviceWorker.controller) return;
        if (updateBusy()) { checkAppUpdate(); return; }
        /* Nouveau SW prêt et aucune saisie : appliquer tout de suite,
           sans fetch de contrôle ni toucher sur la bulle. Version lue
           dans l'URL du SW pour garder le garde-fou anti-boucle. */
        var m = String(worker.scriptURL || "").match(/1\.99\.[0-9]+-(?:app|beta)/);
        if (m && m[0] !== APP_VER) autoApplyUpdate(m[0]);
        else if (!m) applyAppUpdate();
      }
      if (reg.waiting) ready(reg.waiting);
      reg.addEventListener("updatefound", function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", function () {
          if (nw.state === "installed") ready(nw);
        });
      });
    });
  }
  checkAppUpdate();
  setInterval(checkAppUpdate, 30000);
  /* 1.99.67 : au moindre réveil, revérifier tout de suite. Une appli
     suspendue par iOS ne fait tourner aucun minuteur : le contrôle des
     60 s ne sert que si elle est ouverte. Dès qu'elle revient (pageshow
     même non persisté, focus, retour du réseau), on contrôle sans
     attendre, pour que la mise à jour parte dès la réouverture, sans
     aucune manipulation. */
  window.addEventListener("pageshow", function () { checkAppUpdate(); });
  window.addEventListener("focus", function () { checkAppUpdate(); });
  window.addEventListener("online", function () { checkAppUpdate(); });
  /* 1.99.45 : quand l'appli revient au premier plan (reprise après
     suspension, le point faible sur iPhone), vérifier tout de suite
     s'il y a une nouvelle version, sans attendre le contrôle des 60 s. */
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") checkAppUpdate();
  });

  function cguAccepted() {
    try { return localStorage.getItem(LS_CGU) === CGU_VER; } catch (e) { return false; }
  }

  function continueAfterCgu() {
    meta = loadMeta();
    ensureCabRegistry(); /* multi-cabinets (étape 1) : inscrit le cabinet présent, sans toucher à ses clés */
    if (loadMeta2() || (meta && meta.pinHash)) {
      essaiOpenedByLink = false; /* 1.99.25 : un téléphone qui a déjà son cabinet n’est pas renvoyé vers la création par le lien d’essai */
      /* Multi-cabinets : une invitation vers un AUTRE cabinet s’ajoute à ce téléphone (rien n’est écrasé). */
      if (pendingInvite && loadMeta2() && !cabIdByTopic(pendingInvite.topic)) {
        joinAsExtra = true;
        if ($("join-error")) $("join-error").hidden = true;
        if ($("join-pin")) $("join-pin").value = "";
        if ($("join-invite")) $("join-invite").value = "Invitation reçue ✓ " + (pendingInvite.vi ? "vi=" : "vj=") + pendingInvite.raw;
        showScreen("screen-join");
        return;
      }
      if (pendingInvite && loadMeta2()) { pendingInvite = null; toast(SAME_CAB_MSG); }
      if (pendingTrialLink) { pendingTrialLink = ""; toast("Ce téléphone est déjà dans un cabinet."); }
      openCabEntry(pendingInvite ? "Saisissez le PIN du cabinet pour utiliser l’invitation." : "");
    } else if (cabChoices().length) {
      /* Cabinet présent sur ce téléphone mais pas dans l’emplacement lié à cette
         session (secondaire, registre reconstruit, session perdue après MAJ) :
         le rouvrir au lieu d’afficher l’onboarding. Ne jamais créer un cabinet. */
      var choices = cabChoices();
      if (choices.length === 1 && !pendingInvite) { pickCab(choices[0].id); return; }
      showCabList();
      toast("Votre cabinet est toujours sur ce téléphone. Touchez-le pour l’ouvrir avec son PIN.");
      return;
    } else if (slotOccupied(CAB_BOUND)) {
      /* Données locales présentes mais métadonnées illisibles : récupération
         existante, pas création d’un nouveau cabinet. */
      openExistingCabinet();
      return;
    } else if (pendingTrialLink && !pendingInvite) {
      var tl = pendingTrialLink;
      pendingTrialLink = "";
      if ($("beta-error")) $("beta-error").hidden = true;
      if ($("beta-key-input")) $("beta-key-input").value = tl;
      showScreen("screen-beta");
      submitBetaKey();
    } else if (pendingInvite) {
      if ($("join-error")) $("join-error").hidden = true;
      if ($("join-pin")) $("join-pin").value = "";
      if ($("join-invite")) $("join-invite").value = "Invitation reçue ✓ " + (pendingInvite.vi ? "vi=" : "vj=") + pendingInvite.raw;
      showScreen("screen-join");
    } else {
      showScreen("screen-welcome");
    }
  }

  function openCgu(fromMenu) {
    cguFromMenu = !!fromMenu;
    if ($("btn-cgu-close")) {
      $("btn-cgu-close").hidden = !cguAccepted() && !cguNext;
      $("btn-cgu-close").textContent = cguAccepted() ? "Fermer" : "Retour";
    }
    showScreen("screen-cgu");
    try { var cb = document.querySelector("#screen-cgu .cgu-screen"); if (cb) cb.scrollTop = 0; } catch (eS) {}
  }

  function acceptCgu() {
    try { localStorage.setItem(LS_CGU, CGU_VER); } catch (e) {}
    if (cguFromMenu && unlocked) {
      cguFromMenu = false;
      showScreen("screen-app");
      return;
    }
    cguFromMenu = false;
    var nx = cguNext;
    cguNext = "";
    if (nx === "essai") { essaiGo(); return; }
    if (nx === "join") { $("btn-join").click(); return; }
    if (nx === "existing") { openExistingCabinet(); return; }
    continueAfterCgu();
  }

  if ($("btn-cgu-accept")) $("btn-cgu-accept").addEventListener("click", acceptCgu);
  if ($("btn-cgu-close")) $("btn-cgu-close").addEventListener("click", function () {
    cguNext = "";
    if (unlocked) {
      cguFromMenu = false;
      showScreen("screen-app");
    } else {
      continueAfterCgu();
    }
  });
  if ($("btn-cgu")) $("btn-cgu").addEventListener("click", function () {
    if ($("modal-menu")) $("modal-menu").hidden = true;
    openCgu(true);
  });

  var planSelectedIso = "";

  function planPeople() {
    var byFold = {};
    function add(name) {
      var n = String(name || "").trim();
      if (!n || isHiddenPresence(n)) return;
      var f = foldName(n);
      if (!byFold[f]) byFold[f] = n;
    }
    (state.roster || []).forEach(function (r) { if (r && !r.leftAt) add(r.name); });
    Object.keys(state.presence || {}).forEach(add);
    Object.keys(state.planning || {}).forEach(function (iso) {
      var rec = state.planning[iso];
      if (rec) add(rec.name);
    });
    var known = ["marion", "cedric", "audrey", "julien"];
    return Object.keys(byFold).sort(function (a, b) {
      var ia = known.indexOf(a), ib = known.indexOf(b);
      if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      return byFold[a].localeCompare(byFold[b], "fr");
    }).map(function (f) { return byFold[f]; });
  }

  /* Couleurs des prénoms (planning + tournée). Palette fermée : texte
     blanc lisible sur chaque couleur pleine, fond clair assorti pour
     les cases du calendrier. Le choix d'un associé est synchronisé
     dans state.peopleColors (clé = prénom replié, le plus récent
     gagne ; color "" = retour à la couleur par défaut). */
  var PLAN_PALETTE = [
    { label: "Turquoise", strong: "#2c7a73", pastel: "#dcf3e7", bg: "#9fd5ca" },
    { label: "Violet", strong: "#7a4fa3", pastel: "#e9e2f7", bg: "#d3bce8" },
    { label: "Orange", strong: "#c26d1b", pastel: "#fdeeda", bg: "#f4c48d" },
    { label: "Bleu", strong: "#2b6cb0", pastel: "#dbeafe", bg: "#aecbeb" },
    { label: "Rose", strong: "#a33a5c", pastel: "#fde4ec", bg: "#f3b8c6" },
    { label: "Vert", strong: "#4d7c3a", pastel: "#e2f2d9", bg: "#b9dfae" },
    { label: "Moutarde", strong: "#8a6d1d", pastel: "#fbeecd", bg: "#f6df8e" },
    { label: "Indigo", strong: "#465fa3", pastel: "#e0e7fb", bg: "#b8c7f0" },
    { label: "Terracotta", strong: "#a0522d", pastel: "#fde4dd", bg: "#f0b9a5" },
    { label: "Sarcelle", strong: "#2f6f6a", pastel: "#d9eff2", bg: "#a9d8d2" },
    { label: "Cyan", strong: "#0e7490", pastel: "#d9f2f7", bg: "#a5d8e6" },
    { label: "Rouge", strong: "#b42318", pastel: "#fde3e0", bg: "#f5b5ae" },
    { label: "Brun", strong: "#7c4a21", pastel: "#f3e5d3", bg: "#e3c39a" },
    { label: "Ardoise", strong: "#475569", pastel: "#e6ebf2", bg: "#cbd5e1" }
  ];

  function planPaletteEntry(strong) {
    var s = String(strong || "").toLowerCase();
    for (var i = 0; i < PLAN_PALETTE.length; i++) {
      if (PLAN_PALETTE[i].strong === s) return PLAN_PALETTE[i];
    }
    return null;
  }

  function planDefaultColor(name) {
    var known = { marion: "#2c7a73", cedric: "#7a4fa3", audrey: "#c26d1b", julien: "#2b6cb0" };
    var f = foldName(name);
    if (known[f]) return planPaletteEntry(known[f]);
    var palette = ["#a33a5c", "#4d7c3a", "#8a6d1d", "#465fa3", "#a0522d", "#2f6f6a"];
    var h = 0;
    for (var i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) >>> 0;
    return planPaletteEntry(palette[h % palette.length]);
  }

  function planCustomColor(name) {
    var rec = state && state.peopleColors && state.peopleColors[foldName(name)];
    if (!rec || !rec.color) return null;
    return planPaletteEntry(rec.color);
  }

  function planColor(name) {
    return planCustomColor(name) || planDefaultColor(name);
  }

  /* Couleurs effectivement utilisées par les autres associés :
     strong -> prénom. Sert à interdire de reprendre une couleur prise. */
  function planTakenColors(exceptName) {
    var taken = {};
    planPeople().forEach(function (name) {
      if (foldName(name) === foldName(exceptName)) return;
      taken[planColor(name).strong] = name;
    });
    return taken;
  }

  function setPlanColor(name, strong) {
    ensureTx();
    if (!state.peopleColors) state.peopleColors = {};
    state.peopleColors[foldName(name)] = {
      name: String(name || "").trim().slice(0, 24),
      color: strong || "",
      t: Date.now(),
      by: String(localDisplayName() || "").slice(0, 24)
    };
    closePlanColor();
    renderPlanning();
    renderMessages();
    render();
    persist(true);
    toast(strong
      ? ("Couleur de " + name + " changée pour tout le cabinet.")
      : (name + " retrouve sa couleur par défaut."));
  }

  var planColorName = "";

  function openPlanColor(name) {
    planColorName = name;
    var title = $("plan-color-title");
    if (title) title.textContent = "Couleur de " + name;
    var box = $("plan-color-grid");
    if (!box) return;
    box.innerHTML = "";
    var current = planColor(name).strong;
    var taken = planTakenColors(name);
    PLAN_PALETTE.forEach(function (entry) {
      var holder = taken[entry.strong] || "";
      var isCurrent = entry.strong === current;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "plan-color-choice" + (isCurrent ? " on" : "");
      b.style.background = entry.strong;
      b.disabled = !!holder || isCurrent;
      b.setAttribute("aria-pressed", isCurrent ? "true" : "false");
      b.setAttribute("aria-label", holder
        ? (entry.label + ", déjà utilisée par " + holder)
        : isCurrent ? (entry.label + ", couleur actuelle de " + name)
        : ("Choisir " + entry.label + " pour " + name));
      b.textContent = (isCurrent ? "✓ " : "") + entry.label +
        (holder ? (" · " + holder) : isCurrent ? " · actuelle" : "");
      b.addEventListener("click", function () {
        /* Revérifier au toucher : une synchro a pu prendre la couleur. */
        var holderNow = planTakenColors(name)[entry.strong];
        if (holderNow) {
          toast(entry.label + " vient d’être prise par " + holderNow + ".");
          openPlanColor(name);
          return;
        }
        setPlanColor(name, entry.strong);
      });
      box.appendChild(b);
    });
    var def = planDefaultColor(name);
    var defBtn = $("btn-plan-color-default");
    if (defBtn) {
      var defHolder = taken[def.strong] || "";
      var hasCustom = !!planCustomColor(name);
      defBtn.disabled = !hasCustom || !!defHolder;
      defBtn.textContent = !hasCustom
        ? ("Couleur par défaut déjà utilisée (" + def.label + ")")
        : defHolder
          ? ("Couleur par défaut (" + def.label + ") prise par " + defHolder)
          : ("Revenir à la couleur par défaut (" + def.label + ")");
      defBtn.style.background = def.strong;
    }
    if ($("modal-plan-color")) $("modal-plan-color").hidden = false;
  }

  function closePlanColor() {
    planColorName = "";
    if ($("modal-plan-color")) $("modal-plan-color").hidden = true;
  }

  function planDayCounts(iso, actifs) {
    var total = 0, matin = 0, apresMidi = 0;
    actifs.forEach(function (p) {
      if (!visitsOnISO(p, iso)) return;
      var halves = patientHalvesForDay(p);
      total++;
      if (halves.indexOf("am") >= 0) matin++;
      if (halves.indexOf("pm") >= 0) apresMidi++;
    });
    return { total: total, matin: matin, apresMidi: apresMidi };
  }

  function assignPlanDay(iso, name) {
    if (!iso) return;
    var previous = planName(iso);
    ensureTx();
    var n = String(name || "").trim();
    if (n.length > 40) n = n.slice(0, 40);
    if (!state.planning) state.planning = {};
    state.planning[iso] = { name: n, updatedAt: Date.now() };
    planSelectedIso = iso;
    renderPlanning();
    persist(true);
    if (foldName(previous) !== foldName(n)) pushPing("planning");
  }

  function renderPlanFilters(people) {
    var box = $("plan-filters");
    if (!box) return;
    var selectedWho = planSelectedIso ? planName(planSelectedIso) : "";
    box.innerHTML = "";
    people.concat(["Effacer"]).forEach(function (name) {
      var b = document.createElement("button");
      var isClear = name === "Effacer";
      var on = !isClear && !!selectedWho && foldName(selectedWho) === foldName(name);
      b.type = "button";
      b.className = "plan-filter" + (on ? " on" : "");
      b.textContent = name;
      b.disabled = isClear && !selectedWho;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", isClear
        ? "Effacer la personne assignée au jour sélectionné"
        : "Assigner le jour sélectionné à " + name + ". Appui long : changer la couleur de " + name);
      if (!isClear) b.title = "Appui long : changer la couleur de " + name;
      b.style.setProperty("--plan-color", isClear ? "#5b7772" : planColor(name).strong);
      var longTimer = null;
      var longFiredAt = 0;
      if (!isClear) {
        var cancelLong = function () {
          if (longTimer) { clearTimeout(longTimer); longTimer = null; }
        };
        b.addEventListener("pointerdown", function () {
          cancelLong();
          longTimer = setTimeout(function () {
            longTimer = null;
            longFiredAt = Date.now();
            openPlanColor(name);
          }, 550);
        });
        b.addEventListener("pointerup", cancelLong);
        b.addEventListener("pointerleave", cancelLong);
        b.addEventListener("pointercancel", cancelLong);
        b.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
      }
      b.addEventListener("click", function () {
        if (longFiredAt && Date.now() - longFiredAt < 800) return;
        if (!planSelectedIso) return;
        assignPlanDay(planSelectedIso, isClear ? "" : name);
      });
      box.appendChild(b);
    });
  }

  function renderPlanning() {
    ensureTx();
    var label = $("plan-month-label");
    var grid = $("plan-grid");
    if (!label || !grid) return;
    var months = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
    label.textContent = months[planMonth] + " " + planYear;
    if (currentTab === "planning" && $("counter")) $("counter").textContent = label.textContent;
    var first = new Date(planYear, planMonth, 1);
    var ndays = new Date(planYear, planMonth + 1, 0).getDate();
    var pad = (first.getDay() + 6) % 7;
    var monthPrefix = planYear + "-" + String(planMonth + 1).padStart(2, "0") + "-";
    if (!planSelectedIso || planSelectedIso.indexOf(monthPrefix) !== 0) {
      planSelectedIso = (planYear === new Date().getFullYear() && planMonth === new Date().getMonth())
        ? todayISO()
        : monthPrefix + "01";
    }
    var people = planPeople();
    renderPlanFilters(people);
    var actifs = (state.patients || []).filter(function (p) { return p && !p.example && !isPatientGone(p) && isPatientActif(p); });
    var cells = Math.ceil((pad + ndays) / 7) * 7;
    grid.innerHTML = "";
    for (var i = 0; i < cells; i++) {
      (function (offset) {
        var d = new Date(planYear, planMonth, offset);
        var iso = toISODate(d);
        var otherMonth = d.getMonth() !== planMonth;
        var who = planName(iso);
        var counts = planDayCounts(iso, actifs);
        var b = document.createElement("button");
        b.type = "button";
        b.className = "plan-cell" +
          (who ? " has-who" : "") +
          (otherMonth ? " other-month" : "") +
          (iso === todayISO() ? " today" : "") +
          (iso === planSelectedIso ? " selected" : "") +
          (dayHasFait(iso) ? " has-fait" : "");
        if (who) {
          var color = planColor(who);
          b.style.setProperty("--plan-bg", color.bg);
          b.style.setProperty("--plan-color", color.strong);
        }
        b.setAttribute("aria-label", formatDateFr(iso) + ", " +
          (who ? who + " travaille" : "qui travaille à définir") + ", " +
          counts.total + " patient" + (counts.total > 1 ? "s" : "") +
          ", matin " + counts.matin + ", après-midi " + counts.apresMidi);
        var num = document.createElement("span");
        num.className = "plan-num";
        num.textContent = String(d.getDate());
        var bubble = document.createElement("span");
        bubble.className = "plan-patients";
        bubble.textContent = counts.total + " patient" + (counts.total > 1 ? "s" : "");
        var whoEl = document.createElement("span");
        whoEl.className = "plan-who" + (who ? "" : " unset");
        whoEl.textContent = who || "à définir";
        b.appendChild(num);
        b.appendChild(bubble);
        b.appendChild(whoEl);
        b.addEventListener("click", function () {
          if (!otherMonth && planSelectedIso === iso) {
            openPlanDay(iso);
            return;
          }
          planSelectedIso = iso;
          if (otherMonth) {
            planYear = d.getFullYear();
            planMonth = d.getMonth();
          }
          renderPlanning();
        });
        grid.appendChild(b);
      })(i - pad + 1);
    }
  }

  function dayHasFait(iso) {
    var day = state.history && state.history[iso];
    var fait = day && day.fait;
    if (!fait) return false;
    var ids = Object.keys(fait);
    var i;
    for (i = 0; i < ids.length; i++) {
      if (fait[ids[i]] && fait[ids[i]].done === true) return true;
    }
    return false;
  }

  function fillPlanFaitList(iso) {
    var box = $("plan-fait-list");
    if (!box) return;
    box.innerHTML = "";
    var day = state.history && state.history[iso];
    var fait = (day && day.fait) || {};
    var rows = [];
    Object.keys(fait).forEach(function (id) {
      var rec = fait[id];
      if (!rec || rec.done === false) return;
      rows.push({
        name: rec.name || "Patient",
        by: String(rec.by || "").trim()
      });
    });
    rows.sort(function (a, b) { return a.name.localeCompare(b.name, "fr"); });
    if (!rows.length) {
      var empty = document.createElement("p");
      empty.className = "plan-fait-empty";
      empty.textContent = "Aucun Fait enregistré ce jour.";
      box.appendChild(empty);
      return;
    }
    rows.forEach(function (r) {
      var row = document.createElement("div");
      row.className = "plan-fait-row";
      row.textContent = r.by ? (r.name + " · " + r.by) : r.name;
      box.appendChild(row);
    });
  }

  function fillPlanDayTx(iso) {
    var el = $("plan-tx-text");
    var rec = state.transmissions && state.transmissions[iso];
    var text = rec ? txDayText(rec).trim() : "";
    if (el) {
      el.textContent = text || "Aucune transmission écrite.";
      el.className = "plan-tx-text" + (text ? "" : " muted");
    }
    renderVoixInto($("plan-voix-list"), iso, "Vocal — ouvrir Transmissions pour écouter");
  }

  function openPlanDay(iso) {
    planEditingIso = iso;
    if ($("plan-date")) $("plan-date").textContent = formatDateFr(iso);
    if ($("plan-name")) $("plan-name").value = planName(iso);
    fillPlanFaitList(iso);
    fillPlanDayTx(iso);
    if ($("modal-planning")) $("modal-planning").hidden = false;
  }

  function closePlanDay() {
    planEditingIso = "";
    if ($("modal-planning")) $("modal-planning").hidden = true;
  }

  function savePlanDay(name) {
    if (!planEditingIso) return;
    var iso = planEditingIso;
    closePlanDay();
    assignPlanDay(iso, name);
  }

  if ($("btn-plan-color-default")) $("btn-plan-color-default").addEventListener("click", function () {
    if (!planColorName) return;
    var holder = planTakenColors(planColorName)[planDefaultColor(planColorName).strong];
    if (holder) {
      toast("Couleur par défaut prise par " + holder + " pour l’instant.");
      openPlanColor(planColorName);
      return;
    }
    setPlanColor(planColorName, "");
  });
  if ($("btn-plan-color-cancel")) $("btn-plan-color-cancel").addEventListener("click", closePlanColor);
  function shiftPlanMonth(delta) {
    planMonth += delta;
    if (planMonth < 0) { planMonth = 11; planYear -= 1; }
    if (planMonth > 11) { planMonth = 0; planYear += 1; }
    renderPlanning();
  }
  if ($("btn-plan-prev")) $("btn-plan-prev").addEventListener("click", function () { shiftPlanMonth(-1); });
  if ($("btn-plan-next")) $("btn-plan-next").addEventListener("click", function () { shiftPlanMonth(1); });
  /* 1.99.128-app : swipe sur le calendrier du planning, comme le calendrier du
     téléphone. Glisser de droite à gauche = mois suivant (décembre -> janvier),
     de gauche à droite = mois précédent. Seuil net pour ne pas confondre avec
     un tap sur un jour ; le clic qui suit un vrai swipe est neutralisé, donc
     ni sélection de jour ni ouverture de fiche. Les flèches restent, le tap
     jour, le tap prénom et l'appui long couleur (hors grille) inchangés. */
  (function () {
    var grid = $("plan-grid");
    if (!grid || !window.PointerEvent) return;
    var start = null;
    var suppressClickUntil = 0;
    grid.addEventListener("pointerdown", function (ev) {
      if (start) return;
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      start = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: Date.now() };
    });
    grid.addEventListener("pointerup", function (ev) {
      if (!start || ev.pointerId !== start.id) return;
      var dx = ev.clientX - start.x;
      var dy = ev.clientY - start.y;
      var dt = Date.now() - start.t;
      start = null;
      if (dt > 900) return;
      if (Math.abs(dx) < 56) return;
      if (Math.abs(dy) > 48) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.4) return;
      suppressClickUntil = Date.now() + 500;
      shiftPlanMonth(dx < 0 ? 1 : -1);
    });
    grid.addEventListener("pointercancel", function () { start = null; });
    grid.addEventListener("click", function (ev) {
      if (Date.now() < suppressClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);
  })();
  if ($("btn-plan-save")) $("btn-plan-save").addEventListener("click", function () {
    savePlanDay($("plan-name") ? $("plan-name").value : "");
  });
  if ($("btn-plan-clear")) $("btn-plan-clear").addEventListener("click", function () {
    savePlanDay("");
  });
  if ($("btn-plan-cancel")) $("btn-plan-cancel").addEventListener("click", function () {
    closePlanDay();
  });
  if ($("plan-name")) $("plan-name").addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      savePlanDay($("plan-name").value);
    }
  });

  /* 1.98 : lien d’essai (#ve=…) et lien d’activation des essais (#vessai=…) */
  (function () {
    try {
      var h = String(location.hash || "");
      if (h.indexOf("#vessai=") === 0) {
        try { sessionStorage.setItem(SS_TRIAL_ACT, h.slice(8)); } catch (eS) {}
        history.replaceState(null, "", location.pathname + location.search);
      } else if (h.indexOf("#ve=") === 0) {
        /* 1.99.8 : anciens liens d’essai personnels → même écran que app.vydel.fr/essai */
        essaiOpenedByLink = true;
        history.replaceState(null, "", location.pathname + location.search);
      }
    } catch (e) {}
  })();
  setInterval(function () { trialSync(); }, 180000);
  /* 1.99.8 : lien d’essai unique (https://app.vydel.fr/essai → #essai, ou #essai=<invitation>) et retour du paiement (#abo=ok) */
  (function () {
    try {
      var h = String(location.hash || "");
      if (h === "#essai" || h.indexOf("#essai=") === 0) {
        essaiOpenedByLink = true;
        var iv = h.indexOf("=") > 0 ? h.slice(h.indexOf("=") + 1).replace(/[^0-9a-z]/g, "").slice(0, 10) : "";
        try { if (iv) sessionStorage.setItem(SS_ESSAI_INV, iv); } catch (e1) {}
        history.replaceState(null, "", location.pathname + location.search);
      } else if (h.indexOf("#abo=") === 0) {
        if (h === "#abo=ok") { try { localStorage.setItem(SS_ABO_WAIT, String(Date.now())); } catch (e2) {} }
        history.replaceState(null, "", location.pathname + location.search);
      }
    } catch (e) {}
  })();
  setInterval(function () { if (unlocked && state) essaiSync(false); }, 60000);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && unlocked && state) { if (aboWaiting()) aboStartPolling(); else essaiSync(true); }
  });
  if ($("btn-essai-banner-sub")) $("btn-essai-banner-sub").addEventListener("click", openAbo);
  if ($("btn-abo-menu")) $("btn-abo-menu").addEventListener("click", openAbo);
  var RESILIER_URL = "https://vydel.fr/resilier.html";
  if ($("btn-abo-gerer")) $("btn-abo-gerer").addEventListener("click", function () { window.open(RESILIER_URL, "_blank", "noopener"); });
  if ($("btn-essai-fin-sub")) $("btn-essai-fin-sub").addEventListener("click", openAbo);
  if ($("btn-abo-go")) $("btn-abo-go").addEventListener("click", aboCheckout);
  if ($("btn-abo-back")) $("btn-abo-back").addEventListener("click", function () { $("modal-abo").hidden = true; });
  if ($("btn-essai-fin-export")) $("btn-essai-fin-export").addEventListener("click", function () {
    if (Date.now() >= essaiExportUntil()) { toast("Le délai de 30 jours pour récupérer vos données est passé."); return; }
    downloadOwnData();
  });
  if ($("btn-essai-fin-check")) $("btn-essai-fin-check").addEventListener("click", function () {
    toast("Vérification de l’abonnement…");
    essaiSync(true).then(function () { if (essaiPaid()) toast("Abonnement actif : Vydel est débloquée."); else toast("Aucun abonnement actif pour ce cabinet."); });
  });
  if ($("btn-essai-copy")) $("btn-essai-copy").addEventListener("click", function () {
    essaiCopy(essaiInviteText(ESSAI_LINK), "Lien d’essai copié — colle-le dans un SMS, WhatsApp ou un e-mail.");
  });
  if ($("btn-essai-share")) $("btn-essai-share").addEventListener("click", function () { essaiShare(essaiInviteText(ESSAI_LINK)); });
  /* boot */
  (function () {
    try {
      var h = String(location.hash || "");
      if (h.indexOf("vj=") === -1 && h.indexOf("vi=") === -1) return;
      var inv = parseInvite(h);
      if (inv) {
        if (!inv.vi) inv.raw = h.slice(h.indexOf("vj=") + 3);
        pendingInvite = inv;
      }
      history.replaceState(null, "", location.pathname + location.search);
    } catch (e) {}
  })();
  if ($("btn-secu")) $("btn-secu").addEventListener("click", openSecuModal);
  if ($("btn-secu-go")) $("btn-secu-go").addEventListener("click", function () {
    askConfirm(
      "Sécuriser le cabinet ?",
      "Une vraie clé secrète remplace le PIN pour protéger les échanges. Les autres téléphones suivent tout seuls à leur prochaine connexion. Même PIN, mêmes patients. Gardez ce téléphone connecté une minute.",
      function () { secureCabinetNow(); }
    );
  });
  if ($("btn-secu-close-old")) $("btn-secu-close-old").addEventListener("click", function () {
    askConfirm(
      "Terminer la transition ?",
      "L’ancienne copie protégée par le PIN sera effacée. Les téléphones pas encore à jour ne recevront plus les changements. À faire quand tout le monde est passé.",
      closeTransitionNow
    );
  });
  if ($("btn-secu-invite")) $("btn-secu-invite").addEventListener("click", function () {
    if ($("modal-secu")) $("modal-secu").hidden = true;
    openStaffModal(true);
  });
  if ($("btn-secu-use-invite")) $("btn-secu-use-invite").addEventListener("click", function () {
    var inv = parseInvite($("secu-invite-input") ? $("secu-invite-input").value : "");
    if (!inv) { toast("Lien d’invitation non reconnu."); return; }
    if ($("modal-secu")) $("modal-secu").hidden = true;
    useInviteOnLegacy(inv);
  });
  if ($("btn-secu-done")) $("btn-secu-done").addEventListener("click", function () {
    if ($("modal-secu")) $("modal-secu").hidden = true;
  });

  /* ===================== 1.99 — Ouverture du cabinet et « Importer mes patients » =====================
     Tout est lu et découpé sur le téléphone (js/import.js : règles simples, sans IA, sans OCR, sans réseau).
     Les patients validés entrent dans l’état du cabinet comme une saisie normale (chiffré, puis synchro).
     Le fait d’avoir vu / passé le tutoriel est noté sur ce téléphone seulement. */
  var LS_ONB_SEEN = "tournee.onbSeen";
  var LS_ONB_PENDING = "tournee.onbPending";
  var LS_ONB_CARD = "tournee.onbCard";
  var IMPORT_UNDO_DAYS = 7;
  var IMP = window.VydelImport || null;
  var onb = { mode: "tuto", auto: false, step: "", hist: [], rows: [], aCount: 0, aLast: "", csv: null, source: "" };
  var ONB_TITLES = {
    welcome: "Bienvenue dans votre cabinet",
    choice: "Comment ajouter vos patients ?",
    a1: "Votre premier patient", a2: "Où habite-t-il ?", a3: "Son téléphone", a4: "Quels jours, à quelle heure ?",
    a5: "Une remarque ?", a6: "Patient ajouté",
    b1: "Préparez votre note", b2: "Copiez votre note", b3: "Collez-la ici", b4: "Vérifiez vos patients",
    b5: "Déjà dans votre cabinet ?", b6: "Patients ajoutés",
    file: "Importer un fichier Excel ou CSV",
    end: "Votre tournée est prête"
  };
  var ONB_NUM = { a1: 1, a2: 2, a3: 3, a4: 4, a5: 5, a6: 6, b1: 1, b2: 2, b3: 3, b4: 4, b5: 5, b6: 6 };

  function lsGet(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }
  function cabTopic() { return (meta && meta.blobId) || ""; }
  function contactsSupported() { return ("contacts" in navigator) && ("ContactsManager" in window); }
  function livingPatients() { return (state.patients || []).filter(function (p) { return !isPatientGone(p); }); }

  /* Appelé à la création d’un nouveau cabinet (essai de 14 jours compris). Jamais pour un cabinet rejoint. */
  function markNewCabinetOnboarding() {
    var t = cabTopic();
    if (!t) return;
    lsSet(LS_ONB_CARD, t);
    /* 1.99.25 : essai en 5 étapes : ni parcours d’ouverture automatique, ni second tuto de 17 pastilles à la première ouverture.
       « Mode d’emploi » (menu) et « Importer mes patients » (Menu → Aide) restent. */
    lsSet(LS_ONB_SEEN, "1");
    lsSet(LS_ONB_PENDING, "");
    lsSet(LS_TUTO, "1");
  }

  function maybeStartOnboarding() {
    var t = cabTopic();
    if (!t || lsGet(LS_ONB_PENDING) !== t || isKicked()) return false;
    (function wait(n) {
      if (!unlocked || lsGet(LS_ONB_PENDING) !== t) return;
      var busy = ["modal-rec", "modal-prenom", "modal-rec-use"].some(function (id) { return $(id) && !$(id).hidden; });
      if (busy && n < 1200) { setTimeout(function () { wait(n + 1); }, 500); return; }
      openOnboarding("tuto", true);
    })(0);
    return true;
  }

  function onbShowStep(step, noHist) {
    if (!noHist && onb.step && onb.step !== step) onb.hist.push(onb.step);
    onb.step = step;
    Array.prototype.forEach.call(document.querySelectorAll("#modal-import .onb-step"), function (sec) {
      sec.hidden = sec.getAttribute("data-step") !== step;
    });
    var title = ONB_TITLES[step] || "";
    if (step === "a1" && onb.aCount) title = "Patient suivant";
    if (onb.mode === "import" && step === "choice") title = "Importer mes patients";
    $("onb-title").textContent = title;
    var n = ONB_NUM[step];
    $("onb-stepn").textContent = n ? ("Étape " + n + " sur 6") : "";
    $("btn-onb-skip").textContent = onb.mode === "tuto" ? "Passer" : "Fermer";
    var noBack = ["welcome", "a6", "b6", "end"].indexOf(step) >= 0 || !onb.hist.length || (step === "choice" && onb.mode === "import");
    $("btn-onb-back").hidden = noBack;
    if (step === "a1") {
      $("btn-onb-contacts").hidden = !contactsSupported();
      $("onb-contacts-ios").hidden = contactsSupported() || !isIosDevice();
      setTimeout(function () { try { $("onb-prenom").focus(); } catch (e) {} }, 120);
    }
    var sheet = document.querySelector("#modal-import .sheet-onb");
    if (sheet) sheet.scrollTop = 0;
  }

  function openOnboarding(mode, auto) {
    if (!IMP) { toast("Import indisponible : mettez l’appli à jour."); return; }
    onb = { mode: mode, auto: !!auto, step: "", hist: [], rows: [], aCount: 0, aLast: "", csv: null, source: "" };
    if ($("modal-menu")) $("modal-menu").hidden = true;
    if ($("modal-tuto")) $("modal-tuto").hidden = true;
    resetOnbA();
    $("onb-paste").value = "";
    $("onb-b3-error").hidden = true;
    $("onb-example").textContent = IMP.EXAMPLE;
    $("modal-import").hidden = false;
    onbShowStep(mode === "tuto" ? "welcome" : "choice", true);
  }

  function closeImportModal() {
    $("modal-import").hidden = true;
    onb.rows = [];
    onb.csv = null;
    $("onb-paste").value = "";
    $("onb-review").innerHTML = "";
    $("onb-dups").innerHTML = "";
    render();
  }

  /* Fin du tutoriel (vu, passé ou « Plus tard ») : noté sur ce téléphone seulement. */
  function finishOnboarding() {
    var wasAuto = onb.auto;
    lsSet(LS_ONB_SEEN, "1");
    lsSet(LS_ONB_PENDING, "");
    closeImportModal();
    if (wasAuto) setTimeout(maybeAskTuto, 400);
  }

  $("btn-onb-skip").addEventListener("click", function () {
    if (onb.mode === "tuto") {
      askConfirm("Passer le tutoriel ?", "Vous pourrez le reprendre dans Menu → Aide → Importer mes patients. Les patients déjà enregistrés sont gardés.", finishOnboarding);
      return;
    }
    if ((onb.step === "b4" || onb.step === "b5") && onb.rows.length) {
      askConfirm("Fermer sans enregistrer ?", "Les patients de cette liste ne sont pas encore enregistrés.", closeImportModal);
      return;
    }
    closeImportModal();
  });
  $("btn-onb-back").addEventListener("click", function () {
    var prev = onb.hist.pop();
    if (prev) onbShowStep(prev, true);
  });
  $("btn-onb-start").addEventListener("click", function () { onbShowStep("choice"); });
  $("btn-onb-manual").addEventListener("click", function () { resetOnbA(); onbShowStep("a1"); });
  $("btn-onb-paste").addEventListener("click", function () { onbShowStep("b1"); });
  $("btn-onb-file").addEventListener("click", function () { resetOnbFile(); onbShowStep("file"); });
  $("btn-onb-later").addEventListener("click", function () {
    if (onb.mode === "tuto") finishOnboarding();
    else closeImportModal();
  });
  $("btn-onb-end").addEventListener("click", finishOnboarding);
  if ($("btn-onb-card")) $("btn-onb-card").addEventListener("click", function () { openPatient(null); });
  if ($("btn-onb-replay")) $("btn-onb-replay").addEventListener("click", function () { openOnboarding("tuto"); });
  if ($("btn-import-open")) $("btn-import-open").addEventListener("click", function () { openOnboarding("import"); });

  function afterPathDone() {
    if (onb.mode === "tuto") onbShowStep("end");
    else closeImportModal();
  }

  /* —— Parcours A : un patient à la fois —— */
  var onbA = { jours: {}, am: false, pm: false };
  function resetOnbA() {
    ["onb-prenom", "onb-nom", "onb-adresse", "onb-tel", "onb-heure", "onb-rem", "onb-ordo"].forEach(function (id) { if ($(id)) $(id).value = ""; });
    if ($("onb-imp")) $("onb-imp").checked = false;
    $("onb-a-error").hidden = true;
    onbA = { jours: {}, am: false, pm: false };
    paintOnbA();
  }
  function paintOnbA() {
    var wrap = $("onb-jours");
    wrap.innerHTML = "";
    JOUR_ORDER.forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "jour-btn" + (onbA.jours[d] ? " on" : "");
      b.textContent = JOUR_LETTERS[d];
      b.setAttribute("aria-label", JOUR_NAMES[d]);
      b.setAttribute("aria-pressed", onbA.jours[d] ? "true" : "false");
      b.setAttribute("data-d", String(d));
      b.addEventListener("click", function () { onbA.jours[d] = !onbA.jours[d]; paintOnbA(); });
      wrap.appendChild(b);
    });
    $("onb-am").classList.toggle("on", onbA.am);
    $("onb-am").setAttribute("aria-pressed", onbA.am ? "true" : "false");
    $("onb-pm").classList.toggle("on", onbA.pm);
    $("onb-pm").setAttribute("aria-pressed", onbA.pm ? "true" : "false");
  }
  $("onb-am").addEventListener("click", function () { onbA.am = !onbA.am; paintOnbA(); });
  $("onb-pm").addEventListener("click", function () { onbA.pm = !onbA.pm; paintOnbA(); });
  $("btn-onb-a1").addEventListener("click", function () {
    if (!$("onb-prenom").value.trim() && !$("onb-nom").value.trim()) {
      $("onb-a-error").textContent = "Indiquez au moins un prénom ou un nom.";
      $("onb-a-error").hidden = false;
      return;
    }
    $("onb-a-error").hidden = true;
    onbShowStep("a2");
    setTimeout(function () { try { $("onb-adresse").focus(); } catch (e) {} }, 120);
  });
  $("btn-onb-a2").addEventListener("click", function () { onbShowStep("a3"); });
  $("btn-onb-a3").addEventListener("click", function () { onbShowStep("a4"); });
  $("btn-onb-notel").addEventListener("click", function () { $("onb-tel").value = ""; onbShowStep("a4"); });
  $("btn-onb-a4").addEventListener("click", function () { onbShowStep("a5"); });
  $("btn-onb-a5").addEventListener("click", function () {
    var jours = Object.keys(onbA.jours).filter(function (k) { return onbA.jours[k]; }).map(Number);
    if (jours.length === 7) jours = [];
    var cre = null;
    var h = $("onb-heure").value;
    var imp = $("onb-imp").checked;
    if (/^\d{2}:\d{2}$/.test(h)) {
      var c = timeToCr(hmToMin(h), null, imp);
      if (c) { cre = {}; cre[halfOfStart(c.s)] = c; }
    }
    var slot = "both";
    if (onbA.am && !onbA.pm) slot = "am";
    else if (onbA.pm && !onbA.am) slot = "pm";
    else if (!onbA.am && !onbA.pm && cre) slot = cre.am ? "am" : "pm";
    var row = {
      prenom: $("onb-prenom").value.trim(), nom: $("onb-nom").value.trim(),
      adresse: $("onb-adresse").value.trim(), tel: $("onb-tel").value.trim(),
      jours: jours, tourSlot: slot, creneaux: cre, remarques: $("onb-rem").value.trim(),
      ordoExp: /^\d{4}-\d{2}-\d{2}$/.test($("onb-ordo").value) ? $("onb-ordo").value : ""
    };
    var p = makePatientFromRow(row, Date.now());
    state.patients.push(p);
    render();
    persist(true);
    syncWatchToIdb();
    queueGeocode(p.id);
    onb.aCount++;
    $("onb-a6-text").textContent = displayName(p) + " est dans votre tournée.";
    onb.hist = [];
    onbShowStep("a6", true);
  });
  $("btn-onb-next-patient").addEventListener("click", function () { resetOnbA(); onb.hist = []; onbShowStep("a1", true); });
  $("btn-onb-a-done").addEventListener("click", afterPathDone);

  /* Contacts du téléphone (Chrome Android) : elle coche elle-même chaque contact. */
  $("btn-onb-contacts").addEventListener("click", async function () {
    if (!contactsSupported()) return;
    try {
      var want = ["name", "tel"];
      try {
        var props = await navigator.contacts.getProperties();
        if (props && props.indexOf("address") >= 0) want.push("address");
      } catch (eP) {}
      var list = await navigator.contacts.select(want, { multiple: true });
      if (!list || !list.length) return;
      var rows = list.map(contactToRow).filter(function (r) { return r.nom || r.prenom || r.tel; });
      if (!rows.length) { toast("Aucun contact utilisable."); return; }
      startReview(rows, "contacts");
    } catch (e) {
      toast("Contacts indisponibles sur ce téléphone.");
    }
  });
  function contactToRow(c) {
    var name = String((c.name && c.name[0]) || "").trim();
    var sp = name ? IMP.splitName(name.split(/\s+/), false) : { nom: "", prenom: "" };
    var tel = c.tel && c.tel[0] ? IMP.fmtTel(c.tel[0]) : "";
    var adr = "";
    var a = c.address && c.address[0];
    if (a) {
      var line = (a.addressLine || []).join(" ").trim();
      var pc = String(a.postalCode || "").trim();
      var city = String(a.city || "").trim();
      adr = [line, (pc + " " + city).trim()].filter(Boolean).join(", ");
    }
    var fam = [];
    (c.tel || []).slice(1, 4).forEach(function (t) { fam.push({ label: "Autre n°", tel: IMP.fmtTel(t) }); });
    var warn = [];
    if (!adr) warn.push("noaddr");
    if (sp.warn) warn.push("nom");
    warn.push("jours");
    return { prenom: sp.prenom || "", nom: sp.nom || "", tel: tel, adresse: adr, jours: [], tourSlot: "", creneaux: null, ordoExp: "", ordoExp2: "", remarques: "", famille: fam, medecin: "", medecinTel: "", warn: warn };
  }

  /* —— Parcours B : coller une note —— */
  $("btn-onb-b1").addEventListener("click", function () { onbShowStep("b2"); });
  $("btn-onb-copy-ex").addEventListener("click", function () {
    var ex = IMP.EXAMPLE;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ex).then(function () { toast("Exemple copié."); }, function () { toast("Copie impossible : sélectionnez l’exemple."); });
    } else toast("Copie impossible : sélectionnez l’exemple.");
  });
  $("btn-onb-b2").addEventListener("click", function () {
    onbShowStep("b3");
    setTimeout(function () { try { $("onb-paste").focus(); } catch (e) {} }, 120);
  });
  $("btn-onb-clip").addEventListener("click", function () {
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) {
        if (t && t.trim()) { $("onb-paste").value = t; $("onb-b3-error").hidden = true; }
        else toast("Le presse-papiers est vide.");
      }, function () { toast("Appui long dans le cadre, puis Coller."); });
    } else toast("Appui long dans le cadre, puis Coller.");
  });
  $("btn-onb-parse").addEventListener("click", function () {
    var t = $("onb-paste").value;
    if (!t.trim()) {
      $("onb-b3-error").textContent = "Collez d’abord votre note dans le cadre.";
      $("onb-b3-error").hidden = false;
      return;
    }
    var rows = IMP.parseList(t, { today: todayISO() });
    if (!rows.length) {
      $("onb-b3-error").textContent = "Aucun patient trouvé. Vérifiez qu’il y a un nom par patient.";
      $("onb-b3-error").hidden = false;
      return;
    }
    $("onb-b3-error").hidden = true;
    startReview(rows, "paste");
  });

  /* —— Fichier CSV (et .xlsx simple) lu sur le téléphone —— */
  function resetOnbFile() {
    onb.csv = null;
    $("onb-file-input").value = "";
    $("onb-file-name").textContent = "";
    $("onb-file-error").hidden = true;
    $("onb-map").hidden = true;
    $("onb-map").innerHTML = "";
    $("btn-onb-file-go").hidden = true;
  }
  $("btn-onb-file-pick").addEventListener("click", function () { $("onb-file-input").click(); });
  $("onb-file-input").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    if (!f) return;
    resetOnbFileKeepInput();
    $("onb-file-name").textContent = f.name;
    try {
      var buf = await f.arrayBuffer();
      var u8 = new Uint8Array(buf);
      var parsed;
      if (/\.xlsx$/i.test(f.name) || (u8[0] === 0x50 && u8[1] === 0x4b)) {
        var rowsX;
        try { rowsX = await IMP.readXlsx(buf); }
        catch (eX) { throw new Error("xlsx"); }
        var g = IMP.guessMapping(rowsX[0] || []);
        parsed = { rows: rowsX, header: g.header, map: g.map };
      } else {
        parsed = IMP.parseCsv(IMP.decodeBytes(buf));
      }
      if (!parsed.rows.length) throw new Error("vide");
      onb.csv = parsed;
      paintMapping();
    } catch (e) {
      $("onb-file-error").textContent = (e && e.message === "xlsx")
        ? "Ce fichier Excel n’a pas pu être lu sur ce téléphone. Dans Excel : Fichier → Enregistrer sous → CSV, puis importez le CSV."
        : "Fichier illisible. Utilisez un fichier CSV (séparateur ; ou ,) ou Excel .xlsx.";
      $("onb-file-error").hidden = false;
    }
  });
  function resetOnbFileKeepInput() {
    onb.csv = null;
    $("onb-file-error").hidden = true;
    $("onb-map").hidden = true;
    $("onb-map").innerHTML = "";
    $("btn-onb-file-go").hidden = true;
  }
  function paintMapping() {
    var wrap = $("onb-map");
    wrap.innerHTML = "";
    var c = onb.csv;
    if (!c.header) {
      var p0 = document.createElement("p");
      p0.className = "hint";
      p0.textContent = "Pas d’en-tête de colonnes reconnu : chaque ligne sera lue comme une note collée.";
      wrap.appendChild(p0);
    } else {
      var p1 = document.createElement("p");
      p1.className = "hint";
      p1.textContent = "Colonnes trouvées : vérifiez à quoi chacune correspond.";
      wrap.appendChild(p1);
      (c.rows[0] || []).forEach(function (h, i) {
        var row = document.createElement("div");
        row.className = "onb-map-row";
        var lab = document.createElement("span");
        lab.textContent = h || ("Colonne " + (i + 1));
        var sel = document.createElement("select");
        sel.setAttribute("data-col", String(i));
        IMP.FIELDS.concat([["remarques_col", "Dans les remarques"]]).forEach(function (fd) {
          var o = document.createElement("option");
          o.value = fd[0];
          o.textContent = fd[1];
          sel.appendChild(o);
        });
        sel.value = c.map[i] || "remarques_col";
        sel.addEventListener("change", function () { c.map[i] = sel.value; });
        row.appendChild(lab);
        row.appendChild(sel);
        wrap.appendChild(row);
      });
    }
    var n = Math.max(0, c.rows.length - (c.header ? 1 : 0));
    var p2 = document.createElement("p");
    p2.className = "hint";
    p2.textContent = n + " ligne" + (n > 1 ? "s" : "") + " dans le fichier.";
    wrap.appendChild(p2);
    wrap.hidden = false;
    $("btn-onb-file-go").hidden = false;
  }
  $("btn-onb-file-go").addEventListener("click", function () {
    if (!onb.csv) return;
    var rows = onb.csv.header ? IMP.rowsFromTable(onb.csv.rows, onb.csv.map, { today: todayISO() }) : IMP.rowsFromCsv(onb.csv, null, { today: todayISO() });
    if (!rows.length) {
      $("onb-file-error").textContent = "Aucun patient trouvé dans ce fichier.";
      $("onb-file-error").hidden = false;
      return;
    }
    startReview(rows, "file");
  });

  /* —— Revue et correction (rien n’est enregistré avant « Tout est bon ») —— */
  var WARN_TXT = {
    noname: "Nom manquant : complétez ou retirez ce patient.",
    nom: "Prénom et nom : vérifiez qu’ils ne sont pas inversés.",
    noaddr: "Adresse non trouvée.",
    cp: "Adresse sans code postal.",
    adresse: "Adresse à vérifier.",
    jours: "Jours non précisés : tous les jours par défaut.",
    date: "Une date n’a pas été comprise comme fin d’ordonnance (gardée dans les remarques)."
  };
  var WARN_FIELD = { noname: ["prenom", "nom"], nom: ["prenom", "nom"], noaddr: ["adresse"], cp: ["adresse"], adresse: ["adresse"], jours: ["jours"], date: ["remarques"] };
  function rowWarns(r) { return (r.warn || []).filter(function (w) { return WARN_TXT[w]; }); }

  function startReview(rows, source) {
    onb.source = source;
    onb.rows = rows.map(function (r) {
      r._on = true;
      r._dup = "";
      if (!r.jours) r.jours = [];
      return r;
    });
    paintReview();
    onbShowStep("b4");
  }
  function crText(c) { return c ? hmLabel(c.s) + "-" + hmLabel(c.e) : ""; }
  function timeToCr(s, e, imp) {
    if (s == null || s < 0) return null;
    s = Math.floor(s / CRENEAU_STEP) * CRENEAU_STEP;
    var en = e != null && e > s ? Math.ceil(e / CRENEAU_STEP) * CRENEAU_STEP : s + 30;
    return validCr({ s: minToHm(s), e: minToHm(Math.min(en, hmToMin(CRENEAU_CUSTOM.to))), imp: !!imp });
  }
  function parseCrText(t, imp) {
    var m = /(\d{1,2})\s*[h:]\s*(\d{2})?(?:\s*(?:-|à|a|–)\s*(\d{1,2})\s*[h:]?\s*(\d{2})?)?/i.exec(String(t || ""));
    if (!m) return null;
    var s = Number(m[1]) * 60 + Number(m[2] || 0);
    var e = m[3] ? Number(m[3]) * 60 + Number(m[4] || 0) : null;
    return timeToCr(s, e, imp);
  }
  function reviewSummary() {
    var on = onb.rows.filter(function (r) { return r._on; });
    var chk = on.filter(function (r) { return rowWarns(r).length; }).length;
    var n = on.length;
    var txt = n + " patient" + (n > 1 ? "s" : "") + " trouvé" + (n > 1 ? "s" : "");
    txt += chk ? ", " + chk + " à vérifier. Touchez un champ orange pour le corriger." : ". Tout semble bon : relisez puis validez.";
    $("onb-b4-sum").textContent = txt;
  }
  function paintReview() {
    var wrap = $("onb-review");
    wrap.innerHTML = "";
    var split = splitToursOn();
    onb.rows.forEach(function (r, idx) {
      var card = document.createElement("div");
      card.className = "onbr-row";
      card.setAttribute("data-i", String(idx));
      function syncCls() {
        card.classList.toggle("off", !r._on);
        card.classList.toggle("warn", r._on && rowWarns(r).length > 0);
      }
      var head = document.createElement("div");
      head.className = "onbr-row-head";
      var nm = document.createElement("strong");
      function paintName() { nm.textContent = (idx + 1) + ". " + (((r.prenom || "") + " " + (r.nom || "")).trim() || "Sans nom"); }
      paintName();
      var rm = document.createElement("button");
      rm.type = "button";
      rm.className = "imp-rm";
      function paintRm() { rm.textContent = r._on ? "Retirer ce patient" : "Remettre"; }
      paintRm();
      rm.addEventListener("click", function () { r._on = !r._on; paintRm(); syncCls(); reviewSummary(); });
      head.appendChild(nm);
      head.appendChild(rm);
      card.appendChild(head);
      var why = document.createElement("p");
      why.className = "imp-why";
      function paintWhy() {
        var ws = rowWarns(r).map(function (w) { return WARN_TXT[w]; });
        why.textContent = ws.join(" ");
        why.hidden = !ws.length;
        Array.prototype.forEach.call(card.querySelectorAll("[data-f]"), function (el) {
          var f = el.getAttribute("data-f");
          var bad = rowWarns(r).some(function (w) { return (WARN_FIELD[w] || []).indexOf(f) >= 0; });
          el.classList.toggle("f-warn", bad);
        });
        syncCls();
      }
      function clearWarn(field) {
        r.warn = (r.warn || []).filter(function (w) {
          if (field === "nom" || field === "prenom") {
            if (w === "nom") return false;
            if (w === "noname") return !(r.nom || r.prenom);
          }
          if (field === "adresse" && (w === "noaddr" || w === "cp" || w === "adresse")) return !r.adresse;
          if (field === "jours" && w === "jours") return false;
          if (field === "remarques" && w === "date") return false;
          return true;
        });
        paintWhy();
        reviewSummary();
      }
      function input(label, field, opts) {
        opts = opts || {};
        var box = document.createElement("div");
        var l = document.createElement("label");
        l.textContent = label;
        var el = document.createElement(opts.area ? "textarea" : "input");
        if (opts.type) el.type = opts.type;
        if (opts.max) el.maxLength = opts.max;
        el.value = r[field] || "";
        el.setAttribute("data-f", field);
        el.autocomplete = "off";
        el.addEventListener("input", function () {
          r[field] = el.value;
          if (field === "nom" || field === "prenom") paintName();
          clearWarn(field);
        });
        box.appendChild(l);
        box.appendChild(el);
        return box;
      }
      var two = document.createElement("div");
      two.className = "imp-two";
      two.appendChild(input("Prénom", "prenom", { max: 80 }));
      two.appendChild(input("Nom", "nom", { max: 80 }));
      card.appendChild(two);
      card.appendChild(input("Adresse", "adresse", { max: 200 }));
      card.appendChild(input("Téléphone", "tel", { type: "tel", max: 24 }));
      var lj = document.createElement("label");
      lj.textContent = "Jours (aucun touché = tous les jours)";
      card.appendChild(lj);
      var jw = document.createElement("div");
      jw.className = "jours";
      jw.setAttribute("data-f", "jours");
      function paintJ() {
        jw.innerHTML = "";
        JOUR_ORDER.forEach(function (d) {
          var on = r.jours.indexOf(d) >= 0;
          var b = document.createElement("button");
          b.type = "button";
          b.className = "jour-btn" + (on ? " on" : "");
          b.textContent = JOUR_LETTERS[d];
          b.setAttribute("aria-label", JOUR_NAMES[d]);
          b.setAttribute("aria-pressed", on ? "true" : "false");
          b.addEventListener("click", function () {
            var k = r.jours.indexOf(d);
            if (k >= 0) r.jours.splice(k, 1); else r.jours.push(d);
            if (r.jours.length === 7) r.jours = [];
            paintJ();
            clearWarn("jours");
          });
          jw.appendChild(b);
        });
      }
      paintJ();
      card.appendChild(jw);
      if (split) {
        var ls = document.createElement("label");
        ls.textContent = "Tournée";
        var sel = document.createElement("select");
        [["both", "Matin et soir"], ["am", "Matin"], ["pm", "Soir"]].forEach(function (o) {
          var op = document.createElement("option");
          op.value = o[0];
          op.textContent = o[1];
          sel.appendChild(op);
        });
        sel.value = r.tourSlot || "both";
        sel.setAttribute("data-f", "tourSlot");
        sel.addEventListener("change", function () { r.tourSlot = sel.value; });
        card.appendChild(ls);
        card.appendChild(sel);
      }
      var cr = r.creneaux || {};
      var two2 = document.createElement("div");
      two2.className = "imp-two";
      ["am", "pm"].forEach(function (h) {
        var box = document.createElement("div");
        var l = document.createElement("label");
        l.textContent = h === "am" ? "Heure matin" : "Heure après-midi";
        var el = document.createElement("input");
        el.value = crText(cr[h]);
        el.placeholder = h === "am" ? "8h-8h30" : "17h-17h30";
        el.setAttribute("data-f", "cr-" + h);
        el.addEventListener("change", function () {
          var imp = !!(r.creneaux && ((r.creneaux.am && r.creneaux.am.imp) || (r.creneaux.pm && r.creneaux.pm.imp)));
          var c = el.value.trim() ? parseCrText(el.value, imp) : null;
          if (el.value.trim() && !c) { toast("Heure non comprise (ex. 8h-8h30, entre 6h et 21h)."); el.value = crText(r.creneaux && r.creneaux[h]); return; }
          r.creneaux = r.creneaux || {};
          if (c) r.creneaux[h] = c; else delete r.creneaux[h];
          if (!r.creneaux.am && !r.creneaux.pm) r.creneaux = null;
          el.value = crText(c);
        });
        box.appendChild(l);
        box.appendChild(el);
        two2.appendChild(box);
      });
      card.appendChild(two2);
      var impL = document.createElement("label");
      impL.className = "onb-check";
      var impC = document.createElement("input");
      impC.type = "checkbox";
      impC.checked = !!((cr.am && cr.am.imp) || (cr.pm && cr.pm.imp));
      impC.addEventListener("change", function () {
        if (!r.creneaux) return;
        if (r.creneaux.am) r.creneaux.am.imp = impC.checked;
        if (r.creneaux.pm) r.creneaux.pm.imp = impC.checked;
      });
      impL.appendChild(impC);
      impL.appendChild(document.createTextNode(" Heure impérative"));
      card.appendChild(impL);
      var two3 = document.createElement("div");
      two3.className = "imp-two";
      two3.appendChild(input("Fin d’ordonnance", "ordoExp", { type: "date" }));
      two3.appendChild(input("Fin d’ordonnance 2", "ordoExp2", { type: "date" }));
      card.appendChild(two3);
      card.appendChild(input("Remarques", "remarques", { area: true, max: 400 }));
      if (r.famille && r.famille.length) {
        var pf = document.createElement("p");
        pf.className = "hint";
        pf.textContent = "Autres numéros : " + r.famille.map(function (f) { return (f.label ? f.label + " " : "") + f.tel; }).join(" · ");
        card.appendChild(pf);
      }
      card.appendChild(why);
      paintWhy();
      wrap.appendChild(card);
    });
    reviewSummary();
  }
  $("btn-onb-b4").addEventListener("click", function () {
    var on = onb.rows.filter(function (r) { return r._on; });
    if (!on.length) { toast("Aucun patient gardé."); return; }
    var noName = on.filter(function (r) { return !String(r.nom || "").trim() && !String(r.prenom || "").trim(); });
    if (noName.length) {
      toast(noName.length + " patient" + (noName.length > 1 ? "s" : "") + " sans nom : complétez ou retirez.");
      var idx = onb.rows.indexOf(noName[0]);
      var el = document.querySelector('#onb-review .onbr-row[data-i="' + idx + '"]');
      if (el) try { el.scrollIntoView({ block: "center" }); } catch (e) {}
      return;
    }
    on.forEach(function (r) { r.nom = String(r.nom || "").trim(); r.prenom = String(r.prenom || "").trim(); });
    IMP.findDuplicates(on, livingPatients());
    var dups = on.filter(function (r) { return r.dupOf || r.dupIn >= 0; });
    if (!dups.length) { saveImport(); return; }
    paintDups(on, dups);
    onbShowStep("b5");
  });
  function paintDups(on, dups) {
    var wrap = $("onb-dups");
    wrap.innerHTML = "";
    dups.forEach(function (r, k) {
      var card = document.createElement("div");
      card.className = "onbr-row warn";
      var t = document.createElement("strong");
      t.textContent = ((r.prenom || "") + " " + (r.nom || "")).trim();
      card.appendChild(t);
      var p = document.createElement("p");
      p.className = "hint";
      var ex = r.dupOf ? patientById(r.dupOf) : null;
      var opts;
      if (ex) {
        p.textContent = "Ressemble à « " + displayName(ex) + " »" + (ex.adresse ? " · " + ex.adresse : "") + ".";
        opts = [["keep", "Garder l’existant"], ["replace", "Remplacer"], ["create", "Créer quand même"]];
        if (!r._dup) r._dup = "keep";
      } else {
        p.textContent = "Déjà plus haut dans la note.";
        opts = [["skip", "Ne le garder qu’une fois"], ["create", "Créer quand même"]];
        if (!r._dup) r._dup = "skip";
      }
      card.appendChild(p);
      var box = document.createElement("div");
      box.className = "imp-dup-choices";
      opts.forEach(function (o) {
        var l = document.createElement("label");
        var rb = document.createElement("input");
        rb.type = "radio";
        rb.name = "dup-" + k;
        rb.value = o[0];
        rb.checked = r._dup === o[0];
        rb.addEventListener("change", function () { if (rb.checked) r._dup = o[0]; });
        l.appendChild(rb);
        l.appendChild(document.createTextNode(" " + o[1]));
        box.appendChild(l);
      });
      card.appendChild(box);
      wrap.appendChild(card);
    });
  }
  $("btn-onb-b5").addEventListener("click", saveImport);

  function cleanCreneaux(c) {
    if (!c) return undefined;
    var out = {};
    if (c.am) { var a = validCr(c.am); if (a) out.am = a; }
    if (c.pm) { var b = validCr(c.pm); if (b) out.pm = b; }
    return (out.am || out.pm) ? out : undefined;
  }
  function cleanIso(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : ""; }
  /* Même modèle que « + Patient » (champs minimaux). */
  function makePatientFromRow(r, now) {
    var o1 = cleanIso(r.ordoExp), o2 = cleanIso(r.ordoExp2);
    if (!o1 && o2) { o1 = o2; o2 = ""; }
    var jours = (r.jours || []).map(Number).filter(function (d) { return d >= 0 && d <= 6; });
    if (jours.length === 7) jours = [];
    var al = r.alerte && r.alerte.t ? { t: String(r.alerte.t).slice(0, 60), d: cleanIso(r.alerte.d) || todayISO() } : undefined;
    return {
      id: uid(),
      prenom: String(r.prenom || "").trim().slice(0, 80),
      nom: String(r.nom || "").trim().slice(0, 80),
      tel: String(r.tel || "").trim().slice(0, 24),
      medecin: String(r.medecin || "").trim().slice(0, 80),
      medecinTel: String(r.medecinTel || "").trim().slice(0, 24),
      famille: (r.famille || []).filter(function (f) { return f && f.tel; }).slice(0, MAX_FAMILLE).map(function (f) { return { label: String(f.label || "").slice(0, 40), tel: String(f.tel).slice(0, 24) }; }),
      jours: jours,
      adresse: String(r.adresse || "").trim().slice(0, 200),
      remarques: String(r.remarques || "").trim().slice(0, 400),
      ordoExp: o1,
      ordoCat: ordoCatOf(r.ordoCat) || undefined,
      ordoExp2: o2 || undefined,
      ordoCat2: ordoCatOf(r.ordoCat2) || undefined,
      creneaux: cleanCreneaux(r.creneaux),
      alerte: al,
      photos: [],
      tourSlot: splitToursOn() ? (r.tourSlot === "am" || r.tourSlot === "pm" ? r.tourSlot : "both") : "both",
      example: false,
      actif: r.actif !== false,
      updatedAt: now,
      lat: null,
      lng: null,
      geoQ: ""
    };
  }

  function ensureImports() { if (!Array.isArray(state.imports)) state.imports = []; }
  function saveImport() {
    var now = Date.now();
    var impId = uid();
    var ids = [], repl = [], prev = {};
    onb.rows.forEach(function (r) {
      if (!r._on) return;
      if (r._dup === "keep" || r._dup === "skip") return;
      if (r._dup === "replace" && r.dupOf) {
        var cur = patientById(r.dupOf);
        if (cur) {
          prev[cur.id] = JSON.parse(JSON.stringify(cur));
          var np = makePatientFromRow(r, now);
          ["prenom", "nom", "tel", "adresse", "jours", "remarques", "ordoExp", "tourSlot"].forEach(function (k) { cur[k] = np[k]; });
          if (np.ordoExp2) cur.ordoExp2 = np.ordoExp2; else delete cur.ordoExp2;
          if (np.ordoCat) cur.ordoCat = np.ordoCat; else delete cur.ordoCat;
          if (np.ordoCat2) cur.ordoCat2 = np.ordoCat2; else delete cur.ordoCat2;
          if (np.creneaux) cur.creneaux = np.creneaux; else delete cur.creneaux;
          if (np.famille.length) cur.famille = np.famille;
          if (np.medecin) cur.medecin = np.medecin;
          if (np.medecinTel) cur.medecinTel = np.medecinTel;
          if (normAddr(cur.adresse) !== cur.geoQ) { cur.lat = null; cur.lng = null; cur.geoQ = ""; }
          cur.example = false;
          cur.updatedAt = now;
          repl.push(cur.id);
          return;
        }
      }
      var p = makePatientFromRow(r, now);
      state.patients.push(p);
      ids.push(p.id);
    });
    if (!ids.length && !repl.length) { toast("Aucun patient à enregistrer."); return; }
    ensureImports();
    state.imports.push({ id: impId, at: now, by: localDisplayName() || "", src: onb.source || "", ids: ids, prev: prev, undone: 0 });
    state.imports = mergeImports(state.imports, []);
    render();
    persist(true);
    syncWatchToIdb();
    /* Placement sur la carte après l’enregistrement, comme pour « + Patient ». */
    ids.concat(repl).forEach(function (id) { queueGeocode(id); });
    var n = ids.length + repl.length;
    $("onb-b6-text").textContent = n + " patient" + (n > 1 ? "s sont" : " est") + " dans votre tournée." +
      (repl.length ? " Dont " + repl.length + " fiche" + (repl.length > 1 ? "s" : "") + " remplacée" + (repl.length > 1 ? "s" : "") + "." : "");
    onb.rows = [];
    $("onb-review").innerHTML = "";
    $("onb-dups").innerHTML = "";
    $("onb-paste").value = "";
    onb.hist = [];
    onbShowStep("b6", true);
  }
  $("btn-onb-b6").addEventListener("click", afterPathDone);

  function mergeImports(a, b) {
    var map = {};
    var cutoff = Date.now() - (IMPORT_UNDO_DAYS + 1) * 86400000;
    (a || []).concat(b || []).forEach(function (r) {
      if (!r || !r.id || !(r.at > cutoff)) return;
      var p = map[r.id];
      if (!p) { map[r.id] = r; return; }
      if ((r.undone || 0) > (p.undone || 0)) {
        var c = {};
        Object.keys(p).forEach(function (k) { c[k] = p[k]; });
        c.undone = r.undone;
        map[r.id] = c;
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (x, y) { return x.at - y.at; }).slice(-10);
  }

  /* 1.99.1 : bouton d’annulation d’import retiré à la demande ; state.imports reste synchronisé, inerte. */
  $("btn-menu").addEventListener("click", function () {
    if ($("menu-aide")) $("menu-aide").hidden = isKicked();
  });

  /* Carte « Ajouter mes patients » : nouveau cabinet, tant que la tournée est vide. */
  function renderOnbCard() {
    var el = $("onb-card");
    if (!el) return;
    var t = cabTopic();
    var on = !!t && lsGet(LS_ONB_CARD) === t && unlocked && !isKicked();
    if (on && livingPatients().length) { lsSet(LS_ONB_CARD, ""); on = false; }
    renderRecTodo();
    el.hidden = !(on && currentTab === "tournee");
    try { if (on) renderOnbChecks(); } catch (eC) {}
  }

  /* 1.99.25 : sur un téléphone sans cabinet, ni invitation, ni lien d’essai : l’accueil d’abord (« Démarrer l’essai de 14 jours »),
     les CGU s’affichent au toucher du bouton. Dans tous les autres cas, comme avant. */
  var bootMeta = loadMeta();
  var cabOpenOnce = takeCabOpenOnce();
  setTimeout(function () { linkTodoRetry().catch(function () {}); }, 800);
  if (cabOpenOnce && loadMeta2()) {
    unlockV2(String(cabOpenOnce.pin), loadMeta2()).then(function () {
      if (!unlocked) return;
      markNewCabinetOnboarding();
      lsSet(LS_REC_TODO, cabTopic());
      renderRecTodo();
    }).catch(function () {});
  } else if (!cguAccepted() && !loadMeta2() && !(bootMeta && bootMeta.pinHash) && !pendingInvite && !pendingTrialLink && !essaiOpenedByLink) {
    showScreen("screen-welcome");
  } else if (!cguAccepted()) {
    openCgu(false);
  } else {
    continueAfterCgu();
  }

  /* —— 1.99.54 : installation et prise en main guidées (maquettes validées par Fabien le 9 décembre 2026) ——
     Accueil en étapes (installer d’abord, sans empêcher de continuer dans le navigateur), choix « créer / invitation »,
     PIN et prénom avec code de secours, carte « Votre cabinet est prêt », invitation de 48 heures avec décompte,
     « Réinviter » en un geste, « Une erreur avec … ? », « Un souci ? », « Mes cabinets » avec « Renommer » et pastille. */
  var ONB_VAPP = true;
  function onbShow(id, on) { var e = $(id); if (e) e.hidden = !on; }
  function onbIsAndroid() { return /Android/i.test(navigator.userAgent || ""); }
  function invByCode(code) {
    var hit = null;
    ((state && state.invites) || []).forEach(function (x) { if (!hit && x && x.code === code) hit = x; });
    return hit;
  }
  function inviteEndAt(inv) {
    if (!inv) return 0;
    var t = inviteLinkAt(inv);
    return Number(inv.usedAt || inv.revokedAt || (t ? t + INV_LIVE_MS : 0)) || 0;
  }
  function isExpiredRecent(inv) {
    return !!inv && !inv.usedAt && !inv.revokedAt && isInviteExpired(inv) && (nowMs() - inviteEndAt(inv)) < 86400000;
  }
  function expiredRecentInvites() {
    return ((state && state.invites) || []).filter(function (x) {
      return x && x.code && !isLegacyInvite(x) && isExpiredRecent(x);
    }).sort(function (a, b) { return inviteEndAt(b) - inviteEndAt(a); });
  }
  function inviteLeftMs(inv) { return Math.min(INV_LIVE_MS, Math.max(0, inviteLinkAt(inv) + INV_LIVE_MS - nowMs())); } /* horloge en avance : jamais plus de 48 h */
  function inviteLeftLabel(inv) {
    var ms = inviteLeftMs(inv), m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
    if (m >= 60) return Math.floor(m / 60) + " h " + (m % 60 < 10 ? "0" : "") + (m % 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
  }
  function onbLi(ul, label, st, act) {
    var li = document.createElement("li");
    li.className = "onb-li is-" + st;
    var ic = document.createElement("span");
    ic.className = "onb-li-ic";
    ic.setAttribute("aria-hidden", "true");
    ic.textContent = st === "done" ? "✓" : st === "no" ? "×" : st === "cur" ? "•" : "";
    var tx = document.createElement("span");
    tx.className = "onb-li-tx";
    tx.textContent = label;
    li.appendChild(ic);
    li.appendChild(tx);
    if (act) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "linkish onb-li-act";
      b.textContent = act[0];
      b.addEventListener("click", act[1]);
      li.appendChild(b);
    }
    ul.appendChild(li);
    return li;
  }
  /* Suivi d’une invitation en attente : frise et barre du temps qui reste. */
  function onbInviteSteps(card, inv) {
    var ul = document.createElement("ul");
    ul.className = "onb-checks invite-steps";
    var sent = !!(inv.lastSentAt || inv.linkAt);
    onbLi(ul, sent ? "Invitation envoyée" : "Invitation prête, à envoyer", sent ? "done" : "cur");
    onbLi(ul, (inv.label || "La personne") + " l’ouvre et saisit le PIN", sent ? "cur" : "todo");
    if (ONB_VAPP && inv.role !== "assoc") onbLi(ul, "Vous validez son arrivée", "todo");
    card.appendChild(ul);
    var bar = document.createElement("div");
    bar.className = "invite-timer-bar";
    var sp = document.createElement("span");
    sp.setAttribute("data-inv-bar", inv.code);
    sp.style.width = Math.round(inviteLeftMs(inv) / INV_LIVE_MS * 100) + "%";
    bar.appendChild(sp);
    card.appendChild(bar);
  }
  /* Invitation expirée (48 heures) : place libérée, « Réinviter » en un geste. */
  function onbExpiredActs(card, inv) {
    var p = document.createElement("p");
    p.className = "invite-exp-text";
    p.textContent = (inv.label || "La personne") + " n’a pas utilisé l’invitation à temps. Rien n’est perdu : " + (ONB_VAPP && inv.role !== "assoc" ? "la place est libre et " : "") + "vous pouvez réinviter en un geste.";
    card.appendChild(p);
    if (!isAdmin() || isKicked()) return;
    var acts = document.createElement("div");
    acts.className = "invite-acts";
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-primary invite-reinvite";
    b.textContent = "Réinviter" + (inv.label ? " " + inv.label : "");
    b.addEventListener("click", function () { reinviteFrom(inv.code); });
    acts.appendChild(b);
    card.appendChild(acts);
  }
  function onbFocusInvite() {
    setTimeout(function () { try { var t = $("invite-timer"); if (t && !t.hidden) t.scrollIntoView({ block: "center" }); } catch (eS) {} }, 200);
  }
  async function reinviteFrom(code) {
    if (!isAdmin() || isKicked()) return;
    var inv = invByCode(code);
    if (!inv) return;
    var role = ONB_VAPP && inv.role === "assoc" ? "assoc" : "remp";
    if ($("invite-for")) $("invite-for").value = inv.label || "";
    if ($("invite-role")) $("invite-role").value = role;
    if (ONB_VAPP && role === "remp" && rempSeatsUsed() >= REMP_MAX) { await createInvite(); return; }
    if (!inv.usedAt && !inv.reinvAt && (!inv.revokedAt || inv.expAt)) { if (!inv.revokedAt) inv.revokedAt = Date.now(); inv.reinvAt = Date.now(); }
    await createInvite();
    onbFocusInvite();
  }
  async function reinviteName(name) {
    if (!isAdmin() || isKicked()) return;
    onbShow("modal-erreur", false);
    if ($("modal-staff") && $("modal-staff").hidden) openStaffModal(false);
    if ($("invite-for")) $("invite-for").value = String(name || "").slice(0, 24);
    if (ONB_VAPP && $("invite-role")) { var r = roleOf(name); $("invite-role").value = r && r.role === "assoc" ? "assoc" : "remp"; }
    await createInvite();
    onbFocusInvite();
  }
  /* Décompte de l’invitation qui vient d’être créée (fenêtre « Personnes du cabinet »). */
  function renderInviteTimer() {
    var box = $("invite-timer"), acts = $("invite-actions");
    if (!box) return;
    var inv = lastInviteCode ? invByCode(lastInviteCode) : null;
    var show = !!inv && !!acts && !acts.hidden;
    box.hidden = !show;
    onbShow("invite-pin-note", show);
    if (!show) { onbShow("btn-invite-cancel", false); return; }
    var txt = $("invite-timer-txt"), bar = $("invite-timer-bar"), hint = $("invite-timer-hint");
    var live = !inv.usedAt && !inv.revokedAt && !isInviteExpired(inv);
    box.classList.toggle("is-over", !live);
    onbShow("btn-invite-cancel", live && isAdmin() && !isKicked());
    if (live) {
      txt.textContent = "Valable encore " + inviteLeftLabel(inv);
      bar.style.width = Math.round(inviteLeftMs(inv) / INV_LIVE_MS * 100) + "%";
      hint.textContent = "Elle s’annule toute seule si " + (inv.label || "la personne") + " ne l’utilise pas à temps.";
      return;
    }
    bar.style.width = "0%";
    ["btn-invite-copy", "btn-invite-share", "btn-invite-whatsapp", "btn-invite-sms", "btn-invite-mail"].forEach(function (id) { if ($(id)) $(id).disabled = true; });
    if (inv.usedAt) { txt.textContent = "Invitation utilisée"; hint.textContent = "Elle ne peut plus servir."; }
    else if (inv.revokedAt && !inv.reinvAt && !inv.expAt) { txt.textContent = "Invitation annulée"; hint.textContent = "Le lien ne permet plus de rejoindre le cabinet."; }
    else { txt.textContent = "Annulée toute seule : 48 heures passées"; hint.textContent = "Touchez « Réinviter » dans l’historique des invitations, ci-dessous, pour en envoyer une nouvelle."; }
  }
  var onbInvSig = "", onbChkSig = "";
  function onbTick() {
    if (!unlocked || !state) return;
    try { expireStaleInvites(); } catch (eX) {} /* NOTE-LAETITIA */
    var oc = $("onb-card");
    if (oc && !oc.hidden) {
      var cs = [isStandalone(), !!localDisplayName(), !!(state.rec && state.rec.id), isAdmin()].join("|");
      if (cs !== onbChkSig) { onbChkSig = cs; renderOnbChecks(); }
    }
    var ms = $("modal-staff");
    if (!ms || ms.hidden) { onbInvSig = ""; return; }
    var sig = ((state && state.invites) || []).map(function (x) { return x ? x.code + (x.usedAt ? "u" : "") + (x.revokedAt ? "r" : "") + (isInviteExpired(x) ? "e" : "") + (x.linkAt || "") + (x.hidAt ? "h" : "") : ""; }).join(",");
    var need = !!onbInvSig && sig !== onbInvSig;
    onbInvSig = sig;
    Array.prototype.forEach.call(document.querySelectorAll("#invite-list [data-inv-code]"), function (el) {
      var inv = invByCode(el.getAttribute("data-inv-code"));
      if (!inv || inv.usedAt || inv.revokedAt || isInviteExpired(inv)) { need = true; return; }
      el.textContent = "En attente · " + inviteLeftLabel(inv);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#invite-list [data-inv-bar]"), function (el) {
      var inv = invByCode(el.getAttribute("data-inv-bar"));
      if (inv) el.style.width = Math.round(inviteLeftMs(inv) / INV_LIVE_MS * 100) + "%";
    });
    if (need) { try { renderInviteList(); } catch (eL) {} onbInvSig = sig; }
    renderInviteTimer();
    if ($("role-h-hint") && $("role-h")) $("role-h-hint").hidden = $("role-h").hidden;
  }
  setInterval(onbTick, 1000);
  if ($("btn-invite")) $("btn-invite").addEventListener("click", function () { setTimeout(renderInviteTimer, 50); });
  if ($("btn-invite-cancel")) $("btn-invite-cancel").addEventListener("click", function () {
    var code = lastInviteCode;
    if (!code) return;
    revokeInvite(code);
    onbShow("invite-preview", false);
    onbShow("invite-actions", false);
    renderInviteTimer();
  });

  /* Accueil : étape 1 « installer » (iPhone : 3 touches ; Android : bouton), puis « créer » ou « invitation ». */
  var installGatePending = "", installGateSkipped = false;
  function renderWelcomeOnb() {
    var sa = isStandalone(), ios = isIosDevice(), andr = onbIsAndroid();
    var di = typeof deferredInstall !== "undefined" && !!deferredInstall;
    var inst = !sa && (ios || andr || di);
    onbShow("onb-install", inst && !installGateSkipped);
    onbShow("onb-choices", !inst || installGateSkipped);
    onbShow("welcome-title", !inst || installGateSkipped);
    onbShow("onb-ios", ios);
    onbShow("onb-android", !ios);
    var step = $("onb-step-welcome");
    if (step) step.textContent = sa ? "Étape 2 sur 5 · Votre accès" : (inst ? "Étape 1 sur 5 · Installer" : "Étape 1 sur 5 · Votre accès");
    var spans = document.querySelectorAll("#onb-progress-welcome span");
    Array.prototype.forEach.call(spans, function (s, i) { s.className = i < (sa ? 2 : 1) ? "on" : ""; });
    var t = $("welcome-title"), l = $("welcome-lede");
    if (l && !l.getAttribute("data-orig")) l.setAttribute("data-orig", l.textContent);
    if (t) t.textContent = sa ? "Bien joué, vous êtes dans l’appli" : (inst ? "Que souhaitez-vous faire ?" : "Vydel");
    if (l) { l.textContent = sa ? "Que souhaitez-vous faire ?" : l.getAttribute("data-orig"); l.hidden = inst; }
  }
  if ($("btn-onb-installed")) $("btn-onb-installed").addEventListener("click", function () { onbShow("onb-installed-msg", true); });
  if ($("btn-onb-skip-install")) $("btn-onb-skip-install").addEventListener("click", function () { installGateSkipped = true; renderWelcomeOnb(); if (installGatePending === "essai") { installGatePending = ""; if (!cguAccepted()) { cguNext = "essai"; openCgu(false); } else essaiGo(); } });
  if ($("btn-onb-noway")) $("btn-onb-noway").addEventListener("click", function () { openSouci("install"); });
  if ($("btn-souci-welcome")) $("btn-souci-welcome").addEventListener("click", function () { openSouci(""); });

  /* PIN de création : étape 3 sur 5, « en personne, jamais par message ». */
  function onbPinSync() {
    var on = isCreatePinMode() && !unlocked;
    onbShow("pin-onb", on);
    onbShow("pin-onb-step", on);
    onbShow("pin-onb-note", on);
  }
  /* Prénom (nouveau cabinet) : étape 4 sur 5 et code de secours. */
  function onbNewCab() {
    try { var t = cabTopic(); return !!t && lsGet(LS_ONB_CARD) === t; } catch (e) { return false; }
  }
  function onbPrenomSync() {
    var on = !!prenomRequired && onbNewCab();
    onbShow("prenom-onb", on);
    if ($("prenom-title")) $("prenom-title").textContent = on ? "Comment vous appelez-vous ?" : "Mon prénom";
    onbShow("prenom-rec", on && !!secu && !(state && state.rec && state.rec.id));
  }
  if ($("btn-prenom-rec")) $("btn-prenom-rec").addEventListener("click", function () {
    savePrenom();
    if (localDisplayName() && $("modal-prenom") && $("modal-prenom").hidden) createRecoveryCode(true);
  });

  /* Carte « Votre cabinet est prêt » : étapes cochées. */
  function renderOnbChecks() {
    var ul = $("onb-checks");
    if (!ul) return;
    ul.innerHTML = "";
    var sa = isStandalone();
    onbLi(ul, sa ? "Vydel installée" : "Vydel à installer sur l’écran d’accueil", sa ? "done" : "todo", sa ? null : ["Comment ?", function () { openSouci("install"); }]);
    onbLi(ul, "PIN choisi", "done");
    var rec = !!(state && state.rec && state.rec.id);
    onbLi(ul, "Prénom et code de secours", localDisplayName() && rec ? "done" : "todo", !rec && secu ? ["Noter mon code", function () { createRecoveryCode(true); }] : null);
    onbLi(ul, ONB_VAPP ? "Ajouter un premier patient" : "Ajouter vos patients", "cur");
    onbShow("btn-onb-invite", isAdmin() && !isKicked());
  }
  if ($("btn-onb-invite")) $("btn-onb-invite").addEventListener("click", function () { openStaffModal(true); });
  if ($("btn-souci-card")) $("btn-souci-card").addEventListener("click", function () { openSouci(""); });
  if ($("btn-souci-menu")) $("btn-souci-menu").addEventListener("click", function () { if ($("modal-menu")) $("modal-menu").hidden = true; openSouci(""); });

  function onbAdminName() {
    var n = "";
    try { n = String(cabNameOf(state) || "").replace(/^Cabinet /, ""); } catch (e) { n = ""; }
    return n || "L’administrateur du cabinet";
  }
  /* Côté remplaçante : où elle en est, et quoi faire en cas d’erreur. */
  function onbRoleSync(g) {
    var on = g === "wait" || g === "no";
    var ul = $("role-steps");
    if (ul) {
      ul.innerHTML = "";
      ul.hidden = !on;
      if (on) {
        onbLi(ul, "Invitation reçue", "done");
        onbLi(ul, "PIN saisi", "done");
        onbLi(ul, onbAdminName() + (g === "no" ? " n’a pas validé votre accès" : " valide votre accès"), g === "no" ? "no" : "cur");
        onbLi(ul, "Vous voyez la tournée", "todo");
      }
    }
    onbShow("btn-role-wrong", on);
    onbShow("btn-role-help", !!g);
  }
  if ($("btn-role-wrong")) $("btn-role-wrong").addEventListener("click", function () {
    var me = localDisplayName() || "vous";
    askConfirm("J’ai choisi le mauvais rôle", "Rien n’est perdu. Seul " + onbAdminName() + " peut changer votre rôle : demandez-lui d’ouvrir Menu → Personnes du cabinet → « Une erreur avec " + me + " ? ». Vous n’avez rien à refaire de votre côté.", null);
  });
  if ($("btn-role-help")) $("btn-role-help").addEventListener("click", function () { openSouci(""); });

  /* « Une erreur avec … ? » : une action claire par situation. */
  function onbErrLink(parent, name) {
    if (!name || !isAdmin() || isKicked()) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "linkish onb-err-link";
    b.textContent = "Une erreur avec " + name + " ?";
    b.addEventListener("click", function () { openErrSheet(name); });
    parent.appendChild(b);
  }
  function onbOpt(box, title, sub, fn) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "onb-item";
    var s = document.createElement("strong"); s.textContent = title;
    var m = document.createElement("small"); m.textContent = sub;
    b.appendChild(s); b.appendChild(m);
    b.addEventListener("click", fn);
    box.appendChild(b);
    return b;
  }
  function openErrSheet(name) {
    if (!isAdmin() || isKicked()) return;
    var box = $("erreur-list");
    if (!box) return;
    box.innerHTML = "";
    if ($("erreur-title")) $("erreur-title").textContent = "Une erreur avec " + name + " ?";
    var close = function () { onbShow("modal-erreur", false); };
    var r = ONB_VAPP ? roleOf(name) : null;
    if (r && r.role === "remp" && r.st === "no") onbOpt(box, "Je l’ai refusée par erreur", "La remettre en attente de validation", function () {
      close();
      if (setRole(name, { st: "wait" })) toast(name + " est de nouveau en attente de validation.");
    });
    if (r && r.role === "remp") onbOpt(box, "Elle a choisi le mauvais rôle", "La passer associée", function () { close(); toAssoc(name); });
    else if (r && r.role === "assoc") onbOpt(box, "Elle a choisi le mauvais rôle", "La passer remplaçante", function () { close(); toRemp(name); });
    onbOpt(box, "Ce n’est pas la bonne personne", ONB_VAPP ? "La retirer : sa place est libérée" : "La retirer du cabinet", function () { close(); removePerson(name); });
    onbOpt(box, "Elle n’a pas reçu ou a perdu l’invitation", "Lui envoyer une nouvelle invitation", function () { reinviteName(name); });
    onbShow("modal-erreur", true);
  }
  if ($("btn-erreur-close")) $("btn-erreur-close").addEventListener("click", function () { onbShow("modal-erreur", false); });

  /* « Un souci ? » : les situations connues, la réponse en deux lignes. */
  function openSouci(open) {
    var box = $("souci-list");
    if (!box) return;
    box.innerHTML = "";
    var admin = unlocked && isAdmin() && !isKicked();
    var items = [
      ["install", "Je n’arrive pas à installer l’appli", "Pas à pas, iPhone ou Android",
        "iPhone : dans Safari, touchez Partager (le carré avec une flèche), puis « Sur l’écran d’accueil », puis « Ajouter ». Ensuite, ouvrez l’icône Vydel. Android : dans Chrome, menu ⋮ → « Installer l’appli ».",
        isStandalone() ? null : ["Installer l’appli", function () { tryInstallApp(); }]],
      ["invite", "Mon invitation ne marche pas", "Elle vaut 48 heures",
        "Une invitation vaut 48 heures après son envoi, une seule fois. Passé ce délai, elle s’annule toute seule : la personne qui invite touche « Réinviter » (Menu → Personnes du cabinet). Le PIN se donne en personne.", null],
      ["erreur", "J’ai fait une erreur avec une personne", "Corriger sans rien casser",
        admin ? "Ouvrez Personnes du cabinet, puis touchez « Une erreur avec … ? » sous la personne : une action claire pour chaque cas." : "Seul l’administrateur du cabinet peut corriger : demandez-lui d’ouvrir Menu → Personnes du cabinet → « Une erreur avec … ? ».",
        admin ? ["Ouvrir Personnes du cabinet", function () { onbShow("modal-souci", false); openStaffModal(false); }] : null],
      ["pin", "J’ai oublié mon PIN", "Utiliser le code de secours",
        "Sur l’écran du PIN, touchez « PIN oublié ? », puis tapez votre code de secours. Sans code de secours, l’administrateur du cabinet peut vous réinviter.", null],
      ["sav", "Écrire à Vydel", "Question SAV, sans information patient",
        unlocked ? "Votre question part depuis l’appli. N’écrivez aucune information sur un patient." : "Une fois dans l’appli : Menu → Question SAV. N’écrivez aucune information sur un patient.",
        unlocked ? ["Écrire", function () { onbShow("modal-souci", false); openFeedback(); }] : null]
    ];
    items.forEach(function (it) {
      var wrap = document.createElement("div");
      wrap.className = "onb-souci";
      wrap.setAttribute("data-souci", it[0]);
      var ans = document.createElement("div");
      ans.className = "onb-answer";
      ans.hidden = it[0] !== open;
      var p = document.createElement("p"); p.textContent = it[3]; ans.appendChild(p);
      if (it[4]) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "btn btn-primary"; b.textContent = it[4][0];
        b.addEventListener("click", it[4][1]);
        ans.appendChild(b);
      }
      onbOpt(wrap, it[1], it[2], function () { ans.hidden = !ans.hidden; });
      wrap.appendChild(ans);
      box.appendChild(wrap);
    });
    onbShow("modal-souci", true);
  }
  if ($("btn-souci-close")) $("btn-souci-close").addEventListener("click", function () { onbShow("modal-souci", false); });

  /* « Mes cabinets » : « Renommer » (sur ce téléphone) et pastille du cabinet ouvert. */
  var onbRenameId = "";
  function onbCabRow(btn, c) {
    var row = document.createElement("div");
    row.className = "choix-row";
    row.appendChild(btn);
    var r = document.createElement("button");
    r.type = "button";
    r.className = "choix-rename";
    r.textContent = "Renommer";
    r.setAttribute("aria-label", "Renommer " + cabLabel(c));
    r.addEventListener("click", function (ev) { ev.stopPropagation(); openCabRename(c.id); });
    row.appendChild(r);
    return row;
  }
  function openCabRename(id) {
    onbRenameId = id;
    var c = cabEntry(id) || { id: id };
    if ($("cab-rename-input")) $("cab-rename-input").value = cabLabel(c);
    onbShow("modal-cab-rename", true);
    setTimeout(function () { try { $("cab-rename-input").focus(); } catch (e) {} }, 80);
  }
  if ($("btn-cab-rename-ok")) $("btn-cab-rename-ok").addEventListener("click", function () {
    var v = String(($("cab-rename-input") && $("cab-rename-input").value) || "").replace(/\s+/g, " ").trim().slice(0, 28);
    updateCabEntry(onbRenameId, function (x) { if (v) x.nick = v; else delete x.nick; });
    onbShow("modal-cab-rename", false);
    renderCabList();
    renderCabPill();
    toast(v ? "Cabinet renommé : " + v + "." : "Nom d’origine remis.");
  });
  if ($("btn-cab-rename-no")) $("btn-cab-rename-no").addEventListener("click", function () { onbShow("modal-cab-rename", false); });
  function renderCabPill() {
    var p = $("cab-pill");
    if (!p) return;
    var on = !!unlocked && multiCab();
    p.hidden = !on;
    var head = document.querySelector("#screen-app .app-head");
    if (!on) { if (head) head.style.removeProperty("border-top"); return; }
    var c = cabEntry(CAB_BOUND) || { id: CAB_BOUND };
    var col = cabColor(c);
    if ($("cab-pill-name")) $("cab-pill-name").textContent = cabLabel(c);
    if ($("cab-pill-dot")) $("cab-pill-dot").style.background = col.c;
    p.style.borderColor = col.c;
    if (head) head.style.borderTop = "4px solid " + col.c;
  }
  if ($("cab-pill")) $("cab-pill").addEventListener("click", function () { changeCabinet(); });
})();
