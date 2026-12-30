/* Vydel — Améliorations validées par Fabien (visuel du 17/12/2026).
   1. Reste à faire (filtre + compteur) · 2. Échéance ordonnance
   rouge/orange réglable + « Marquer comme demandé » · 3. Rappels de
   l'agent calculés sur le téléphone · 4. Bilan de fin de journée ·
   5. Appel depuis la carte patient · 6. Planning semaine.
   Fichier séparé, comme agent.js : si ce fichier a un souci, le reste
   de Vydel continue. Les données viennent d'un instantané en mémoire
   fourni par app.js (window.__vydelSnapshot), déjà déchiffrées pour
   l'affichage : rien n'est envoyé à l'extérieur, aucun appel réseau,
   envoi et chiffrement inchangés. Les seuls réglages gardés sur ce
   téléphone : seuils d'alerte ordonnance et « demandé le ». */
(function () {
  "use strict";
  if (window.__vydelAmelReady) return;

  var LS_SEUILS = "tournee.ordoSeuils";
  var LS_DEMANDE = "tournee.ordoDemande";
  var LS_RESTE = "tournee.resteAFaire";

  function lsGet(k, fb) {
    try { var v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (e) { return fb; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function seuils() {
    var s = lsGet(LS_SEUILS, null) || {};
    var rouge = Math.max(0, Math.min(30, Number(s.rouge == null ? 2 : s.rouge) || 0));
    var orange = Math.max(rouge, Math.min(60, Number(s.orange == null ? 7 : s.orange) || 7));
    return { rouge: rouge, orange: orange };
  }
  function demande() { return lsGet(LS_DEMANDE, {}) || {}; }
  function snap() {
    try { return (typeof window.__vydelSnapshot === "function") ? window.__vydelSnapshot() : null; }
    catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function quand(days) {
    if (days < 0) return "expirée il y a " + (-days) + " j";
    if (days === 0) return "expire aujourd'hui";
    if (days === 1) return "fin demain";
    return "fin dans " + days + " j";
  }
  function niveau(days) {
    if (days == null) return "";
    var s = seuils();
    if (days <= s.rouge) return "rouge";
    if (days <= s.orange) return "orange";
    return "";
  }

  /* Styles critiques embarqués (même principe que agent.js) : visibles
     même si css/app.css vient d'un ancien cache. */
  function injectCss() {
    if (document.getElementById("amel-inline-css")) return;
    var st = document.createElement("style");
    st.id = "amel-inline-css";
    st.textContent =
      ".amel-bar,.a2-bar{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 2px}" +
      ".amel-btn,.a2-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;background:#fff;border:1.5px solid #2c7a73;color:#1f5c56;border-radius:999px;min-height:40px;height:40px;padding:5px 11px;font-weight:800;cursor:pointer;font:inherit;font-size:14px;line-height:1.15;white-space:nowrap}" +
      ".amel-bar .amel-btn,.a2-bar .a2-btn{flex:1 1 0;min-width:0;padding-left:6px;padding-right:6px}" +
      ".amel-btn.on{background:#2c7a73;color:#fff}" +
      ".amel-bubble{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;border-radius:999px;background:#d64545;color:#fff;font-size:11px;font-weight:800;padding:0 5px;vertical-align:middle}" +
      ".amel-btn.on .amel-bubble{background:#fff;color:#a33b3b}" +
      "body.amel-reste-on #list .card.done{display:none!important}" +
      ".amel-tab-bubble{position:absolute;top:2px;right:8px;min-width:20px;height:20px;border-radius:999px;background:#d64545;color:#fff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;padding:0 5px}" +
      "#tab-tournee{position:relative}" +
      ".amel-call{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:44px;min-width:44px;height:44px;min-height:44px;padding:0;margin:0;border-radius:50%;background:#e6f4f1;border:1.5px solid #2c7a73;color:#1f5c56;text-decoration:none}" +
      ".amel-ordo-badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:800;margin:4px 6px 0 0}" +
      ".amel-ordo-rouge{background:#fdecec;color:#a33b3b;border:1.5px solid #d64545}" +
      ".amel-ordo-orange{background:#fff3e0;color:#9a5b00;border:1.5px solid #e8a33d}" +
      ".amel-demande{background:#fff;border:2px solid #2c7a73;color:#1f5c56;border-radius:12px;min-height:40px;padding:6px 10px;font-weight:800;cursor:pointer;font:inherit;margin-top:6px}" +
      ".amel-demande.done{background:#e6f4f1}" +
      ".amel-seuils{display:flex;gap:10px;flex-wrap:wrap;align-items:center;background:#e6f4f1;border-radius:16px;padding:10px 12px;margin:8px 0;font-weight:700;color:#1f5c56}" +
      ".amel-seuils select{font:inherit;font-weight:800;border-radius:10px;border:1.5px solid #2c7a73;padding:4px 6px;background:#fff}" +
      ".amel-panel{position:fixed;left:10px;right:10px;bottom:calc(62px + env(safe-area-inset-bottom,0px));z-index:87;max-height:min(74vh,660px);overflow:auto;background:#fff;border-radius:26px;box-shadow:0 12px 28px rgba(44,122,115,.28);padding:16px}" +
      ".amel-panel[hidden]{display:none!important}" +
      ".amel-panel h2{margin:0 36px 6px 0;color:#1f5c56}" +
      ".amel-x{position:absolute;top:10px;right:12px;width:40px;height:40px;border-radius:50%;border:2px solid #2c7a73;background:#fff;color:#1f5c56;font-size:20px;font-weight:800;cursor:pointer}" +
      ".amel-row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #e0efec}" +
      ".amel-rappels{background:#fff;border:0;border-radius:24px;padding:16px;margin:0 0 12px;color:#17352b;box-shadow:0 6px 18px rgba(12,74,65,.18)}" +
      ".amel-rappels h3{margin:0 0 8px;color:#0c5a4f;font-size:17px}.amel-rappels li{margin:6px 0;line-height:1.45}.amel-rappels p{margin:0;line-height:1.45}" +
      ".amel-rappels ul{margin:0;padding-left:18px}" +
      ".amel-week{display:flex;gap:6px;overflow-x:auto;padding:8px 2px;margin:4px 0 8px}" +
      ".amel-day{flex:1 0 92px;background:#fff;border:1.5px solid #cfe6e1;border-radius:16px;padding:8px;text-align:center}" +
      ".amel-day.today{border-color:#2c7a73;background:#e6f4f1}" +
      ".amel-day b{display:block;color:#1f5c56}" +
      ".amel-day .who{display:block;font-weight:800;margin:4px 0}" +
      ".amel-day .cnt{display:block;font-size:12px;color:#5b7a76}" +
      ".amel-week-title{font-weight:800;color:#1f5c56;margin:10px 0 0}" +
      ".amel-bilan-nav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 36px 8px 0}" +
      ".amel-bilan-nav strong{color:#1f5c56;text-transform:capitalize;text-align:center;flex:1}" +
      ".amel-bilan-arrow{width:44px;height:44px;border-radius:50%;border:2px solid #2c7a73;background:#fff;color:#1f5c56;font-size:24px;font-weight:800;cursor:pointer;flex:0 0 auto}" +
      ".amel-bilan-arrow:disabled{opacity:.3;cursor:default}" +
      ".amel-bilan-list{margin:4px 0 10px;padding-left:18px}" +
      ".amel-bilan-list li{padding:3px 0}" +
      ".amel-bilan-h{margin:12px 0 4px;color:#1f5c56}" +
      ".amel-masques{display:block;width:100%;box-sizing:border-box;margin:6px 0 2px;background:#fff3e0;border:1.5px solid #e8a33d;color:#9a5b00;border-radius:14px;padding:10px 12px;font:inherit;font-weight:800;cursor:pointer;text-align:left}" +
      ".amel-renouv{display:block;background:#2c7a73;border:0;color:#fff;border-radius:12px;min-height:42px;padding:8px 12px;font-weight:800;cursor:pointer;font:inherit;margin-top:6px}" +
      ".amel-msg{white-space:pre-wrap;background:#e6f4f1;border-radius:14px;padding:10px 12px;margin:8px 0;color:#17352b;line-height:1.45}" +
      ".amel-rel-text{width:100%;box-sizing:border-box;min-height:180px;border:1.5px solid #2c7a73;border-radius:14px;padding:10px 12px;font:inherit;line-height:1.45}" +
      ".amel-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.amel-actions button{flex:1 1 0}";
    (document.head || document.documentElement).appendChild(st);
  }
  injectCss();

  /* --- 1. Reste à faire + 4. Bilan (barre au-dessus de la tournée) --- */
  /* 30/12 : le filtre repart éteint chaque matin — on ne garde que
     l'état du jour même (ancien format booléen ignoré). */
  function resteJour() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  var resteSaved = lsGet(LS_RESTE, null);
  var resteOn = !!(resteSaved && resteSaved.jour === resteJour() && resteSaved.on);
  var bar = null, btnReste = null, btnBilan = null, bilanPanel = null, bilanOffset = 0, masquesBtn = null;

  function ensureBar() {
    var list = document.getElementById("list");
    if (!list || !list.parentNode) return;
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "amel-bar";
      bar.id = "amel-bar";
      btnReste = document.createElement("button");
      btnReste.type = "button";
      btnReste.className = "amel-btn";
      btnReste.id = "btn-reste-a-faire";
      btnReste.setAttribute("aria-pressed", "false");
      btnReste.addEventListener("click", function () {
        resteOn = !resteOn;
        lsSet(LS_RESTE, { jour: resteJour(), on: resteOn });
        refresh();
      });
      btnBilan = document.createElement("button");
      btnBilan.type = "button";
      btnBilan.className = "amel-btn";
      btnBilan.id = "btn-bilan-jour";
      btnBilan.textContent = "🤝 Relève / Bilan";
      btnBilan.addEventListener("click", function () { bilanOffset = 0; renderBilan(); bilanPanel.hidden = false; });
      bar.appendChild(btnReste);
      bar.appendChild(btnBilan);
      masquesBtn = document.createElement("button");
      masquesBtn.type = "button";
      masquesBtn.className = "amel-masques";
      masquesBtn.id = "amel-masques";
      masquesBtn.hidden = true;
      masquesBtn.addEventListener("click", function () {
        resteOn = false;
        lsSet(LS_RESTE, { jour: resteJour(), on: false });
        refresh();
      });
    }
    if (bar.parentNode !== list.parentNode || bar.nextSibling !== list) {
      list.parentNode.insertBefore(bar, list);
    }
    if (masquesBtn && (masquesBtn.parentNode !== list.parentNode || masquesBtn.nextSibling !== list)) {
      list.parentNode.insertBefore(masquesBtn, list);
    }
    if (!bilanPanel) {
      bilanPanel = document.createElement("div");
      bilanPanel.className = "amel-panel";
      bilanPanel.id = "amel-bilan";
      bilanPanel.setAttribute("role", "dialog");
      bilanPanel.setAttribute("aria-label", "Bilan de fin de journée");
      bilanPanel.hidden = true;
      document.body.appendChild(bilanPanel);
    }
  }

  function bilanIso(today, offset) {
    var p = String(today).split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + offset);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function bilanHeure(t) {
    if (!t) return "";
    var d = new Date(t);
    return " · " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function renderBilan() {
    var s = snap();
    if (!bilanPanel) return;
    if (!s || !s.unlocked) {
      bilanPanel.innerHTML = '<button type="button" class="amel-x" aria-label="Fermer">×</button><h2>🌙 Bilan du jour</h2><p>Ouvrez le cabinet pour voir le bilan.</p>';
    } else {
      if (bilanOffset > 0) bilanOffset = 0;
      var iso = bilanIso(s.today, bilanOffset);
      var day = (typeof window.__vydelBilanDay === "function") ? window.__vydelBilanDay(iso) : null;
      var isToday = bilanOffset === 0;
      var nav = '<div class="amel-bilan-nav">' +
        '<button type="button" class="amel-bilan-arrow" id="amel-bilan-prev" aria-label="Jour précédent"' + (day && iso <= day.earliest ? " disabled" : "") + '>‹</button>' +
        "<strong>" + esc(day ? day.label : iso) + (isToday ? " · aujourd'hui" : "") + "</strong>" +
        '<button type="button" class="amel-bilan-arrow" id="amel-bilan-next" aria-label="Jour suivant"' + (isToday ? " disabled" : "") + '>›</button></div>';
      var html = '<button type="button" class="amel-x" aria-label="Fermer">×</button>' +
        "<h2>🌙 Bilan du jour</h2>" + nav;
      if (day) {
        html += '<div class="amel-row"><span>Qui travaillait</span><strong>' + esc(day.who || "à définir") + "</strong></div>";
      }
      if (isToday) {
        var faits = s.todayPassages.filter(function (p) { return p.done; });
        var reste = s.todayPassages.filter(function (p) { return !p.done; });
        var ordosUrg = s.ordos.filter(function (o) { return niveau(o.days) !== ""; });
        var demain = (s.planningWeek && s.planningWeek[1]) || null;
        html +=
          '<div class="amel-row"><span>Passages faits</span><strong>' + faits.length + " / " + s.todayPassages.length + "</strong></div>" +
          '<div class="amel-row"><span>Reste à faire</span><strong>' + reste.length + (reste.length ? " · " + esc(reste.map(function (p) { return p.name; }).join(", ")) : "") + "</strong></div>" +
          '<div class="amel-row"><span>Transmissions du jour</span><strong>' + s.txToday.count + "</strong></div>" +
          '<div class="amel-row"><span>Alertes du jour</span><strong>' + s.alertes.length + (s.alertes.length ? " · " + esc(s.alertes.map(function (a) { return a.name; }).join(", ")) : "") + "</strong></div>" +
          '<div class="amel-row"><span>Ordonnances à renouveler</span><strong>' + ordosUrg.length + (ordosUrg.length ? " · " + esc(ordosUrg.map(function (o) { return o.name + " (" + quand(o.days) + ")"; }).join(", ")) : "") + "</strong></div>" +
          (demain ? '<div class="amel-row"><span>Demain</span><strong>' + esc(demain.who || "à définir") + " · " + demain.count + " passages prévus</strong></div>" : "");
      }
      if (day) {
        html += '<h3 class="amel-bilan-h">Passages faits (' + day.faits.length + ")</h3>";
        html += day.faits.length
          ? '<ul class="amel-bilan-list">' + day.faits.map(function (f) {
              return "<li>✓ " + esc(f.name) + (f.by ? " · " + esc(f.by) : "") + bilanHeure(f.t) + "</li>";
            }).join("") + "</ul>"
          : "<p>Aucun passage coché fait ce jour-là.</p>";
        html += '<h3 class="amel-bilan-h">Transmissions du jour (' + day.transmissions.length + ")</h3>";
        html += day.transmissions.length
          ? '<ul class="amel-bilan-list">' + day.transmissions.map(function (t) {
              return "<li>" + (t.from ? "<strong>" + esc(t.from) + "</strong> · " : "") +
                (t.patientName ? "[" + esc(t.patientName) + "] " : "") + esc(t.text) + bilanHeure(t.t) + "</li>";
            }).join("") + "</ul>"
          : "<p>Aucune transmission ce jour-là.</p>";
      }
      if (isToday) {
        var relFaits = s.todayPassages.filter(function (p) { return p.done; });
        var relReste = s.todayPassages.filter(function (p) { return !p.done; });
        var relOrdos = s.ordos.filter(function (o) { return niveau(o.days) !== ""; });
        var relDemain = (s.planningWeek && s.planningWeek[1]) || null;
        var relTx = day ? day.transmissions : [];
        var relText = "🤝 Relève du jour\n" +
          "Passages faits : " + relFaits.length + " / " + s.todayPassages.length +
          (relReste.length ? " · reste : " + relReste.map(function (p) { return p.name; }).join(", ") : "") + "\n" +
          "Transmissions du jour (" + relTx.length + ") :" + (relTx.length ? "\n" + relTx.map(function (t) { return "• " + (t.patientName ? "[" + t.patientName + "] " : "") + t.text; }).join("\n") : " aucune") + "\n" +
          "Ordonnances à renouveler (" + relOrdos.length + ") :" + (relOrdos.length ? " " + relOrdos.map(function (o) { return o.name + " (" + quand(o.days) + ")"; }).join(", ") : " aucune") + "\n" +
          "À surveiller demain :" + (s.alertes.length ? " " + s.alertes.map(function (a) { return a.name + " — " + a.text; }).join(" ; ") : " rien de signalé") +
          (relDemain ? "\nDemain : " + (relDemain.who || "à définir") + " · " + relDemain.count + " passages prévus" : "");
        html += '<h3 class="amel-bilan-h">🤝 Relève du jour</h3>' +
          '<div class="amel-msg" id="amel-rel-apercu">' + esc(relText) + "</div>" +
          '<textarea class="amel-rel-text" id="amel-rel-text" hidden aria-label="Modifier la relève avant envoi">' + esc(relText) + "</textarea>" +
          '<div class="amel-actions"><button type="button" class="amel-renouv" id="amel-rel-envoi">📤 Envoyer aux associés</button>' +
          '<button type="button" class="amel-demande" id="amel-rel-modif">Modifier avant envoi</button></div>';
      }
      html += isToday
        ? '<p class="hint">Calculé sur ce téléphone, rien ne sort du cabinet sans votre appui. Flèche ‹ pour les jours précédents.</p>'
        : '<p class="hint">Jour passé, lecture seule : uniquement ce qui a été enregistré ce jour-là.</p>';
      bilanPanel.innerHTML = html;
    }
    var x = bilanPanel.querySelector(".amel-x");
    if (x) x.addEventListener("click", function () { bilanPanel.hidden = true; });
    var prev = bilanPanel.querySelector("#amel-bilan-prev");
    if (prev) prev.addEventListener("click", function () { bilanOffset--; renderBilan(); });
    var next = bilanPanel.querySelector("#amel-bilan-next");
    if (next) next.addEventListener("click", function () { if (bilanOffset < 0) bilanOffset++; renderBilan(); });
    var relModif = bilanPanel.querySelector("#amel-rel-modif");
    if (relModif) relModif.addEventListener("click", function () {
      var ta = bilanPanel.querySelector("#amel-rel-text");
      var ap = bilanPanel.querySelector("#amel-rel-apercu");
      if (ta) { ta.hidden = false; ta.focus(); }
      if (ap) ap.hidden = true;
      relModif.textContent = "✏️ Modifiez le texte ci-dessus";
    });
    var relEnvoi = bilanPanel.querySelector("#amel-rel-envoi");
    if (relEnvoi) relEnvoi.addEventListener("click", function () {
      var ta = bilanPanel.querySelector("#amel-rel-text");
      var ap = bilanPanel.querySelector("#amel-rel-apercu");
      var txt = (ta && !ta.hidden) ? ta.value : (ap ? ap.textContent : "");
      if (navigator.share) navigator.share({ title: "Relève du jour", text: txt }).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { relEnvoi.textContent = "✓ Relève copiée"; }).catch(function () {});
    });
  }

  /* --- 3. Rappels dans le panneau Agent --- */
  function rappelsHtml(s) {
    var items = [];
    var reste = s.todayPassages.filter(function (p) { return !p.done; });
    if (reste.length) items.push("Reste à faire : " + reste.length + " passage" + (reste.length > 1 ? "s" : "") + " (" + esc(reste.map(function (p) { return p.name; }).join(", ")) + ").");
    s.ordos.filter(function (o) { return niveau(o.days) !== ""; }).forEach(function (o) {
      var dem = demande()[o.id];
      items.push("Ordonnance " + esc(o.name) + " : " + quand(o.days) + (dem ? " · renouvellement demandé le " + esc(dem) : " · pensez à demander le renouvellement") + ".");
    });
    s.alertes.forEach(function (a) { items.push("Alerte " + esc(a.name) + " : " + esc(a.text)); });
    var faits = s.todayPassages.filter(function (p) { return p.done; }).length;
    if (faits > 0 && !s.txToday.mine) items.push("Transmission du jour : pas encore écrite de votre côté.");
    if (!items.length) return '<div class="amel-rappels" id="amel-rappels"><h3>🔔 Rappels du jour</h3><p>Rien à signaler. Bonne tournée !</p></div>';
    return '<div class="amel-rappels" id="amel-rappels"><h3>🔔 Rappels du jour</h3><ul>' +
      items.map(function (t) { return "<li>" + t + "</li>"; }).join("") + "</ul></div>";
  }
  function ensureRappels(s) {
    var panel = document.getElementById("agent-panel");
    if (!panel || !s || !s.unlocked) return;
    var old = document.getElementById("amel-rappels");
    var tmp = document.createElement("div");
    tmp.innerHTML = rappelsHtml(s);
    var fresh = tmp.firstElementChild;
    if (old) {
      if (old.outerHTML !== fresh.outerHTML) old.parentNode.replaceChild(fresh, old);
    } else {
      var hero = panel.querySelector(".agent-hero") || panel.querySelector(".agent-head");
      if (hero && hero.nextSibling) panel.insertBefore(fresh, hero.nextSibling);
      else panel.insertBefore(fresh, panel.firstChild);
    }
  }

  /* --- 2. Échéance ordonnance : réglages + badges + demandé --- */
  function ensureSeuils() {
    var list = document.getElementById("ordos-list");
    if (!list || !list.parentNode) return;
    var box = document.getElementById("amel-seuils");
    if (!box) {
      box = document.createElement("div");
      box.className = "amel-seuils";
      box.id = "amel-seuils";
      var s = seuils();
      function opts(sel, max) {
        var h = "";
        for (var i = 0; i <= max; i++) h += '<option value="' + i + '"' + (i === sel ? " selected" : "") + ">" + i + " j</option>";
        return h;
      }
      box.innerHTML = "<span>🔴 Rouge à</span><select id=\"amel-seuil-rouge\" aria-label=\"Seuil rouge en jours\">" + opts(s.rouge, 14) + "</select>" +
        "<span>🟠 Orange à</span><select id=\"amel-seuil-orange\" aria-label=\"Seuil orange en jours\">" + opts(s.orange, 30) + "</select>" +
        "<span>avant la fin</span>";
      list.parentNode.insertBefore(box, list);
      ["amel-seuil-rouge", "amel-seuil-orange"].forEach(function (id) {
        box.querySelector("#" + id).addEventListener("change", function () {
          lsSet(LS_SEUILS, {
            rouge: Number(box.querySelector("#amel-seuil-rouge").value),
            orange: Number(box.querySelector("#amel-seuil-orange").value)
          });
          refresh();
        });
      });
    }
  }
  function ensureOrdoRows(s) {
    if (!s || !s.unlocked) return;
    var byId = {};
    s.ordos.forEach(function (o) { if (!byId[o.id]) byId[o.id] = o; });
    var dem = demande();
    Array.prototype.forEach.call(document.querySelectorAll("#ordos-list .ordos-row[data-pid]"), function (row) {
      var pid = row.getAttribute("data-pid");
      var o = byId[pid];
      var main = row.querySelector(".ordos-main") || row;
      var old = row.querySelector(".amel-ordo-zone");
      if (!o || niveau(o.days) === "") { if (old) old.remove(); return; }
      var niv = niveau(o.days);
      var html = '<span class="amel-ordo-badge amel-ordo-' + niv + '">' + (niv === "rouge" ? "🔴" : "🟠") + " " + quand(o.days) + "</span>" +
        '<button type="button" class="amel-renouv" data-pid="' + esc(pid) + '">✉️ Demander le renouvellement</button>' +
        '<div class="amel-renouv-zone" hidden></div>' +
        '<button type="button" class="amel-demande' + (dem[pid] ? " done" : "") + '" data-pid="' + esc(pid) + '">' +
        (dem[pid] ? "✓ Renouvellement demandé le " + esc(dem[pid]) : "Marquer comme demandé") + "</button>";
      if (old && old.getAttribute("data-html") === html) return;
      if (!old) {
        old = document.createElement("div");
        old.className = "amel-ordo-zone";
        main.appendChild(old);
      }
      old.innerHTML = html;
      old.setAttribute("data-html", html);
      var b = old.querySelector(".amel-demande");
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var d = demande();
        if (d[pid]) delete d[pid];
        else {
          var now = new Date();
          d[pid] = String(now.getDate()).padStart(2, "0") + "/" + String(now.getMonth() + 1).padStart(2, "0");
        }
        lsSet(LS_DEMANDE, d);
        refresh();
      });
      var rb = old.querySelector(".amel-renouv");
      if (rb) rb.addEventListener("click", function (e) {
        e.stopPropagation();
        var zone = old.querySelector(".amel-renouv-zone");
        if (!zone) return;
        if (!zone.hidden) { zone.hidden = true; return; }
        var catLab = o.cat === "bsi" ? "BSI" : o.cat === "med" ? "de médicaments" : "";
        var dateFr = o.date ? o.date.slice(8, 10) + "/" + o.date.slice(5, 7) + "/" + o.date.slice(0, 4) : "";
        var msg = "Bonjour" + (o.medecin ? " " + o.medecin : "") + ",\n\n" +
          "L'ordonnance " + catLab + " de " + o.name + " arrive à échéance le " + dateFr + " (" + quand(o.days) + ").\n" +
          "Pourriez-vous nous transmettre son renouvellement, s'il vous plaît ?\n\nMerci d'avance.\nLe cabinet infirmier";
        zone.innerHTML = '<div class="amel-msg">' + esc(msg) + "</div>" +
          '<div class="amel-actions"><button type="button" class="amel-renouv amel-partager">Partager / envoyer</button>' +
          '<button type="button" class="amel-demande amel-copier">Copier le message</button></div>';
        zone.hidden = false;
        zone.querySelector(".amel-partager").addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (navigator.share) navigator.share({ title: "Renouvellement d'ordonnance", text: msg }).catch(function () {});
          else window.location.href = "mailto:?subject=" + encodeURIComponent("Renouvellement d'ordonnance — " + o.name) + "&body=" + encodeURIComponent(msg);
        });
        zone.querySelector(".amel-copier").addEventListener("click", function (ev) {
          ev.stopPropagation();
          if (navigator.clipboard) navigator.clipboard.writeText(msg).catch(function () {});
          ev.target.textContent = "✓ Message copié";
        });
      });
    });
  }

  /* --- 5. Appel depuis la carte patient --- */
  function ensureCallButtons() {
    Array.prototype.forEach.call(document.querySelectorAll("#list .card .card-tel-row"), function (row) {
      if (row.querySelector(".amel-call")) return;
      var tel = row.querySelector("a.tel[href^='tel:']");
      if (!tel) return;
      var a = document.createElement("a");
      a.className = "amel-call";
      a.href = tel.getAttribute("href");
      a.innerHTML = "<svg width=\"19\" height=\"19\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M22 16.9v2.2a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2 4.2 2 2 0 0 1 4 2h2.2a2 2 0 0 1 2 1.7c.1.9.3 1.7.6 2.5a2 2 0 0 1-.5 2.1L7.1 9.5a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.6.5 2.5.6a2 2 0 0 1 1.7 2z\"/></svg>";
      a.setAttribute("aria-label", "Appeler");
      a.title = "Appeler";
      var host = row.querySelector(".card-tel-bubbles") || row;
      host.insertBefore(a, host.firstChild);
    });
  }

  /* --- 6. Planning semaine --- */
  /* --- Rafraîchissement général --- */
  function refresh() {
    try {
      ensureBar();
      var s = snap();
      if (resteOn && resteSaved && resteSaved.jour !== resteJour()) resteOn = false;
      if (masquesBtn) {
        var faitsN = (s && s.unlocked) ? s.todayPassages.filter(function (p) { return p.done; }).length : 0;
        masquesBtn.hidden = !(resteOn && faitsN > 0);
        if (!masquesBtn.hidden) masquesBtn.textContent = "👁 " + faitsN + " patient" + (faitsN > 1 ? "s" : "") + " fait" + (faitsN > 1 ? "s" : "") + " masqué" + (faitsN > 1 ? "s" : "") + " par le filtre. Touchez ici pour les réafficher barrés.";
      }
      var resteN = (s && s.unlocked) ? s.todayPassages.filter(function (p) { return !p.done; }).length : 0;
      document.body.classList.toggle("amel-reste-on", resteOn);
      if (btnReste) {
        btnReste.classList.toggle("on", resteOn);
        btnReste.setAttribute("aria-pressed", resteOn ? "true" : "false");
        btnReste.innerHTML = "⏳ Reste à faire" + (resteN ? '<span class="amel-bubble">' + resteN + "</span>" : "");
      }
      var tab = document.getElementById("tab-tournee");
      if (tab) {
        var bub = tab.querySelector(".amel-tab-bubble");
        if (resteN && s && s.unlocked) {
          if (!bub) { bub = document.createElement("span"); bub.className = "amel-tab-bubble"; tab.appendChild(bub); }
          bub.textContent = String(resteN);
        } else if (bub) bub.remove();
      }
      ensureCallButtons();
      ensureSeuils();
      ensureOrdoRows(s);
      ensureRappels(s);
      if (bilanPanel && !bilanPanel.hidden) renderBilan();
    } catch (e) { /* les améliorations ne doivent jamais casser Vydel */ }
  }

  refresh();
  setInterval(refresh, 1500);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") refresh();
  });
  window.__vydelAmelReady = true;
})();
