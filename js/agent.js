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
    { q: "Où est l'Agent ?",
      a: "L'Agent est dans la barre du bas, tout à droite après Messages : touchez la seringue pour ouvrir l'aide au-dessus de la barre, touchez-la à nouveau (ou la croix) pour la fermer. Il ne flotte plus sur l'écran et ne se déplace plus : toujours au même endroit, facile à trouver au pouce." },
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
      ".tabbar{grid-template-columns:repeat(5,1fr)!important}" +
      "#btn-agent .agent-round{width:30px;height:30px;border-radius:50%;background:#fff;border:2px solid #2c7a73;display:flex;align-items:center;justify-content:center;overflow:hidden;flex:none}" +
      "#btn-agent .agent-svg{width:17px;height:21px}" +
      "#btn-agent .tab-lab{color:#1f5c56;font-weight:800}" +
      ".agent-svg{width:40px;height:50px;flex:none}.agent-svg-lg{width:46px;height:57px}" +
      ".agent-panel{position:fixed;left:10px;right:10px;bottom:calc(66px + env(safe-area-inset-bottom,0px));z-index:86;max-height:min(72vh,640px);overflow:auto;background:#fff;border-radius:26px;box-shadow:0 12px 28px rgba(44,122,115,.25);padding:16px}" +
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
  var btn = document.getElementById("btn-agent") || el('<button type="button" id="btn-agent" class="agent-tab" aria-haspopup="dialog" aria-expanded="false" aria-label="Agent Vydel, aide par écrit"></button>');
  btn.className = "agent-tab";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-label", "Agent Vydel, aide par écrit");
  btn.title = "Agent Vydel, aide par écrit";
  btn.innerHTML = '<span class="agent-round" aria-hidden="true">' + seringue() + '</span><span class="tab-lab">Agent</span>';

  var panel = el('<div id="agent-panel" class="agent-panel" role="dialog" aria-label="Agent Vydel" hidden>' +
    '<div class="agent-head">' + seringue("agent-svg-lg") +
    '<div><h2>Agent Vydel</h2><p>Aide par écrit, sans données patients</p></div>' +
    '<button type="button" class="agent-x" aria-label="Fermer l\'aide">×</button></div>' +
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
  /* --- Agent dans la barre du bas (1.99.89-app) ---
     Plus de bulle flottante ni déplaçable : le bouton est le 5e
     onglet, tout à droite. Tap = ouvrir/fermer la même aide
     au-dessus de la barre. Ancienne position mémorisée de la
     bulle nettoyée sur cet appareil. */
  try { localStorage.removeItem("vydel-agent-pos-v1"); } catch (e) {}
  btn.addEventListener("click", function () {
    setPanel(panel.hidden);
  });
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
      var bar = document.getElementById("tabbar");
      if (bar && btn.parentNode !== bar) bar.appendChild(btn);
      else if (!bar && !btn.isConnected) document.body.appendChild(btn);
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
