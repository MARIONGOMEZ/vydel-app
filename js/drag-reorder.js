/* Vydel 1.99.42 — Glisser-déposer de la tournée : glisser = changer le créneau.
 *
 * Fichier séparé, chargé par index.html après js/app.js. app.js est une IIFE
 * sans API publique (render, dayEntries, persist ne sont pas accessibles) ;
 * ce module ne touche donc qu'au DOM, comme le bloc 1.99.37 de js/import.js
 * (clic simulé sur l'onglet). Il réutilise le chemin normal de modification
 * du créneau : ouverture de la fiche + créneau personnalisé + Enregistrer.
 *
 * Règle V2 (1.99.42), validée par Fabien : appui long ~450 ms sur .card-main,
 * glisser entre deux autres patients, lâcher — y compris d'une demi-journée
 * à l'autre (matin ↔ après-midi).
 * - Durée conservée, nouveau début = fin du patient précédent DANS LA
 *   DEMI-JOURNÉE D'ARRIVÉE (arrondi au quart d'heure supérieur), borné à
 *   cette demi-journée (matin 6h-13h, après-midi 13h-21h). Ex. entre
 *   10h-10h30 et 11h-11h30 → 10h30-11h ; entre le dernier du matin et le
 *   premier de l'après-midi → 13h00.
 * - Le créneau change pour tous les jours suivants (p.creneaux[half]), pas
 *   seulement l'ordre du jour : la fiche est enregistrée au lâcher.
 * - Passage d'une demi-journée à l'autre : l'ancien créneau est effacé
 *   (le patient n'apparaît plus que dans la demi-journée d'arrivée) et
 *   l'impératif voyage avec lui (un créneau verrouillé reste verrouillé).
 * - Passages faits non déplaçables, alerte conservée, mode voiture hérite
 *   de l'ordre via dayEntries() (aucun changement à faire).
 * - Chevauchement possible (l'appli ne valide pas les chevauchements) :
 *   accepté, signalé dans le toast.
 * Limites : pas de déplacement d'un passage déjà fait. En cabinet à
 * tournées séparées (une seule demi-journée affichée), le passage d'une
 * demi-journée à l'autre reste impossible par glisser-déposer : il faut
 * le faire dans la fiche (champ Tournée).
 *
 * 1.99.47 : poignée ⠿ sur le côté droit de la carte, sous « Fait » / « Prévu »
 * (demande de Fabien). La poignée est dédiée : on la glisse directement,
 * sans appui long ; un simple tap dessus ne fait rien. Elle n'existe pas
 * sur un jour passé (Historique) ni sur un passage fait ; sur un créneau
 * Impératif elle est grisée et n'affiche que le message « reste en place ».
 * L'appui long sur le nom reste possible. iPhone : un écouteur touchmove
 * non passif est posé dès le chargement (sinon iOS fait défiler la page et
 * annule le geste) et la carte n'est pas sélectionnable dans la tournée.
 *
 * 1.99.48 : remonter / descendre une carte dans une longue liste.
 * Auto-défilement par image (requestAnimationFrame) même doigt immobile, vitesse
 * progressive, zones de bord calculées sous l'en-tête collant et au-dessus des onglets ;
 * la carte glissée suit le doigt en coordonnées de page ; la ligne de dépôt reste visible. */
