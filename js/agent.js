/* Vydel — Agent niveau 1 (1.99.66).
   Aide par écrit avec réponses préparées dans l'appli, et dictée de
   transmission sur le téléphone. Aucune donnée patient n'est lue par
   l'aide, aucun appel externe, aucun coût par question. La dictée écrit
   dans le champ existant : relecture, correction, puis Envoyer comme
   avant (envoi et chiffrement inchangés). Fichier séparé : si l'agent
   a un souci, le reste de Vydel continue. */
(function () {
  "use strict";
  if (window.__vydelAgent) return;
  window.__vydelAgent = true;

  var FAQ = [
    { q: "Comment inviter un remplaçant ?",
      a: "L'administratrice du cabinet crée l'invitation depuis « Personnes du cabinet ». Elle est à usage unique et valable 10 minutes : si elle n'est pas utilisée à temps, il faut en réémettre une. Le remplaçant saisit l'invitation dans Vydel, puis attend la validation de l'administratrice." },
    { q: "Créer une alerte",
      a: "Ouvrez la fiche du patient, puis l'alerte : écrivez une phrase courte, choisissez Aujourd'hui, Demain ou une autre date, et enregistrez. L'alerte reste visible tous les jours jusqu'à son retrait, par n'importe quel membre du cabinet." },
    { q: "Une ordonnance se termine",
      a: "Le bouton 📄 de la tournée ouvre l'écran Ordonnances, trié par urgence : expirées, à renouveler sous 7 jours, bientôt (8 à 14 jours), sans date de fin, manquantes, à jour. « Voir » affiche la photo, « Fiche › » ouvre l'onglet Ordo du patient." },
    { q: "Dicter une transmission",
      a: "Dans Transmissions ou en transmission rapide, touchez « 🎤 Dicter transmission », parlez, puis relisez et corrigez le texte avant de toucher Envoyer. Rien ne part tout seul. Si la dictée directe est bloquée sur votre iPhone, le bouton place le curseur dans le champ : utilisez alors le micro du clavier." },
    { q: "Ajouter un patient",
      a: "Sur la Tournée, touchez le bouton rond « + » en bas à droite, puis renseignez prénom, nom et jours de passage. L'ordre de la tournée suit les heures : pour déplacer un patient, changez l'heure dans sa fiche." },
    { q: "Rejoindre le cabinet sur un 2e téléphone",
      a: "Choisissez « Déjà membre de ce cabinet » : ce n'est ni Associé (payant) ni Remplaçant. Il vous faudra une invitation créée par l'administratrice, à utiliser dans les 10 minutes." },
    { q: "L'appli est-elle à jour ?",
      a: "La mise à jour s'applique automatiquement pour tout le cabinet, sans manipulation sur les téléphones. La version affichée est dans le menu. Ne videz jamais les données du site : cela effacerait le cabinet et le PIN sur ce téléphone." },
    { q: "Que voit l'agent ?",
      a: "Rien de vos patients. Au niveau 1, l'aide répond avec des textes préparés dans l'appli et la dictée reste sur votre téléphone. Aucune donnée patient ne sort du téléphone pour l'agent." }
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

  /* --- Bouton Agent + panneau d'aide --- */
  var btn = el('<button type="button" id="btn-agent" class="agent-btn" aria-haspopup="dialog" aria-expanded="false" aria-label="Agent Vydel, aide par écrit">' +
    seringue() + '<span>Agent</span></button>');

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
    });
    qs.appendChild(b);
  });

  function setPanel(open) {
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.classList.toggle("agent-open", open);
  }
  btn.addEventListener("click", function () { setPanel(panel.hidden); });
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
    setStatus(status, "Dictée directe indisponible ici : touchez le micro du clavier, parlez, puis relisez avant Envoyer.");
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
    setStatus(status, "● J'écoute… parlez, puis relisez le texte avant Envoyer.");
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
    if (!target || document.getElementById("btn-dicter-" + targetId)) return;
    var wrap = el('<span class="agent-dicter-wrap">' +
      '<button type="button" class="btn agent-dicter" id="btn-dicter-' + targetId + '">🎤 Dicter transmission</button>' +
      '<span class="agent-dicter-status hint" role="status" hidden></span></span>');
    var button = wrap.querySelector("button");
    var status = wrap.querySelector(".agent-dicter-status");
    button.addEventListener("click", function () { dicter(target, button, status); });
    var anchor = anchorSelector ? document.querySelector(anchorSelector) : null;
    var before = beforeSelector ? document.querySelector(beforeSelector) : null;
    if (anchor && before && before.parentNode === anchor) anchor.insertBefore(wrap, before);
    else if (anchor) anchor.appendChild(wrap);
    else target.insertAdjacentElement("afterend", wrap);
  }

  function init() {
    if (!document.body) return;
    document.body.appendChild(btn);
    document.body.appendChild(panel);
    addDicter("tx-today", "#pane-transmissions .tx-composer-bar", "#btn-tx-send");
    addDicter("tx-rapide-text", "#modal-tx-rapide .sheet", "#modal-tx-rapide .row-btns");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
