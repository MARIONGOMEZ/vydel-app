/* Vydel — Agent niveau 1 (1.99.67).
   Aide par écrit avec réponses préparées dans l'appli, et dictée de
   transmission sur le téléphone. Aucune donnée patient n'est lue par
   l'aide, aucun appel externe pour l'aide, aucun coût par question. La dictée utilise la reconnaissance vocale du navigateur : selon l'appareil, l'audio peut être traité par le fournisseur du navigateur, hors de Vydel. Elle écrit
   dans le champ existant : relecture, correction, puis Envoyer comme
   avant (envoi et chiffrement inchangés). Fichier séparé : si l'agent
   a un souci, le reste de Vydel continue. */
(function () {
  "use strict";
  /* 1.99.67 : ne pas poser le verrou avant le succès. Sur un téléphone,
     la version affichée était à jour mais aucun bouton n'apparaissait :
     cache partiel ou erreur silencieuse ne doivent plus condamner
     l'agent. ensure() ci-dessous réinjecte jusqu'à réussite. */
  if (window.__vydelAgentReady && document.getElementById("btn-agent")) return;

  var FAQ = [
    { q: "Comment inviter un remplaçant ?",
      a: "L'administratrice du cabinet crée l'invitation depuis « Personnes du cabinet ». Elle est à usage unique et valable 10 minutes : si elle n'est pas utilisée à temps, il faut en réémettre une. Le remplaçant saisit l'invitation dans Vydel, puis attend la validation de l'administratrice." },
    { q: "Créer une alerte",
      a: "Ouvrez la fiche du patient, puis l'alerte : écrivez une phrase courte, choisissez Aujourd'hui, Demain ou une autre date, et enregistrez. L'alerte reste visible tous les jours jusqu'à son retrait, par n'importe quel membre du cabinet." },
    { q: "Une ordonnance se termine",
      a: "Le bouton 📄 de la tournée ouvre l'écran Ordonnances, trié par urgence : expirées, à renouveler sous 7 jours, bientôt (8 à 14 jours), sans date de fin, manquantes, à jour. « Voir » affiche la photo, « Fiche › » ouvre l'onglet Ordo du patient." },
    { q: "Dicter une transmission",
      a: "En transmission rapide, sur la carte du patient, touchez « 🎤 Dicter transmission », parlez, puis relisez et corrigez le texte avant de toucher Envoyer. Rien ne part tout seul dans le cabinet. Attention : la reconnaissance vocale est celle du navigateur ou du téléphone ; selon l’appareil, l’audio dicté peut être traité par ce fournisseur, hors de Vydel. Pour une information très sensible, tapez au clavier. Si la dictée directe est bloquée sur votre iPhone, le bouton place le curseur dans le champ : utilisez alors le micro du clavier." },
    { q: "Ajouter un patient",
      a: "Sur la Tournée, touchez le bouton rond « + » en bas à droite, puis renseignez prénom, nom et jours de passage. L'ordre de la tournée suit les heures : pour déplacer un patient, changez l'heure dans sa fiche." },
    { q: "Rejoindre le cabinet sur un 2e téléphone",
      a: "Choisissez « Déjà membre de ce cabinet » : ce n'est ni Associé (payant) ni Remplaçant. Il vous faudra une invitation créée par l'administratrice, à utiliser dans les 10 minutes." },
    { q: "L'appli est-elle à jour ?",
      a: "La mise à jour s'applique automatiquement pour tout le cabinet, sans manipulation sur les téléphones. La version affichée est dans le menu. Ne videz jamais les données du site : cela effacerait le cabinet et le PIN sur ce téléphone." },
    { q: "Déplacer la bulle Agent",
      a: "Touchez la bulle sans la faire glisser pour ouvrir l'aide. Pour la déplacer, posez le doigt dessus et faites-la glisser où vous voulez, puis relâchez : elle reste à cet endroit sur ce téléphone, même après fermeture de Vydel. Pour la remettre à sa place d'origine (en bas à droite, au-dessus du bouton +), ouvrez l'aide et touchez « Remettre la bulle à sa place »." },
    { q: "Que voit l'agent ?",
      a: "L’aide ne lit rien de vos patients : au niveau 1, elle répond avec des textes préparés dans l’appli. La dictée, elle, utilise la reconnaissance vocale du navigateur ou du téléphone : selon l’appareil, l’audio dicté peut être traité par ce fournisseur, hors de Vydel. Le texte dicté n’est envoyé au cabinet que si vous touchez Envoyer." }
  ];

  function seringue(cls) {
    /* Seringue redessinée d'après l'image validée par Fabien :
       verticale, grosse et ronde, contour turquoise épais, liquide
       bleu, grands yeux brillants, joues roses, sourire. */
    return '<svg class="agent-svg ' + (cls || "") + '" viewBox="0 0 100 124" aria-hidden="true" focusable="false">' +
      /* aiguille courte */
      '<rect x="46" y="108" width="8" height="14" rx="4" fill="#cfd8dc" stroke="#90a4ae" stroke-width="2.5"/>' +
      /* embout */
      '<path d="M38 96h24l-3 14a6 6 0 0 1-6 5h-6a6 6 0 0 1-6-5z" fill="#29b6d8" stroke="#0e9bbd" stroke-width="4" stroke-linejoin="round"/>' +
      /* corps gros et rond */
      '<path d="M28 34h44v52a16 16 0 0 1-16 16h-12a16 16 0 0 1-16-16z" fill="#fff" stroke="#0e9bbd" stroke-width="5" stroke-linejoin="round"/>' +
      /* liquide bleu (bas du corps) */
      '<path d="M31.5 58h37v28a12.5 12.5 0 0 1-12.5 12.5h-12A12.5 12.5 0 0 1 31.5 86z" fill="#29b6d8"/>' +
      /* reflet */
      '<rect x="35" y="40" width="6" height="52" rx="3" fill="#bdeef7" opacity=".85"/>' +
      /* graduations */
      '<path d="M58 74h8M60 82h6M60 90h6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>' +
      /* collerette large */
      '<rect x="16" y="24" width="68" height="13" rx="6.5" fill="#fff" stroke="#0e9bbd" stroke-width="5"/>' +
      /* tige du piston */
      '<rect x="41" y="12" width="18" height="14" fill="#fff" stroke="#0e9bbd" stroke-width="4"/>' +
      /* poussoir ovale turquoise */
      '<rect x="30" y="2" width="40" height="13" rx="6.5" fill="#29b6d8" stroke="#0e9bbd" stroke-width="4"/>' +
      '<rect x="36" y="5.5" width="20" height="4" rx="2" fill="#8fe3f2"/>' +
      /* grands yeux brillants */
      '<g class="agent-eye"><circle cx="41" cy="60" r="8" fill="#fff"/><circle cx="41" cy="60" r="6.2" fill="#263238"/><path d="M38.5 55.5l1.2 2.6 2.6 1.2-2.6 1.2-1.2 2.6-1.2-2.6-2.6-1.2 2.6-1.2z" fill="#fff"/></g>' +
      '<g class="agent-eye"><circle cx="59" cy="60" r="8" fill="#fff"/><circle cx="59" cy="60" r="6.2" fill="#263238"/><path d="M56.5 55.5l1.2 2.6 2.6 1.2-2.6 1.2-1.2 2.6-1.2-2.6-2.6-1.2 2.6-1.2z" fill="#fff"/></g>' +
      /* joues roses + sourire */
      '<ellipse cx="34" cy="70" rx="4.5" ry="3" fill="#f8a5b8"/>' +
      '<ellipse cx="66" cy="70" rx="4.5" ry="3" fill="#f8a5b8"/>' +
      '<path class="agent-smile" d="M44 69 Q50 75.5 56 69" fill="none" stroke="#263238" stroke-width="3.2" stroke-linecap="round"/></svg>';
  }

  function el(html) {
    var d = document.createElement("div");
    d.innerHTML = html;
    return d.firstElementChild;
  }

  /* Styles critiques embarqués : même si css/app.css vient d'un ancien
     cache, le bouton reste fixe, visible et au-dessus des onglets. */
  function injectCss() {
    if (document.getElementById("agent-inline-css")) return;
    var st = document.createElement("style");
    st.id = "agent-inline-css";
    st.textContent =
      ".agent-btn{position:fixed!important;right:16px;bottom:calc(132px + env(safe-area-inset-bottom,0px));z-index:46;width:74px;height:74px;border-radius:50%;background:#fff;border:2px solid #2c7a73;box-shadow:0 12px 28px rgba(44,122,115,.25);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;font:inherit;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}" +
      ".agent-btn.agent-dragging{animation:none!important;transform:scale(1.06);box-shadow:0 18px 36px rgba(44,122,115,.38)}" +
      ".agent-reset{display:block;width:100%;background:#2c7a73;border:2px solid #2c7a73;color:#fff;border-radius:16px;min-height:56px;padding:12px 14px;font:inherit;font-size:16px;font-weight:800;cursor:pointer;margin:0 0 12px;box-shadow:0 8px 20px rgba(44,122,115,.28)}" +
      ".agent-btn span{font-size:11px;font-weight:800;color:#1f5c56;line-height:1}" +
      ".agent-svg{width:40px;height:50px;flex:none}.agent-svg-lg{width:46px;height:57px}" +
      ".agent-panel{position:fixed;left:10px;right:10px;bottom:calc(62px + env(safe-area-inset-bottom,0px));z-index:86;max-height:min(72vh,640px);overflow:auto;background:#fff;border-radius:26px;box-shadow:0 12px 28px rgba(44,122,115,.25);padding:16px}" +
      ".agent-panel[hidden]{display:none!important}" +
      ".agent-dicter-wrap{display:inline-flex!important;flex-wrap:wrap;align-items:center;gap:8px}" +
      ".agent-dicter{background:#fff;border:2px solid #2c7a73;color:#1f5c56;border-radius:16px;min-height:48px;padding:10px 14px;font-weight:800;cursor:pointer}" +
      ".agent-dicter.agent-listening{background:#fdecec;border-color:#a33b3b;color:#a33b3b}";
    (document.head || document.documentElement).appendChild(st);
  }
  injectCss();

  /* --- Bouton Agent + panneau d'aide ---
     Le bouton existe déjà en statique dans index.html (visible même si
     ce script tarde) ; on l'adopte et on y met la vraie seringue. */
  var btn = document.getElementById("btn-agent") || el('<button type="button" id="btn-agent" class="agent-btn" aria-haspopup="dialog" aria-expanded="false" aria-label="Agent Vydel, aide par écrit"></button>');
  btn.className = "agent-btn";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-label", "Agent Vydel, aide par écrit. Touchez pour ouvrir, faites glisser pour déplacer la bulle.");
  btn.title = "Touchez pour ouvrir · glissez pour déplacer";
  btn.innerHTML = seringue() + '<span>Agent</span>';

  var panel = el('<div id="agent-panel" class="agent-panel" role="dialog" aria-label="Agent Vydel" hidden>' +
    '<div class="agent-head">' + seringue("agent-svg-lg") +
    '<div><h2>Agent Vydel</h2><p>Aide par écrit, sans données patients</p></div>' +
    '<button type="button" class="agent-x" aria-label="Fermer l\'aide">×</button></div>' +
    '<button type="button" class="agent-reset">Remettre la bulle à sa place</button>' +
    '<div class="agent-qs"></div>' +
    '<div class="agent-answer" aria-live="polite" hidden></div>' +
    '<p class="agent-safe">Aucune donnée patient ne sort du téléphone au niveau 1.</p></div>');

  var qs = panel.querySelector(".agent-qs");
  var answer = panel.querySelector(".agent-answer");
  FAQ.forEach(function (item) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "agent-q";
    b.textContent = item.q;
    b.addEventListener("click", function () {
      answer.hidden = false;
      answer.innerHTML = "";
      var strong = document.createElement("strong");
      strong.textContent = item.q.replace(/\s*\?$/, "") + " : ";
      answer.appendChild(strong);
      answer.appendChild(document.createTextNode(item.a));
      panel.classList.remove("agent-happy");
      void panel.offsetWidth;
      panel.classList.add("agent-happy");
      /* Android (Marion) : la réponse est sous les questions, il fallait
         descendre à la main pour la lire. Défilement automatique fluide
         du panneau jusqu'à la réponse, visible immédiatement. */
      requestAnimationFrame(function () {
        try {
          panel.scrollTo({ top: Math.max(0, answer.offsetTop - 12), behavior: "smooth" });
        } catch (e) {
          panel.scrollTop = Math.max(0, answer.offsetTop - 12);
        }
        setTimeout(function () {
          try { answer.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e2) {}
        }, 60);
      });
    });
    qs.appendChild(b);
  });

  function setPanel(open) {
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.classList.toggle("agent-open", open);
  }
  /* --- Bulle déplaçable (demande Fabien/Marion) ---
     Tap court = ouvrir/fermer l'aide (inchangé). Glisser = déplacer
     sans ouvrir, pour ne plus gêner transmission rapide / galerie.
     Position mémorisée sur CET appareil seulement (localStorage,
     jamais synchronisée, aucune donnée patient), en fractions de
     l'écran pour rester valable après rotation. Bornée à l'écran.
     Par défaut : bas à droite, au-dessus du « + » créer patient. */
  var POS_KEY = "vydel-agent-pos-v1";
  var suppressClickUntil = 0;
  function clampPos(left, top) {
    var w = btn.offsetWidth || 74, h = btn.offsetHeight || 74;
    var maxL = Math.max(6, window.innerWidth - w - 6);
    var maxT = Math.max(6, window.innerHeight - h - 6);
    return { left: Math.min(Math.max(6, left), maxL), top: Math.min(Math.max(6, top), maxT), maxL: maxL, maxT: maxT };
  }
  function placeAt(left, top) {
    var c = clampPos(left, top);
    btn.style.left = c.left + "px";
    btn.style.top = c.top + "px";
    btn.style.right = "auto";
    btn.style.bottom = "auto";
    return c;
  }
  function savePos() {
    try {
      var r = btn.getBoundingClientRect();
      var c = clampPos(r.left, r.top);
      localStorage.setItem(POS_KEY, JSON.stringify({
        rx: c.maxL > 6 ? (c.left - 6) / (c.maxL - 6) : 1,
        ry: c.maxT > 6 ? (c.top - 6) / (c.maxT - 6) : 1
      }));
    } catch (e) {}
  }
  function applySavedPos() {
    try {
      var raw = localStorage.getItem(POS_KEY);
      if (!raw) return;
      var pos = JSON.parse(raw);
      if (typeof pos.rx !== "number" || typeof pos.ry !== "number") return;
      var w = btn.offsetWidth || 74, h = btn.offsetHeight || 74;
      var maxL = Math.max(6, window.innerWidth - w - 6);
      var maxT = Math.max(6, window.innerHeight - h - 6);
      placeAt(6 + Math.min(1, Math.max(0, pos.rx)) * (maxL - 6),
              6 + Math.min(1, Math.max(0, pos.ry)) * (maxT - 6));
    } catch (e) {}
  }
  function resetPos() {
    try { localStorage.removeItem(POS_KEY); } catch (e) {}
    btn.style.left = ""; btn.style.top = "";
    btn.style.right = ""; btn.style.bottom = "";
  }
  var drag = null;
  btn.addEventListener("pointerdown", function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    var r = btn.getBoundingClientRect();
    drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY,
             left: r.left, top: r.top, moved: false };
    try { btn.setPointerCapture(e.pointerId); } catch (err) {}
  });
  btn.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    if (!drag.moved) { drag.moved = true; btn.classList.add("agent-dragging"); }
    e.preventDefault();
    placeAt(drag.left + dx, drag.top + dy);
  });
  function endDrag(e) {
    if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    var moved = drag.moved;
    drag = null;
    btn.classList.remove("agent-dragging");
    if (moved) {
      savePos();
      suppressClickUntil = Date.now() + 400;
      e.preventDefault();
    }
  }
  btn.addEventListener("pointerup", endDrag);
  btn.addEventListener("pointercancel", endDrag);
  btn.addEventListener("click", function (e) {
    if (Date.now() < suppressClickUntil) { e.preventDefault(); e.stopPropagation(); return; }
    setPanel(panel.hidden);
  });
  /* Pas de double-toucher : sur téléphone, les deux taps ouvraient/
     fermaient l'aide avant dblclick. Remise en place par le gros
     bouton vert en haut de l'aide, fiable en un toucher. */
  panel.querySelector(".agent-reset").addEventListener("click", function () {
    resetPos();
    setPanel(false);
  });
  window.addEventListener("resize", applySavedPos);
  window.addEventListener("orientationchange", function () { setTimeout(applySavedPos, 80); });
  applySavedPos();
  panel.querySelector(".agent-x").addEventListener("click", function () { setPanel(false); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !panel.hidden) setPanel(false);
  });

  /* --- Dictée de transmission --- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var reco = null, recoTarget = null, recoBtn = null, recoStatus = null;

  function setStatus(status, text) {
    if (!status) return;
    status.textContent = text || "";
    status.hidden = !text;
  }
  function stopReco() {
    if (reco) { try { reco.stop(); } catch (e) {} }
  }
  function endReco() {
    if (recoBtn) {
      recoBtn.classList.remove("agent-listening");
      recoBtn.textContent = "🎤 Dicter transmission";
    }
    document.body.classList.remove("agent-is-listening");
    reco = null; recoTarget = null; recoBtn = null; recoStatus = null;
  }
  function fallbackKeyboard(target, status) {
    target.focus();
    var len = target.value.length;
    try { target.setSelectionRange(len, len); } catch (e) {}
    setStatus(status, "Dictée directe indisponible ici : touchez le micro du clavier (reconnaissance du téléphone, possiblement traitée par son fournisseur), parlez, puis relisez avant Envoyer.");
  }
  function appendText(target, text) {
    text = (text || "").trim();
    if (!text) return;
    var max = target.maxLength > 0 ? target.maxLength : 100000;
    var sep = target.value && !/\s$/.test(target.value) ? " " : "";
    target.value = (target.value + sep + text).slice(0, max);
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function dicter(target, button, status) {
    if (reco) { stopReco(); return; }
    if (!SR) { fallbackKeyboard(target, status); return; }
    var r;
    try { r = new SR(); } catch (e) { fallbackKeyboard(target, status); return; }
    reco = r; recoTarget = target; recoBtn = button; recoStatus = status;
    r.lang = "fr-FR";
    r.interimResults = true;
    r.continuous = false;
    button.classList.add("agent-listening");
    button.textContent = "⏹ Arrêter la dictée";
    document.body.classList.add("agent-is-listening");
    setStatus(status, "● J'écoute… reconnaissance du navigateur (l’audio peut être traité par son fournisseur). Relisez avant Envoyer.");
    r.onresult = function (ev) {
      var finalText = "", interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript;
        else interim += ev.results[i][0].transcript;
      }
      if (finalText) appendText(target, finalText);
      if (interim) setStatus(status, "● J'écoute… " + interim);
    };
    r.onerror = function () {
      var t = recoTarget, s = recoStatus;
      endReco();
      if (t) fallbackKeyboard(t, s);
    };
    r.onend = function () {
      var s = recoStatus;
      endReco();
      setStatus(s, "Relisez et corrigez si besoin, puis touchez Envoyer. Rien n'est envoyé tout seul.");
    };
    try { r.start(); } catch (e) {
      endReco();
      fallbackKeyboard(target, status);
    }
  }

  function addDicter(targetId, anchorSelector, beforeSelector) {
    var target = document.getElementById(targetId);
    if (!target) return;
    var existing = document.getElementById("btn-dicter-" + targetId);
    if (existing) {
      /* Bouton statique de index.html : le brancher une seule fois. */
      if (!existing.dataset.agentBound) {
        existing.dataset.agentBound = "1";
        var st0 = existing.parentNode ? existing.parentNode.querySelector(".agent-dicter-status") : null;
        existing.addEventListener("click", function () { dicter(target, existing, st0); });
      }
      return;
    }
    var wrap = el('<span class="agent-dicter-wrap">' +
      '<button type="button" class="btn agent-dicter" id="btn-dicter-' + targetId + '">🎤 Dicter transmission</button>' +
      '<span class="agent-dicter-status hint" role="status" hidden></span></span>');
    var button = wrap.querySelector("button");
    button.dataset.agentBound = "1";
    var status = wrap.querySelector(".agent-dicter-status");
    button.addEventListener("click", function () { dicter(target, button, status); });
    var anchor = anchorSelector ? document.querySelector(anchorSelector) : null;
    var before = beforeSelector ? document.querySelector(beforeSelector) : null;
    if (anchor && before && before.parentNode === anchor) anchor.insertBefore(wrap, before);
    else if (anchor) anchor.appendChild(wrap);
    else target.insertAdjacentElement("afterend", wrap);
  }

  function ensure() {
    try {
      if (!document.body) return false;
      injectCss();
      if (!btn.isConnected) document.body.appendChild(btn);
      if (!panel.isConnected) document.body.appendChild(panel);
      addDicter("tx-rapide-text", "#modal-tx-rapide .sheet", "#modal-tx-rapide .row-btns");
      window.__vydelAgentReady = !!document.getElementById("btn-agent") &&
        !!document.getElementById("btn-dicter-tx-rapide-text");
      return window.__vydelAgentReady;
    } catch (e) {
      try { console.warn("[Vydel agent] injection à réessayer", e); } catch (e2) {}
      return false;
    }
  }
  window.__vydelAgentEnsure = ensure;
  ensure();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensure);
  window.addEventListener("load", ensure);
  window.addEventListener("pageshow", ensure);
  window.addEventListener("focus", ensure);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") ensure();
  });
  /* Réessais bornés : couvre DOM tardif, cache partiel, re-rendu de
     l'écran Transmissions. Idempotent, aucun doublon. */
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (ensure() && tries > 5) clearInterval(timer);
    if (tries >= 30) clearInterval(timer);
  }, 1000);
  try {
    var moTimer = null;
    new MutationObserver(function () {
      if (document.getElementById("btn-agent") &&
          document.getElementById("btn-dicter-tx-rapide-text")) return;
      clearTimeout(moTimer);
      moTimer = setTimeout(ensure, 250);
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
})();