(function () {
  "use strict";
  var HOLD_MS = 450;          // appui long avant de pouvoir glisser
  var MOVE_CANCEL_PX = 12;    // mouvement avant le déclenchement = simple tap
  var SUPPRESS_MS = 700;      // clics réels ignorés après un lâcher
  var GRIP_MOVE_PX = 6;       // 1.99.47 : poignée — mouvement qui lance le glisser
  var EDGE_ZONE = 90;         // 1.99.48 : zone d'auto-défilement (px) le long des bords utiles de la liste
  var SCROLL_MAX = 900;       // 1.99.48 : vitesse maxi d'auto-défilement (px/s), progressive dans la zone
  var IMP_MSG = "Créneau Impératif : il reste en place. Pour le changer, ouvrez la fiche.";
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
  /* 1.99.46 : créneau Impératif (pastille cr-pill-imp / 🔒) = non déplaçable. */
  function isImp(article) {
    var pill = article && article.querySelector(".cr-pill");
    return !!(pill && (pill.classList.contains("cr-pill-imp") || (pill.textContent || "").indexOf("🔒") !== -1));
  }
  /* 1.99.46 : jour affiché posé par js/app.js (data-view-day) ; seul un jour
     passé (Historique) est refusé. Attribut absent = on refuse aussi. */
  function dayEditable() {
    var k = document.documentElement.getAttribute("data-view-day");
    return k === "today" || k === "future";
  }

  /* ---------- état ---------- */
  var drag = null;          // glisser en cours
  var arm = null;           // appui long en attente
  var grip = null;          // 1.99.47 : appui sur la poignée en attente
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
    /* 1.99.46 : jamais sur un jour passé (Historique, lecture seule) : rien ne démarre. */
    if (!dayEditable()) return;
    var t = e.touches ? e.touches[0] : e;
    arm = { article: article, x: t.clientX, y: t.clientY, timer: 0 };
    article.classList.add("vydel-arming");
    /* 1.99.46 : un créneau Impératif ne se glisse pas — il reste en place
       (comme dans la fiche : « Impératif — reste en place »). Appui long : simple message. */
    if (isImp(article)) {
      arm.timer = setTimeout(function () {
        if (!arm) return;
        cancelArm();
        showToast(IMP_MSG);
      }, HOLD_MS);
    } else {
      arm.timer = setTimeout(function () { if (arm) startDrag(arm); }, HOLD_MS);
    }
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
    if (arm.article) arm.article.classList.remove("vydel-arming");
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

  /* ---------- poignée (1.99.47) ---------- */
  function onGripStart(e) {
    var g = e.currentTarget;
    /* la poignée ne doit jamais faire défiler, sélectionner, ni produire de clic */
    if (e.type === "touchstart" && e.cancelable) e.preventDefault();
    if (e.type === "mousedown" && e.button !== 0) return;
    if (drag || arm || grip) return;
    if (!inTourneeTab() || ficheOpen()) return;
    var article = closest(g, "article.card");
    if (!article || isDone(article) || !dayEditable()) return;
    var t = e.touches ? e.touches[0] : e;
    grip = { article: article, x: t.clientX, y: t.clientY, imp: isImp(article) };
    document.addEventListener("touchmove", onGripMove, { passive: false });
    document.addEventListener("mousemove", onGripMove);
    document.addEventListener("touchend", onGripEnd);
    document.addEventListener("mouseup", onGripEnd);
    document.addEventListener("touchcancel", onGripCancel);
  }
  function onGripMove(e) {
    if (!grip) return;
    if (e.cancelable) e.preventDefault();
    var t = e.touches ? e.touches[0] : e;
    if (Math.abs(t.clientX - grip.x) < GRIP_MOVE_PX && Math.abs(t.clientY - grip.y) < GRIP_MOVE_PX) return;
    var g = grip;
    cancelGrip();
    if (g.imp) { showToast(IMP_MSG); return; }
    startDrag({ article: g.article, x: g.x, y: g.y });
    onDragMove(e);
  }
  function onGripEnd() {
    if (!grip) return;
    var g = grip;
    cancelGrip(); // simple tap : rien ne bouge
    if (g.imp) showToast(IMP_MSG);
  }
  function onGripCancel() { cancelGrip(); }
  function cancelGrip() {
    grip = null;
    document.removeEventListener("touchmove", onGripMove);
    document.removeEventListener("mousemove", onGripMove);
    document.removeEventListener("touchend", onGripEnd);
    document.removeEventListener("mouseup", onGripEnd);
    document.removeEventListener("touchcancel", onGripCancel);
  }

  /* ---------- glisser ---------- */
  function allCards() {
    var list = $("list");
    if (!list) return [];
    return qsa(list, "article.card").filter(function (c) {
      return c !== (drag && drag.article);
    });
  }
  /* Cabinets à tournées séparées : une seule demi-journée est affichée
     (le champ Tournée de la fiche décide) ; le passage d'une demi-journée
     à l'autre par glisser-déposer y est impossible — il faut le faire dans
     la fiche. Dans les autres cabinets, les deux demi-journées sont
     affichées et le passage est autorisé. */
  function dragCrossAllowed() {
    var w = $("f-tour-wrap");
    if (w && !w.hidden) return false;
    return true;
  }
  /* Demi-journée d'arrivée pour un lâcher à l'index idx (parmi toutes les
     cartes, sans la carte glissée) : celle de la carte suivante quand on
     est sur une frontière, sinon celle de la carte précédente. Cas
     particuliers : demi-journée d'arrivée vide — lâcher tout en bas de la
     liste passe l'après-midi, lâcher tout en haut passe le matin. */
  function halfAtDrop(cards, idx, srcHalf) {
    if (!dragCrossAllowed()) return srcHalf;
    var prev = idx > 0 ? cards[idx - 1] : null;
    var next = idx < cards.length ? cards[idx] : null;
    var prevH = prev ? cardHalf(prev) : null;
    var nextH = next ? cardHalf(next) : null;
    if (prevH && nextH && prevH !== nextH) return nextH;
    if (prevH) {
      if (idx === cards.length && prevH === "am" && !cards.some(function (c) { return cardHalf(c) === "pm"; })) return "pm";
      return prevH;
    }
    if (nextH) {
      if (idx === 0 && nextH === "pm" && !cards.some(function (c) { return cardHalf(c) === "am"; })) return "am";
      return nextH;
    }
    return srcHalf;
  }
  function startDrag(a) {
    removeArmListeners();
    if (a.article) a.article.classList.remove("vydel-arming");
    arm = null;
    var article = a.article;
    if (!dayEditable() || isImp(article)) return; /* 1.99.46 */
    var half = cardHalf(article);
    if (!half) return;
    var cr = cardCreneau(article);
    drag = {
      article: article,
      half: half,
      targetHalf: half,
      dur: cr ? Math.max(15, cr.e - cr.s) : 30,
      startY: a.y,
      startPageY: a.y + (window.scrollY || 0), // 1.99.48 : la carte suit le doigt malgré le défilement
      maxY: 0,
      cy: a.y,
      raf: 0,
      acc: 0,
      ts: 0,
      topOK: false,
      botOK: false,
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
    /* 1.99.48 : auto-défilement par image (le doigt n'a pas besoin de bouger) ; une zone de bord
       n'est armée qu'une fois le doigt sorti de la zone ou parti vers elle. */
    var ed0 = edges();
    /* butée basse = bas de page AVANT que la carte translatée n'agrandisse la page (sinon le défilement s'emballe) */
    drag.maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    drag.topOK = a.y >= ed0.top + EDGE_ZONE;
    drag.botOK = a.y <= ed0.bottom - EDGE_ZONE;
    drag.raf = requestAnimationFrame(autoTick);
    document.addEventListener("touchmove", onDragMove, { passive: false });
    document.addEventListener("mousemove", onDragMove);
    document.addEventListener("touchend", onDragEnd);
    document.addEventListener("mouseup", onDragEnd);
    document.addEventListener("touchcancel", onDragCancel);
    try { if (navigator.vibrate) navigator.vibrate(20); } catch (eV) {}
  }
  function positionLine(clientY) {
    if (!drag) return;
    var cards = allCards();
    drag.cards = cards;
    var idx = cards.length;
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) { idx = i; break; }
    }
    drag.index = idx;
    drag.targetHalf = halfAtDrop(cards, idx, drag.half);
    var list = $("list");
    if (!list) return;
    var anchor = idx < cards.length ? cards[idx] : null;
    if (drag.line.parentNode === list && (anchor ? drag.line.nextElementSibling === anchor : !drag.line.nextElementSibling)) return;
    if (anchor) list.insertBefore(drag.line, anchor);
    else list.appendChild(drag.line);
  }
  /* 1.99.48 : bords utiles de la liste = sous l'en-tête collant (≈ 260 px sur iPhone),
     au-dessus des onglets du bas. L'ancienne règle (90 px du bord de l'écran) tombait
     sous l'en-tête en haut : impossible de remonter sans aller dans la barre d'état. */
  function edges() {
    var head = document.querySelector(".app-head");
    var tb = $("tabbar");
    var top = head ? head.getBoundingClientRect().bottom : 0;
    var bottom = window.innerHeight - (tb ? tb.offsetHeight : 0);
    if (top < 0) top = 0;
    if (bottom < top + 2 * EDGE_ZONE) { top = 0; bottom = window.innerHeight; }
    return { top: top, bottom: bottom };
  }
  /* Met à jour la carte (position en coordonnées de PAGE : elle reste sous le doigt quand la
     page défile) et la ligne de dépôt (ramenée dans la partie visible de la liste). */
  function applyDrag() {
    if (!drag) return;
    var y = drag.cy, ed = edges();
    if (y >= ed.top + EDGE_ZONE || drag.startY - y >= 24) drag.topOK = true;
    if (y <= ed.bottom - EDGE_ZONE || y - drag.startY >= 24) drag.botOK = true;
    drag.article.style.transform = "translateY(" + Math.round(y + (window.scrollY || 0) - drag.startPageY) + "px)";
    positionLine(Math.min(Math.max(y, ed.top + 1), ed.bottom - 1));
  }
  function autoTick(ts) {
    if (!drag) return;
    var dt = drag.ts ? Math.min(50, ts - drag.ts) : 16;
    drag.ts = ts;
    var ed = edges(), y = drag.cy, v = 0;
    var zt = ed.top + EDGE_ZONE, zb = ed.bottom - EDGE_ZONE;
    if (drag.topOK && y < zt) v = -SCROLL_MAX * Math.min(1, Math.max(0.12, (zt - y) / EDGE_ZONE));
    else if (drag.botOK && y > zb) v = SCROLL_MAX * Math.min(1, Math.max(0.12, (y - zb) / EDGE_ZONE));
    if (v) {
      drag.acc += v * dt / 1000;
      var px = drag.acc < 0 ? Math.ceil(drag.acc) : Math.floor(drag.acc);
      drag.acc -= px;
      if (px > 0) px = Math.min(px, Math.max(0, Math.floor(drag.maxY - (window.scrollY || 0)) + 1));
      if (px) window.scrollBy(0, px);
    }
    applyDrag();
    drag.raf = requestAnimationFrame(autoTick);
  }
  function onDragMove(e) {
    if (!drag) return;
    if (e.cancelable) e.preventDefault();
    var t = e.touches ? e.touches[0] : e;
    drag.cy = t.clientY;
    applyDrag();
  }
  function onDragEnd() {
    if (!drag) return;
    var d = drag;
    d.cards = allCards();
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
    if (drag.raf) cancelAnimationFrame(drag.raf);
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
    /* 1.99.46 : garde-fou au lâcher — jour passé ou créneau Impératif : rien n'est enregistré. */
    if (!dayEditable()) { showToast("Historique en lecture seule."); return; }
    if (isImp(d.article)) { showToast(IMP_MSG); return; }
    var cards = d.cards || allCards();
    var targetHalf = halfAtDrop(cards, d.index < 0 ? cards.length : d.index, d.half);
    // Position du lâcher parmi les cartes de la demi-journée d'arrivée.
    var idxInTarget = 0, prev = null, next = null, i;
    for (i = 0; i < d.index; i++) {
      if (cardHalf(cards[i]) === targetHalf) { idxInTarget++; prev = cards[i]; }
    }
    for (i = d.index; i < cards.length; i++) {
      if (cardHalf(cards[i]) === targetHalf) { next = cards[i]; break; }
    }
    if (targetHalf === d.half) {
      var fullSame = qsa(list, "article.card").filter(function (c) { return cardHalf(c) === d.half; });
      var origIdx = fullSame.indexOf(d.article);
      if (d.index < 0 || idxInTarget === origIdx) return; // pas de déplacement
    }
    var prevCr = prev ? cardCreneau(prev) : null;
    var nextCr = next ? cardCreneau(next) : null;
    var b = HALF[targetHalf];
    var dur = d.dur;
    var ns = prevCr ? ceil15(prevCr.e) : b.from;
    if (ns < b.from) ns = b.from;
    if (ns + dur > b.to) ns = b.to - dur;
    var ne = ns + dur;
    var name = cardName(d.article);
    var otherHalf = targetHalf === "am" ? "pm" : "am";
    // Après un passage d'une demi-journée à l'autre, l'ancien créneau est
    // effacé : le patient ne reste plus que dans la demi-journée d'arrivée.
    var hasOther = targetHalf === d.half && qsa(list, "article.card").some(function (c) {
      return c !== d.article && cardHalf(c) === otherHalf && name !== "" && cardName(c) === name;
    });
    var pill = d.article.querySelector(".cr-pill");
    var sourceImp = !!(pill && (pill.textContent || "").indexOf("🔒") !== -1);
    saveNewCreneau(d.article, d.half, targetHalf, ns, ne, nextCr, hasOther, sourceImp);
  }
  function saveNewCreneau(article, srcHalf, half, ns, ne, nextCr, hasOther, sourceImp) {
    var main = article.querySelector(".card-main");
    if (!main) return;
    try { main.click(); } catch (eC) { return; } // ouvre la fiche (openPatient)
    var suffix = hasOther ? (half === "am" ? " (matin)" : " (après-midi)") : "";
    var halfLabel = half === "am" ? "matin" : "après-midi";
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
        // Passage d'une demi-journée à l'autre : l'ancien créneau doit
        // disparaître, sinon le patient apparaîtrait dans les deux
        // demi-journées. applyCrCustom a déjà mis le nouveau créneau dans
        // la demi-journée d'arrivée (crHalf = demi-journée du nouvel horaire).
        if (half !== srcHalf) {
          var tab = $("cr-tab-" + srcHalf);
          var noneBtn = $("cr-none");
          if (!tab || !noneBtn) {
            showToast("Le déplacement n'a pas pu être enregistré. Modifiez l'heure dans la fiche.");
            return;
          }
          try { tab.click(); } catch (eT) {} // crHalf = demi-journée de départ
          try { noneBtn.click(); } catch (eN) {} // crForm[départ] = null
        }
        // L'impératif voyage avec le patient : si le créneau déplacé était
        // verrouillé, on verrouille le nouveau. applyCrCustom ne reprend
        // que l'impératif du créneau déjà présent dans la demi-journée
        // d'arrivée ; sans cela, le verrou serait perdu silencieusement.
        if (sourceImp) {
          var cb = $("imp-" + half);
          if (cb && !cb.checked) { try { cb.click(); } catch (eI) {} }
        }
        var save = $("btn-save-patient");
        if (save) { try { save.click(); } catch (eS) {} } // render() + persist(false), comme une modif manuelle
        setTimeout(function () {
          var m = $("modal-patient");
          if (m && !m.hidden) {
            showToast("Le déplacement n'a pas été enregistré. Modifiez l'heure dans la fiche.");
          } else {
            var overlap = !!(nextCr && applied.e > nextCr.s);
            showToast("Créneau déplacé à " + fmtHm(applied.s) + " (" + halfLabel + ")" + suffix + ", pour tous les jours. Partagé avec le cabinet." + (sourceImp ? " Impératif conservé." : "") + (overlap ? " (chevauche le créneau suivant)" : ""));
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
  /* 1.99.47 : colonne de droite = bouton Fait / Prévu (inchangé) + poignée en dessous. */
  function addGrip(article) {
    var list = $("list");
    if (!list || !list.classList.contains("list-today")) return;
    if (!dayEditable() || isDone(article)) return;
    if (article.querySelector(".vydel-grip")) return;
    var cb = null;
    for (var i = 0; i < article.children.length; i++) {
      var ch = article.children[i];
      if (ch.tagName === "BUTTON" && ch.classList.contains("fait")) { cb = ch; break; }
    }
    if (!cb) return;
    var col = document.createElement("div");
    col.className = "vydel-right";
    article.insertBefore(col, cb);
    col.appendChild(cb);
    var g = document.createElement("div");
    var imp = isImp(article);
    g.className = "vydel-grip" + (imp ? " vydel-grip-off" : "");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", imp ? "Créneau Impératif : il reste en place" : "Glisser pour déplacer ce passage");
    if (imp) g.setAttribute("aria-disabled", "true");
    g.textContent = "⠿";
    col.appendChild(g);
    g.addEventListener("touchstart", onGripStart, { passive: false });
    g.addEventListener("mousedown", onGripStart);
  }
  function bindCard(article) {
    addGrip(article);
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
      ".vydel-arming{opacity:.9;transition:opacity .3s}",
      "html.tab-tournee #list.list-today .card-main{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}",
      ".vydel-right{display:flex;flex-direction:column;align-items:center;gap:6px;align-self:stretch}",
      ".vydel-grip{flex:1;width:72px;min-height:44px;display:flex;align-items:center;justify-content:center;border-radius:14px;color:#6b8a80;font-size:24px;line-height:1;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;cursor:grab}",
      ".vydel-grip-off{opacity:.35;cursor:default}",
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
    /* 1.99.47 (iPhone) : un touchmove NON passif doit exister avant le touchstart,
       sinon iOS fait défiler la page et annule le glisser. Il n'annule que pendant un glisser. */
    document.addEventListener("touchmove", function (e) {
      if (drag && e.cancelable) e.preventDefault();
    }, { passive: false });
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
