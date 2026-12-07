/* Vydel 1.99.38 — Photos : échecs de synchronisation visibles.
 *
 * Fichier séparé, chargé par index.html après js/app.js. app.js est une IIFE
 * sans API publique (phMeta, phCloudPushAll, phCloudMiss ne sont pas
 * accessibles) ; ce module ne lit donc que le DOM et IndexedDB (mêmes clés
 * "ph:<pid>:<id>", base "tournee-idb" ou "tournee-idb.<cabinet>", magasin "kv").
 *
 * 3 états par photo, validés par Fabien et Marion :
 * - En ligne : la copie chiffrée est confirmée en ligne (rec.cu posé par
 *   phCloudPushAll, ou "Gardée en ligne" / "Aussi chez…" dans la fiche).
 *   Aucune pastille.
 * - En attente (orange) : hors ligne, ou envoi en cours. Pastille orange,
 *   sans bouton.
 * - Échec (rouge) : en ligne depuis plus de 3 minutes sans copie confirmée.
 *   Pastille "Pas synchronisée" + bouton Renvoyer (expéditeur) /
 *   Redemander (destinataire). Le retry déclenche le chemin normal de
 *   retour du réseau (évènement "online" : phCloudMiss vidé, phCloudSync
 *   après 2 s) ; pas de re-chiffrement, PUT idempotent, pas de boucle.
 *   Hors ligne, le bouton prévient au lieu de retenter.
 * - Pas de Renvoyer pour une photo expirée ou effacée (elle n'est plus
 *   affichée par l'appli, et on ne marque pas les expirées en échec).
 *
 * Le toast mensonger est corrigé : "Photo enregistrée (chiffrée). Une copie
 * chiffrée est gardée en ligne pour tout le cabinet." devient "Photo
 * enregistrée sur ce téléphone. Envoi en ligne en cours…" tant que cu
 * n'est pas confirmé.
 *
 * Limites V1 (documentées dans la PR) : l'échec côté expéditeur est détecté
 * par heuristique (en ligne + 3 min sans cu), pas par l'observation directe
 * d'une tentative ratée — app.js ne l'expose pas. La pastille de synchro
 * globale ("Synchronisé") la compte désormais (1.99.41, dans js/app.js :
 * phRefreshPending, même horloge localStorage « vydel19938-ph-seen »). */
