/* Vydel 1.99.38 — Glisser-déposer de la tournée : glisser = changer le créneau.
 *
 * Fichier séparé, chargé par index.html après js/app.js. app.js est une IIFE
 * sans API publique (render, dayEntries, persist ne sont pas accessibles) ;
 * ce module ne touche donc qu'au DOM, comme le bloc 1.99.37 de js/import.js
 * (clic simulé sur l'onglet). Il réutilise le chemin normal de modification
 * du créneau : ouverture de la fiche + créneau personnalisé + Enregistrer.
 *
 * Règle V1, validée par Marion : appui long ~450 ms sur .card-main, glisser
 * entre deux autres patients de la MÊME demi-journée, lâcher.
 * - Durée conservée, nouveau début = fin du patient précédent (arrondi au
 *   quart d'heure supérieur), borné à la demi-journée (matin 6h-13h,
 *   après-midi 13h-21h). Ex. entre 10h-10h30 et 11h-11h30 → 10h30-11h.
 * - Le créneau change pour tous les jours suivants (p.creneaux[half]), pas
 *   seulement l'ordre du jour : la fiche est enregistrée au lâcher.
 * - Passages faits non déplaçables, alerte conservée, mode voiture hérite
 *   de l'ordre via dayEntries() (aucun changement à faire).
 * - Chevauchement possible (l'appli ne valide pas les chevauchements) :
 *   accepté en V1, signalé dans le toast.
 * Limites V1 : même demi-journée seulement (changer de demi-journée via la
 * fiche), pas de déplacement d'un passage déjà fait. */
