/* Vydel — retour arrière Android / geste retour navigateur.
   Avant : aucun historique interne, le retour fermait l'appli installée.
   Maintenant : un cran d'historique "sentinelle" est armé dès l'ouverture.
   Chaque retour ferme d'abord ce qui est ouvert (confirmation, Agent,
   fiche patient, modale, panneau), sinon revient à l'onglet Tournée,
   sinon laisse sortir au retour suivant. Aucune donnée touchée. */
(function () {
  "use strict";
  if (window.__vydelRetourReady) return;
  window.__vydelRetourReady = true;

  var armed = false;
  var lastExitHint = 0;

  function arm() {
    if (armed) return;
    try {
      history.pushState({ vydelRetour: 1 }, "", location.href);
      armed = true;
    } catch (e) {}
  }

  function visible(el) {
    return !!(el && !el.hidden && el.offsetParent !== null || (el && !el.hidden && getComputedStyle(el).position === "fixed"));
  }
  function byId(id) { return document.getElementById(id); }
  function click(id) { var b = byId(id); if (b) { b.click(); return true; } return false; }

  /* Fermetures propres, dans l'ordre de priorité (le plus "au-dessus" d'abord).
     On clique le vrai bouton de fermeture quand il existe, pour garder
     exactement le même comportement qu'un toucher manuel (brouillon fiche,
     confirmation annulée, etc.). */
  var CLOSERS = [
    ["a2-guide", function () { var c = document.querySelector("#a2-guide-cancel"); if (c) { c.click(); return true; } return hide("a2-guide"); }],
    ["a2-panel", function () { var x = document.querySelector("#a2-panel .a2-x"); if (x) { x.click(); return true; } return hide("a2-panel"); }],
    ["amel-bilan", function () { return hide("amel-bilan"); }],
    ["car-mode", function () { return click("btn-car-exit") || hide("car-mode"); }],
    ["modal-confirm", function () { return click("confirm-no"); }],
    ["agent-panel", function () {
      var x = document.querySelector("#agent-panel .agent-x");
      if (x) { x.click(); return true; }
      var p = byId("agent-panel"); if (p) p.hidden = true;
      var b = byId("btn-agent");
      if (b) { b.setAttribute("aria-expanded", "false"); b.classList.remove("agent-open"); }
      return true;
    }],
    ["modal-patient", function () { return click("btn-cancel-patient"); }],
    ["modal-tx-rapide", function () { return click("tx-rapide-cancel") || hide("modal-tx-rapide"); }],
    ["modal-releve", function () { return hide("modal-releve"); }],
    ["modal-map", function () { return click("btn-close-map") || hide("modal-map"); }],
    ["modal-plan-color", function () { return hide("modal-plan-color"); }],
    ["modal-planning", function () { return hide("modal-planning"); }],
    ["modal-ordos", function () { return click("btn-ordos-close") || hide("modal-ordos"); }],
    ["modal-ph-view", function () {
      var m = byId("modal-ph-view"); if (m) m.hidden = true;
      var img = byId("ph-view-img"); if (img) img.removeAttribute("src");
      return true;
    }],
    ["modal-nav", function () { return click("btn-nav-cancel") || hide("modal-nav"); }],
    ["modal-menu", function () { return click("btn-close-menu") || hide("modal-menu"); }],
    ["modal-notif", function () { return hide("modal-notif"); }],
    ["modal-feedback", function () { return click("btn-close-feedback") || hide("modal-feedback"); }],
    ["modal-prenom", function () { return click("btn-cancel-prenom") || hide("modal-prenom"); }],
    ["modal-staff", function () { return click("btn-close-staff") || hide("modal-staff"); }],
    ["modal-beta", function () { return click("btn-close-beta") || hide("modal-beta"); }],
    ["modal-abo", function () { return hide("modal-abo"); }],
    ["modal-secu", function () { return hide("modal-secu"); }],
    ["modal-tuto", function () { return hide("modal-tuto"); }],
    ["modal-ios-install", function () { return click("btn-ios-install-ok") || hide("modal-ios-install"); }],
    ["modal-push-ask", function () { return hide("modal-push-ask"); }],
    ["car-chip-panel", function () { return hide("car-chip-panel"); }]
  ];
  function hide(id) { var m = byId(id); if (m) { m.hidden = true; return true; } return false; }

  /* Modales génériques restantes (hors écrans bloquants type kicked/update,
     qu'un retour ne doit pas contourner). */
  var NEVER_CLOSE = { "modal-kicked": 1, "modal-update": 1, "modal-role": 1 };

  function closeTop() {
    for (var i = 0; i < CLOSERS.length; i++) {
      var el = byId(CLOSERS[i][0]);
      if (visible(el)) { CLOSERS[i][1](); return true; }
    }
    var modals = document.querySelectorAll(".modal:not([hidden])");
    for (var j = modals.length - 1; j >= 0; j--) {
      if (!NEVER_CLOSE[modals[j].id] && visible(modals[j])) {
        modals[j].hidden = true;
        return true;
      }
    }
    return false;
  }

  function currentTab() {
    var t = document.querySelector(".tab.active, [role='tab'].active, button.active[id^='tab-']");
    if (t && t.id) return t.id.replace(/^tab-/, "");
    if (byId("pane-transmissions") && !byId("pane-transmissions").hidden) return "transmissions";
    if (byId("pane-planning") && !byId("pane-planning").hidden) return "planning";
    if (byId("pane-messages") && !byId("pane-messages").hidden) return "messages";
    return "tournee";
  }

  function hint() {
    var now = Date.now();
    if (now - lastExitHint < 2500) return;
    lastExitHint = now;
    var t = byId("toast");
    if (t) {
      t.textContent = "Retour encore une fois pour quitter Vydel";
      t.hidden = false;
      setTimeout(function () { t.hidden = true; }, 2200);
    }
  }

  window.addEventListener("popstate", function () {
    armed = false;
    if (closeTop()) { arm(); return; }
    if (currentTab() !== "tournee") {
      if (click("tab-tournee")) { arm(); return; }
    }
    /* Déjà sur la Tournée, rien d'ouvert : on ne réarme pas,
       le prochain retour quitte l'appli normalement. */
    hint();
  });

  /* Réarmer dès qu'on navigue ou qu'un panneau s'ouvre, pour que
     le retour suivant soit toujours intercepté dans l'appli. */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (t && t.closest && t.closest("#tab-tournee,#tab-transmissions,#tab-planning,#tab-messages,#btn-agent,#btn-add,#btn-menu,.card,.card-name")) {
      setTimeout(arm, 0);
    }
  }, true);

  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(function (recs) {
      for (var i = 0; i < recs.length; i++) {
        var el = recs[i].target;
        if (el && el.hidden === false && (el.classList.contains("modal") || el.id === "agent-panel")) {
          arm();
          return;
        }
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  }

  arm();
})();