(function () {
  "use strict";
  var FAIL_AFTER_MS = 3 * 60 * 1000;  // en ligne, sans cu, depuis plus de 3 min = échec
  var RETRY_WAIT_MS = 8000;           // délai avant de vérifier le résultat du renvoi
  var LS_SEEN = "vydel19938-ph-seen:";
  var PH_TYPES = { acces: "Accès / clé", ordo: "Ordonnance", vitale: "Carte vitale", tx: "Photo de transmission" };
  var LYING_ONE = "Photo enregistrée (chiffrée). Une copie chiffrée est gardée en ligne pour tout le cabinet.";
  var LYING_MANY = /^(\d+) photos enregistrées \(chiffrées\)\. Une copie chiffrée est gardée en ligne pour tout le cabinet\.$/;

  function $(id) { return document.getElementById(id); }
  function qsa(root, sel) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function isOffline() { return (typeof navigator !== "undefined" && navigator.onLine === false); }

  function showToast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }

  /* ---------- IndexedDB (lecture seule) ---------- */
  function dbName() {
    try {
      var pick = sessionStorage.getItem("tournee.cabPick") || "";
      if (/^[0-9a-f]{12}$/.test(pick)) return "tournee-idb." + pick;
    } catch (eS) {}
    return "tournee-idb";
  }
  var recCache = null, recCacheAt = 0;
  function listPhotoRecs() {
    var now = Date.now();
    if (recCache && now - recCacheAt < 30000) return Promise.resolve(recCache);
    return new Promise(function (resolve) {
      var req;
      try { req = indexedDB.open(dbName(), 1); } catch (eI) { resolve([]); return; }
      req.onupgradeneeded = function (ev) { try { ev.target.transaction.abort(); } catch (eA) {} }; // ne jamais créer de base
      req.onerror = function () { resolve([]); };
      req.onsuccess = function () {
        var db = req.result;
        try {
          if (!db.objectStoreNames.contains("kv")) { try { db.close(); } catch (eC) {} resolve([]); return; }
          var tx = db.transaction("kv", "readonly");
          var out = [];
          var cur = tx.objectStore("kv").openCursor();
          cur.onsuccess = function () {
            var c = cur.result;
            if (!c) return;
            if (String(c.key).indexOf("ph:") === 0 && c.value && c.value.id) out.push({ k: c.key, v: c.value });
            c.continue();
          };
          tx.oncomplete = function () { try { db.close(); } catch (eC2) {} recCache = out; recCacheAt = Date.now(); resolve(out); };
          tx.onerror = function () { try { db.close(); } catch (eE) {} resolve(out); };
        } catch (eT) { try { db.close(); } catch (eC3) {} resolve([]); }
      };
    });
  }
  function findRec(all, id) {
    for (var i = 0; i < all.length; i++) if (all[i].v && all[i].v.id === id) return all[i].v;
    return null;
  }

  /* ---------- première observation (horloge de l'échec) ---------- */
  function seenAt(key) {
    try {
      var v = localStorage.getItem(LS_SEEN + key);
      return v ? parseInt(v, 10) : 0;
    } catch (e) { return 0; }
  }
  function markSeen(key) {
    var t = seenAt(key);
    if (!t) {
      t = Date.now();
      try { localStorage.setItem(LS_SEEN + key, String(t)); } catch (e) {}
    }
    return t;
  }
  function clearSeen(key) { try { localStorage.removeItem(LS_SEEN + key); } catch (e) {} }

  /* ---------- pastilles ---------- */
  function setBadge(fig, st, kind, ctx) {
    var old = fig.querySelector(".ph-badge");
    var oldBtn = fig.querySelector(".ph-retry");
    if (!st) {
      if (old) old.parentNode.removeChild(old);
      if (oldBtn) oldBtn.parentNode.removeChild(oldBtn);
      return null;
    }
    if (old && old.getAttribute("data-vydel-state") === st) return old;
    if (old) old.parentNode.removeChild(old);
    if (oldBtn) oldBtn.parentNode.removeChild(oldBtn);
    var host = fig.querySelector("figcaption") || fig;
    var badge = document.createElement("span");
    badge.className = "ph-badge " + (st === "fail" ? "ph-badge-fail" : "ph-badge-wait");
    badge.setAttribute("data-vydel-state", st);
    badge.textContent = st === "fail" ? "Pas synchronisée" : "En attente";
    host.appendChild(badge);
    if (st === "fail") {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ph-retry";
      btn.textContent = kind === "receiver" ? "Redemander" : "Renvoyer";
      btn.addEventListener("click", function () { retryPhoto(btn, ctx); });
      host.appendChild(btn);
    }
    return badge;
  }
  /* État côté expéditeur : "ok" | "wait" | "fail" | "none" (rien à afficher). */
  function senderState(rec, whereText) {
    if (rec.cu) { clearSeen("s:" + rec.id); return "ok"; }
    if (whereText.indexOf("Sur ce téléphone uniquement") !== -1) return "none"; // cabinet non synchronisé
    if (whereText.indexOf("Gardée en ligne") !== -1 || whereText.indexOf("Aussi chez") !== -1) { clearSeen("s:" + rec.id); return "ok"; }
    if (isOffline()) return "wait";
    var first = markSeen("s:" + rec.id);
    return (Date.now() - first >= FAIL_AFTER_MS) ? "fail" : "none";
  }
  function receiverState(key) {
    if (isOffline()) return "wait";
    var first = markSeen("r:" + key);
    return (Date.now() - first >= FAIL_AFTER_MS) ? "fail" : "none";
  }

  /* ---------- fiche patient : #ph-grid et #ordo-ph-grid ---------- */
  function figureCaption(fig) {
    var cap = fig.querySelector("figcaption");
    if (!cap) return "";
    for (var i = 0; i < cap.childNodes.length; i++) {
      var n = cap.childNodes[i];
      if (n.nodeType === 3) return (n.nodeValue || "").trim();
    }
    return "";
  }
  function captionKey(capText) {
    var m = capText.match(/^\s*([^·]+?)\s*·\s*effacée le\s+(.+?)\s*$/);
    if (!m) return null;
    return m[1].trim() + "|" + m[2].trim();
  }
  function recKey(rec) {
    var label = PH_TYPES[rec.type] || "Photo";
    var ex = new Date(rec.exp || 0);
    var opt = { day: "numeric", month: "short" };
    if (ex.getFullYear() !== new Date().getFullYear()) opt.year = "numeric";
    var ds = "";
    try { ds = ex.toLocaleDateString("fr-FR", opt); } catch (eD) { ds = ""; }
    return label + "|" + ds;
  }
  /* Associe chaque figure locale à son enregistrement IndexedDB, en exigeant
     que toute la séquence (type + date d'effacement, dans l'ordre) corresponde
     aux photos d'un seul et même patient. Sinon : pas de pastille (on ne devine pas). */
  function matchFigures(figs, recs) {
    var byPid = {};
    recs.forEach(function (r) { (byPid[r.pid] = byPid[r.pid] || []).push(r); });
    Object.keys(byPid).forEach(function (pid) {
      byPid[pid].sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    });
    var figKeys = figs.map(function (f) { return captionKey(figureCaption(f)); });
    if (figKeys.some(function (k) { return !k; })) return {};
    var matches = [];
    Object.keys(byPid).forEach(function (pid) {
      var list = byPid[pid], idx = 0, picked = [];
      for (var i = 0; i < list.length && idx < figKeys.length; i++) {
        if (recKey(list[i]) === figKeys[idx]) { picked.push(list[i]); idx++; }
      }
      if (idx === figKeys.length) matches.push(picked);
    });
    if (matches.length !== 1) return {};
    var out = {};
    matches[0].forEach(function (r, i) { out[i] = r; });
    return out;
  }
  function processFicheGrid(gridId, typeFilter) {
    var grid = $(gridId);
    if (!grid) return Promise.resolve();
    var figs = qsa(grid, "figure.ph-item");
    if (!figs.length) return Promise.resolve();
    return listPhotoRecs().then(function (all) {
      var now = Date.now();
      var locals = all.filter(function (x) {
        var v = x.v;
        if (!v || !v.ct || !v.iv) return false;
        if (typeFilter && v.type !== typeFilter) return false;
        if (!typeFilter && v.type === "tx") return false;
        if (v.exp && v.exp <= now) return false; // expirée : pas de Renvoyer
        return true;
      }).map(function (x) { return x.v; });
      var localFigs = figs.filter(function (f) { return !!f.querySelector("img"); });
      var map = matchFigures(localFigs, locals);
      localFigs.forEach(function (fig, i) {
        var rec = map[i];
        if (!rec) { setBadge(fig, null); return; }
        var where = fig.querySelector(".ph-where");
        var wt = where ? (where.textContent || "") : "";
        var st = senderState(rec, wt);
        if (st === "ok" || st === "none") setBadge(fig, null);
        else setBadge(fig, st, "sender", { kind: "sender", id: rec.id });
      });
      figs.forEach(function (fig) {
        if (fig.querySelector("img")) return;
        if (!fig.querySelector(".ph-pending")) { setBadge(fig, null); return; }
        var st = receiverState("fiche:" + gridId + ":" + figureCaption(fig));
        if (st === "none") setBadge(fig, null);
        else setBadge(fig, st, "receiver", { kind: "receiver", figKey: "fiche:" + gridId + ":" + figureCaption(fig) });
      });
    });
  }

  /* ---------- transmissions : figure.tx-photo[data-photo-id] ---------- */
  function processTxFigures() {
    var figs = qsa(document, "figure.tx-photo[data-photo-id]");
    if (!figs.length) return Promise.resolve();
    return listPhotoRecs().then(function (all) {
      figs.forEach(function (fig) {
        var id = fig.getAttribute("data-photo-id") || "";
        var img = fig.querySelector("img");
        var wait = fig.querySelector(".tx-photo-wait");
        if (img) {
          var rec = findRec(all, id);
          if (!rec) { setBadge(fig, null); return; }
          if (rec.exp && rec.exp <= Date.now()) { setBadge(fig, null); return; }
          var st = senderState(rec, "");
          if (st === "ok" || st === "none") setBadge(fig, null);
          else setBadge(fig, st, "sender", { kind: "sender", id: rec.id });
        } else if (wait) {
          var t = wait.textContent || "";
          if (t.indexOf("téléchargement") !== -1 || t.indexOf("Téléchargement") !== -1) {
            var st2 = receiverState("tx:" + id);
            if (st2 === "none") setBadge(fig, null);
            else setBadge(fig, st2, "receiver", { kind: "receiver", txId: id });
          } else setBadge(fig, null); // « Photo effacée », « illisible », « gardée sur le téléphone… » : rien
        } else setBadge(fig, null);
      });
    });
  }

  /* ---------- Renvoyer / Redemander ---------- */
  function retryPhoto(btn, ctx) {
    if (isOffline()) {
      showToast("Hors ligne — réessaiera au retour du réseau.");
      return;
    }
    btn.disabled = true;
    btn.textContent = "Renvoi en cours…";
    showToast("Renvoi en cours…");
    try { window.dispatchEvent(new Event("online")); } catch (eE) {} // l'appli vide phCloudMiss et lance phCloudSync après 2 s
    showToast("Renvoi en cours…"); // l'appli affiche « Réseau de retour… » : on remet notre message
    recCache = null;
    setTimeout(function () { checkRetryResult(btn, ctx); }, RETRY_WAIT_MS);
  }
  function checkRetryResult(btn, ctx) {
    if (ctx.kind === "sender" && ctx.id) {
      recCache = null;
      listPhotoRecs().then(function (all) {
        var fresh = findRec(all, ctx.id);
        if (fresh && fresh.cu) {
          clearSeen("s:" + ctx.id);
          showToast("Photo synchronisée.");
        } else {
          showToast("Toujours pas synchronisée.");
          btn.disabled = false;
          btn.textContent = "Renvoyer";
        }
        refreshSoon();
      });
      return;
    }
    var ok = false;
    if (ctx.txId) {
      var fig = document.querySelector('figure.tx-photo[data-photo-id="' + ctx.txId + '"]');
      ok = !!(fig && fig.querySelector("img"));
    } else if (ctx.figKey) {
      var cap = ctx.figKey.split(":").slice(2).join(":");
      var grids = qsa(document, "#ph-grid figure.ph-item, #ordo-ph-grid figure.ph-item");
      for (var i = 0; i < grids.length; i++) {
        if (figureCaption(grids[i]) === cap && grids[i].querySelector("img")) { ok = true; break; }
      }
    }
    if (ok) showToast("Photo synchronisée.");
    else {
      showToast("Toujours pas synchronisée.");
      btn.disabled = false;
      btn.textContent = "Redemander";
    }
    refreshSoon();
  }

  /* ---------- correction du toast mensonger ---------- */
  function fixToastText() {
    var el = $("toast");
    if (!el) return;
    var t = el.textContent || "";
    if (t === LYING_ONE) {
      el.textContent = "Photo enregistrée sur ce téléphone. Envoi en ligne en cours…";
      return;
    }
    var m = t.match(LYING_MANY);
    if (m) el.textContent = m[1] + " photos enregistrées sur ce téléphone. Envoi en ligne en cours…";
  }

  /* ---------- boucle de rafraîchissement ---------- */
  var refreshTimer = null;
  function refreshSoon() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refreshAll();
    }, 300);
  }
  function refreshAll() {
    processFicheGrid("ph-grid", null).catch(function () {});
    processFicheGrid("ordo-ph-grid", "ordo").catch(function () {});
    processTxFigures().catch(function () {});
    fixToastText();
  }
  function injectCss() {
    var st = document.createElement("style");
    st.textContent = [
      ".ph-badge{display:block;margin-top:4px;font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;width:max-content;max-width:100%;line-height:1.35}",
      ".ph-badge-wait{color:#8a5a00;background:#fff3d6}",
      ".ph-badge-fail{color:#b3261e;background:#fdecea}",
      ".ph-retry{display:inline-block;margin-top:4px;font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px;border:1px solid #b3261e;color:#b3261e;background:#fff}",
      ".ph-retry:disabled{opacity:.55}"
    ].join("\n");
    document.head.appendChild(st);
  }
  function init() {
    if (window.__vydelPhotoSyncLoaded) return;
    window.__vydelPhotoSyncLoaded = true;
    injectCss();
    if (window.MutationObserver) {
      new MutationObserver(function () { refreshSoon(); }).observe(document.body, { childList: true, subtree: true });
      var toastEl = $("toast");
      if (toastEl) new MutationObserver(function () { fixToastText(); }).observe(toastEl, { childList: true, characterData: true, subtree: true });
    }
    window.addEventListener("online", function () { recCache = null; refreshSoon(); });
    window.addEventListener("offline", function () { refreshSoon(); });
    refreshSoon();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