(function () {
  "use strict";
  var HOLD_MS = 450;          // appui long avant de pouvoir glisser
  var MOVE_CANCEL_PX = 12;    // mouvement avant le déclenchement = simple tap
  var SUPPRESS_MS = 700;      // clics réels ignorés après un lâcher
  var HALF = {
    am: { from: 360, to: 780, label: "Matin" },
    pm: { from: 780, to: 1260, label: "Après-midi" }
  };

  function $(id) { return document.getElementById(id); }
  function qsa(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function closest(el, sel) {
    if (el.closest) return el.closest(sel);
    while (el) { if (el.matches && el.matches(sel)) return el; el = el.parentNode; }
    return null;
  }

  /* ---------- temps ---------- */
  function parseHm(s) {
    if (!s) return null;
    var m = String(s).match(/(\d{1,2})\s*[:h]\s*(\d{2})/);
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }
  function fmtHm(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return h + "h" + (m < 10 ? "0" : "") + m;
  }
  function ceil15(min) { return Math.ceil(min / 15) * 15; }

  /* ---------- lecture des cartes ---------- */
  function cardHalf(article) {
    var el = article.previousElementSibling;
    while (el) {
      if (el.classList && el.classList.contains("list-half")) {
        var t = el.textContent || "";
        if (t.indexOf("Matin") !== -1) return "am";
        if (t.indexOf("Après-midi") !== -1 || t.indexOf("Apres-midi") !== -1) return "pm";
        return null;
      }
      el = el.previousElementSibling;
    }
    return null;
  }
  function cardCreneau(article) {
    var pill = article.querySelector(".cr-pill");
    if (!pill) return null;
    var m = (pill.textContent || "").match(/(\d{1,2})\s*[:h]\s*(\d{2})\s*[–—-]\s*(\d{1,2})\s*[:h]\s*(\d{2})/);
    if (!m) return null;
    return { s: parseInt(m[1], 10) * 60 + parseInt(m[2], 10), e: parseInt(m[3], 10) * 60 + parseInt(m[4], 10) };
  }
  function cardName(article) {
    var n = article.querySelector(".card-name");
    if (!n) return "";
    var t = "";
    Array.prototype.forEach.call(n.childNodes, function (node) {
      if (node.nodeType === 3) t += node.nodeValue;
    });
    return t.trim();
  }
  function isDone(article) { return article.classList.contains("done"); }

  /* ---------- état ---------- */
  var drag = null;          // glisser en cours
  var arm = null;           // appui long en attente
  var suppressUntil = 0;    // clics réels ignorés jusqu'à cet horodatage
  var toastTimer = null;

  function showToast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }
  function inTourneeTab() {
    return document.documentElement.classList.contains("tab-tournee");
  }
  function ficheOpen() {
    var m = $("modal-patient");
    return !!(m && !m.hidden);
  }

  /* ---------- appui long ---------- */
  function onStart(e) {
    if (drag || arm) return;
    if (!inTourneeTab() || ficheOpen()) return;
    if (e.target && closest(e.target, "a, button")) return; // lien / bouton : on laisse faire
    var main = e.currentTarget;
    var article = closest(main, "article.card");
    if (!article || isDone(article)) return;
    var t = e.touches ? e.touches[0] : e;
    arm = { article: article, x: t.clientX, y: t.clientY, timer: 0 };
    arm.timer = setTimeout(function () { if (arm) startDrag(arm); }, HOLD_MS);
    document.addEventListener("touchmove", onArmMove, { passive: true });
    document.addEventListener("mousemove", onArmMove);
    document.addEventListener("touchend", onArmEnd);
    document.addEventListener("mouseup", onArmEnd);
    document.addEventListener("touchcancel", onArmEnd);
  }
  function onArmMove(e) {
    if (!arm) return;
    var t = e.touches ? e.touches[0] : e;
    if (Math.abs(t.clientX - arm.x) > MOVE_CANCEL_PX || Math.abs(t.clientY - arm.y) > MOVE_CANCEL_PX) cancelArm();
  }
  function onArmEnd() { cancelArm(); }
  function cancelArm() {
    if (!arm) return;
    clearTimeout(arm.timer);
    arm = null;
    removeArmListeners();
  }
  function removeArmListeners() {
    document.removeEventListener("touchmove", onArmMove);
    document.removeEventListener("mousemove", onArmMove);
    document.removeEventListener("touchend", onArmEnd);
    document.removeEventListener("mouseup", onArmEnd);
    document.removeEventListener("touchcancel", onArmEnd);
  }

  /* ---------- glisser ---------- */
  function sameHalfCards(half) {
    var list = $("list");
    if (!list) return [];
    return qsa(list, "article.card").filter(function (c) {
      return cardHalf(c) === half && c !== (drag && drag.article);
    });
  }
  function startDrag(a) {
    removeArmListeners();
    arm = null;
    var article = a.article;
    var half = cardHalf(article);
    if (!half) return;
    var cr = cardCreneau(article);
    drag = {
      article: article,
      half: half,
      dur: cr ? Math.max(15, cr.e - cr.s) : 30,
      startY: a.y,
      index: -1,
      cards: [],
      line: null
    };
    article.classList.add("vydel-dragging");
    article.style.touchAction = "none";
    document.documentElement.classList.add("vydel-no-select");
    drag.line = document.createElement("div");
    drag.line.className = "vydel-drop-line";
    drag.line.setAttribute("aria-hidden", "true");
    positionLine(a.y);
    document.addEventListener("touchmove", onDragMove, { passive: false });
    document.addEventListener("mousemove", onDragMove);
    document.addEventListener("touchend", onDragEnd);
    document.addEventListener("mouseup", onDragEnd);
    document.addEventListener("touchcancel", onDragCancel);
    try { if (navigator.vibrate) navigator.vibrate(20); } catch (eV) {}
  }
  function positionLine(clientY) {
    if (!drag) return;
    var cards = sameHalfCards(drag.half);
    drag.cards = cards;
    var idx = cards.length;
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) { idx = i; break; }
    }
    drag.index = idx;
    var list = $("list");
    if (!list) return;
    var anchor = null;
    if (idx < cards.length) anchor = cards[idx];
    else {
      var last = cards[cards.length - 1];
      if (last) {
        var el = last.nextElementSibling;
        while (el) {
          if (el.classList && el.classList.contains("list-half")) { anchor = el; break; }
          el = el.nextElementSibling;
        }
      }
    }
    if (anchor) list.insertBefore(drag.line, anchor);
    else list.appendChild(drag.line);
  }
  function onDragMove(e) {
    if (!drag) return;
    if (e.cancelable) e.preventDefault();
    var t = e.touches ? e.touches[0] : e;
    var dy = t.clientY - drag.startY;
    if (dy > 700) dy = 700;
    if (dy < -700) dy = -700;
    drag.article.style.transform = "translateY(" + dy + "px)";
    positionLine(t.clientY);
    if (t.clientY < 90) window.scrollBy(0, -12);
    else if (t.clientY > window.innerHeight - 90) window.scrollBy(0, 12);
  }
  function onDragEnd() {
    if (!drag) return;
    var d = drag;
    d.cards = sameHalfCards(d.half);
    cleanupDrag();
    suppressUntil = Date.now() + SUPPRESS_MS;
    commitDrag(d);
  }
  function onDragCancel() {
    if (!drag) return;
    cleanupDrag();
    suppressUntil = Date.now() + SUPPRESS_MS;
  }
  function cleanupDrag() {
    if (!drag) return;
    if (drag.line && drag.line.parentNode) drag.line.parentNode.removeChild(drag.line);
    drag.article.classList.remove("vydel-dragging");
    drag.article.style.transform = "";
    drag.article.style.touchAction = "";
    document.documentElement.classList.remove("vydel-no-select");
    document.removeEventListener("touchmove", onDragMove);
    document.removeEventListener("mousemove", onDragMove);
    document.removeEventListener("touchend", onDragEnd);
    document.removeEventListener("mouseup", onDragEnd);
    document.removeEventListener("touchcancel", onDragCancel);
    drag = null;
  }

  /* ---------- lâcher : calcul + enregistrement ---------- */
  function commitDrag(d) {
    var list = $("list");
    if (!list) return;
    var full = qsa(list, "article.card").filter(function (c) { return cardHalf(c) === d.half; });
    var origIdx = full.indexOf(d.article);
    if (d.index === origIdx || d.index < 0) return; // pas de déplacement
    var cards = d.cards;
    var prev = d.index > 0 ? cards[d.index - 1] : null;
    var next = d.index < cards.length ? cards[d.index] : null;
    var prevCr = prev ? cardCreneau(prev) : null;
    var nextCr = next ? cardCreneau(next) : null;
    var b = HALF[d.half];
    var dur = d.dur;
    var ns = prevCr ? ceil15(prevCr.e) : b.from;
    if (ns < b.from) ns = b.from;
    if (ns + dur > b.to) ns = b.to - dur;
    var ne = ns + dur;
    var name = cardName(d.article);
    var otherHalf = d.half === "am" ? "pm" : "am";
    var hasOther = qsa(list, "article.card").some(function (c) {
      return c !== d.article && cardHalf(c) === otherHalf && name !== "" && cardName(c) === name;
    });
    saveNewCreneau(d.article, d.half, ns, ne, nextCr, hasOther);
  }
  function saveNewCreneau(article, half, ns, ne, nextCr, hasOther) {
    var main = article.querySelector(".card-main");
    if (!main) return;
    try { main.click(); } catch (eC) { return; } // ouvre la fiche (openPatient)
    var suffix = hasOther ? (half === "am" ? " (matin)" : " (après-midi)") : "";
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var applied = tryApplyCreneau(ns, ne);
      if (applied || tries >= 10) {
        clearInterval(timer);
        if (!applied) {
          showToast("Le déplacement n'a pas pu être enregistré. Modifiez l'heure dans la fiche.");
          return;
        }
        var save = $("btn-save-patient");
        if (save) { try { save.click(); } catch (eS) {} } // render() + persist(false), comme une modif manuelle
        setTimeout(function () {
          var m = $("modal-patient");
          if (m && !m.hidden) {
            showToast("Le déplacement n'a pas été enregistré. Modifiez l'heure dans la fiche.");
          } else {
            var overlap = !!(nextCr && applied.e > nextCr.s);
            showToast("Créneau déplacé à " + fmtHm(applied.s) + suffix + ", pour tous les jours. Partagé avec le cabinet." + (overlap ? " (chevauche le créneau suivant)" : ""));
          }
        }, 400);
      }
    }, 60);
  }
  /* Applique le créneau via le formulaire personnalisé de la fiche.
     Renvoie {s, e} réellement appliqués (lus dans les listes), ou null. */
  function tryApplyCreneau(ns, ne) {
    var open = $("cr-custom-open");
    var from = $("cr-from"), to = $("cr-to"), okBtn = $("cr-custom-ok");
    if (!open || !from || !to || !okBtn) return null;
    var custom = $("cr-custom");
    if (custom && custom.hidden) { try { open.click(); } catch (eO) {} } // remplit les listes déroulantes
    if (!setSelectByMinutes(from, ns)) return null;
    if (!setSelectByMinutes(to, ne)) return null;
    try { okBtn.click(); } catch (eK) { return null; } // applyCrCustom : met à jour crForm[half]
    if (custom && !custom.hidden) return null; // échec de validation : le panneau est resté ouvert
    var s = parseHm(from.value), e = parseHm(to.value);
    if (s === null || e === null || e <= s) return null;
    return { s: s, e: e };
  }
  function setSelectByMinutes(sel, minutes) {
    var opts = sel.options;
    var best = -1, bestDiff = 1e9;
    for (var i = 0; i < opts.length; i++) {
      var v = parseHm(opts[i].value);
      if (v === null) continue;
      if (v === minutes) { sel.selectedIndex = i; return true; }
      var diff = Math.abs(v - minutes);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
    if (best >= 0 && bestDiff <= 15) { sel.selectedIndex = best; return true; }
    return false;
  }

  /* ---------- branchement ---------- */
  function bindCard(article) {
    var main = article.querySelector(".card-main");
    if (!main || main.__vydelDragBound) return;
    main.__vydelDragBound = true;
    main.addEventListener("touchstart", onStart, { passive: true });
    main.addEventListener("mousedown", onStart);
  }
  function bindAll() {
    var list = $("list");
    if (!list) return;
    qsa(list, "article.card").forEach(function (a) { bindCard(a); });
  }
  function injectCss() {
    var st = document.createElement("style");
    st.textContent = [
      ".vydel-dragging{opacity:.82;box-shadow:0 10px 24px rgba(0,0,0,.30);z-index:5;position:relative}",
      ".vydel-drop-line{height:4px;margin:4px 10px;border-radius:2px;background:#177245}",
      ".vydel-no-select,.vydel-no-select *{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}"
    ].join("\n");
    document.head.appendChild(st);
  }
  function init() {
    if (window.__vydelDragLoaded) return;
    window.__vydelDragLoaded = true;
    injectCss();
    bindAll();
    // la liste est re-rendue à chaque changement : on re-lie les cartes
    var list = $("list");
    if (list && window.MutationObserver) {
      var deb = null;
      new MutationObserver(function () {
        if (deb) clearTimeout(deb);
        deb = setTimeout(bindAll, 120);
      }).observe(list, { childList: true, subtree: true });
    }
    // le clic qui suit un lâcher (doigt ou souris) ne doit pas ouvrir une fiche
    document.addEventListener("click", function (e) {
      if (e.isTrusted && Date.now() < suppressUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
    // l'appui long ne doit pas ouvrir le menu contextuel iOS
    document.addEventListener("contextmenu", function (e) {
      if (drag) e.preventDefault();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
