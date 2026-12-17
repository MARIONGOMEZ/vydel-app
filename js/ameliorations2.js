/* Vydel — Améliorations validées par Fabien le 17/12/2026 (visuel 13,
   sans la 5 « dupliquer un passage ») :
   1 mode voiture gros boutons + dicter · 2 photo ordonnance guidée
   (cadre + netteté) · 3 relève remplaçant · 4 recherche globale ·
   6 code couleur par associé · 8 modèles de transmission · 9 qui est sur
   la tournée · 10 alerte passage oublié · 11 note épinglée cabinet ·
   12 historique patient simple · 13 mode hors ligne clair.
   Fichier séparé : un souci ici ne casse pas Vydel. Données lues sur
   ce téléphone (window.__vydelSnapshot2), aucun envoi externe. */
(function () {
  "use strict";
  if (window.__vydelAmel2Ready) return;
  var LS_OUBLI = "tournee.oubliHeure";
  var COLORS = ["#2c7a73", "#7a4fa3", "#c26d1b", "#2b6cb0", "#b03a5b", "#4a7a1f", "#8a5a00", "#0f766e"];
  function snap() { try { return window.__vydelSnapshot2 ? window.__vydelSnapshot2() : null; } catch (e) { return null; } }
  function act() { return window.__vydelActions || {}; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function fold(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  var PEOPLE_COLORS = {};
  function colorOf(name) {
    var custom = PEOPLE_COLORS[fold(name)];
    if (custom) return custom;
    var known = { marion: "#2c7a73", cedric: "#7a4fa3", audrey: "#c26d1b", julien: "#2b6cb0" };
    var f = fold(name);
    if (known[f]) return known[f];
    var colors = ["#a33a5c", "#4d7c3a", "#8a6d1d", "#465fa3", "#a0522d", "#2f6f6a"];
    var h = 0;
    for (var i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) >>> 0;
    return colors[h % colors.length];
  }
  function dot(name) { return '<span class="a2-dot" style="background:' + colorOf(name) + '"></span>'; }
  function lsGet(k, fb) { try { var v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (e) { return fb; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function injectCss() {
    if (document.getElementById("a2-css")) return;
    var st = document.createElement("style"); st.id = "a2-css";
    st.textContent =
      ".amel-bar,.a2-bar{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 2px}" +
      ".amel-btn,.a2-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:5px;background:#fff;border:1.5px solid #2c7a73;color:#1f5c56;border-radius:999px;min-height:40px;height:40px;padding:5px 11px;font-weight:800;cursor:pointer;font:inherit;font-size:14px;line-height:1.15;white-space:nowrap}" +
      ".amel-bar .amel-btn,.a2-bar .a2-btn{flex:1 1 0;min-width:0;padding-left:6px;padding-right:6px}" +
      "#a2-global-results{background:#fff;border:1.5px solid #cfe6e1;border-radius:16px;padding:8px 12px;margin:6px 0}" +
      "#a2-global-results[hidden]{display:none!important}" +
      "#a2-global-results h3{margin:8px 0 2px;color:#1f5c56;font-size:15px}" +
      ".a2-plan-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 2px;width:100%;box-sizing:border-box}" +
      ".a2-plan-chip{box-sizing:border-box;flex:1 1 18%;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:2px solid transparent;color:#fff;border-radius:999px;min-height:44px;padding:8px 4px;font-weight:800;cursor:pointer;font:inherit;font-size:15px;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".a2-plan-chip.on{box-shadow:inset 0 0 0 2px #fff,0 0 0 3px #173b37}.a2-plan-chip.on::before{content:\"✓ \"}" +
      ".a2-note{background:#fff8ec;border:1.5px solid #e8a33d;border-radius:16px;padding:10px 12px;margin:8px 0;color:#5c4300}" +
      ".a2-note b{color:#9a5b00}.a2-note button{margin-left:8px}" +
      ".a2-oubli{background:#fdecec;border:1.5px solid #d64545;border-radius:16px;padding:10px 12px;margin:8px 0;color:#7a1f1f}" +
      ".a2-offline{background:#333;color:#fff;border-radius:16px;padding:10px 12px;margin:8px 0;font-weight:700}" +
      ".a2-panel{position:fixed;left:10px;right:10px;bottom:calc(62px + env(safe-area-inset-bottom,0px));z-index:88;max-height:min(78vh,680px);overflow:auto;background:#fff;border-radius:26px;box-shadow:0 12px 28px rgba(44,122,115,.30);padding:16px}" +
      ".a2-panel[hidden]{display:none!important}.a2-panel h2{margin:0 36px 8px 0;color:#1f5c56}" +
      ".a2-x{position:absolute;top:10px;right:12px;width:40px;height:40px;border-radius:50%;border:2px solid #2c7a73;background:#fff;color:#1f5c56;font-size:20px;font-weight:800;cursor:pointer}" +
      ".a2-row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #e0efec;align-items:center}" +
      ".a2-dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;vertical-align:-1px}" +
      ".a2-search{width:100%;box-sizing:border-box;font:inherit;padding:12px;border:2px solid #2c7a73;border-radius:14px;margin:6px 0 10px}" +
      ".a2-res{display:block;width:100%;text-align:left;background:#e6f4f1;border:1.5px solid #cfe6e1;border-radius:14px;padding:10px 12px;margin:6px 0;font:inherit;cursor:pointer}" +
      ".a2-res small{display:block;color:#40665f}" +
      ".a2-tpl{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}" +
      ".a2-tpl button{background:#e6f4f1;border:1.5px solid #2c7a73;color:#1f5c56;border-radius:999px;padding:7px 11px;font-weight:700;cursor:pointer;font:inherit;font-size:14px}" +
      ".a2-big{display:block;width:100%;min-height:64px;font-size:20px;font-weight:900;border-radius:18px;border:0;background:#2c7a73;color:#fff;margin:10px 0;cursor:pointer;font:inherit}" +
      "#car-mode .car-btn,#car-mode .car-go{min-height:72px!important;font-size:21px!important}" +
      ".a2-guide{position:fixed;inset:0;z-index:120;background:#111;color:#fff;display:flex;flex-direction:column}" +
      ".a2-guide[hidden]{display:none!important}.a2-guide video{flex:1;width:100%;object-fit:cover;min-height:0}" +
      ".a2-frame{position:absolute;left:6%;right:6%;top:16%;bottom:24%;border:4px solid #7fe3d4;border-radius:18px;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,.35)}" +
      ".a2-guide-bar{padding:14px;display:flex;gap:10px}.a2-guide-bar button{flex:1;min-height:60px;font-size:18px;font-weight:900;border-radius:16px;border:0;cursor:pointer;font:inherit}" +
      ".a2-sharp{border-radius:14px;padding:10px 12px;margin:8px 0;font-weight:700}.a2-sharp.ok{background:#e6f4f1;color:#1f5c56}.a2-sharp.warn{background:#fff3e0;color:#9a5b00}";
    (document.head || document.documentElement).appendChild(st);
  }

  var panel = null, panelKind = "";
  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement("section");
    panel.className = "a2-panel"; panel.id = "a2-panel"; panel.hidden = true;
    panel.setAttribute("role", "dialog");
    document.body.appendChild(panel);
    return panel;
  }
  function openPanel(kind, title, bodyHtml) {
    ensurePanel(); panelKind = kind;
    panel.innerHTML = '<button type="button" class="a2-x" aria-label="Fermer">×</button><h2>' + esc(title) + "</h2>" + bodyHtml;
    panel.hidden = false;
    panel.querySelector(".a2-x").addEventListener("click", function () { panel.hidden = true; panelKind = ""; });
    return panel;
  }
  function row(l, r) { return '<div class="a2-row"><span>' + l + "</span><strong>" + r + "</strong></div>"; }

  /* 3. Relève remplaçant */
  function showReleve() {
    var s = snap(); if (!s || !s.unlocked) return;
    var reste = s.todayEntries.filter(function (e) { return !e.done; });
    var faits = s.todayEntries.filter(function (e) { return e.done; });
    var h = "";
    if (s.note && s.note.text) h += '<div class="a2-note"><b>📌 Note du cabinet :</b> ' + esc(s.note.text) + "</div>";
    h += "<h3>Passages restants (" + reste.length + ")</h3>";
    h += reste.length ? reste.map(function (e) {
      return row(esc(e.name) + (e.cr ? " · " + esc(e.cr) : "") + (e.alerte ? " · ⚠️ " + esc(e.alerte) : ""), e.tel ? '<a href="tel:' + esc(e.tel.replace(/[^+\d]/g, "")) + '">📞</a>' : "");
    }).join("") : "<p>Tournée terminée 🎉</p>";
    h += "<h3>Déjà faits (" + faits.length + ")</h3>" + (faits.map(function (e) {
      return row("✓ " + esc(e.name), e.doneBy ? dot(e.doneBy) + esc(e.doneBy) : "");
    }).join("") || "<p>Aucun pour l'instant.</p>");
    h += "<h3>Alertes du jour</h3>" + (s.alertes.length ? s.alertes.map(function (a) { return row("⚠️ " + esc(a.name), esc(a.text)); }).join("") : "<p>Aucune.</p>");
    h += "<h3>Ordonnances à renouveler</h3>" + (s.ordos.filter(function (o) { return o.days <= 14; }).map(function (o) {
      return row(esc(o.name), o.days < 0 ? "expirée" : o.days === 0 ? "expire aujourd'hui" : "fin dans " + o.days + " j");
    }).join("") || "<p>Rien sous 14 jours.</p>");
    h += "<h3>Transmissions récentes</h3>" + (s.txRecent.slice(0, 8).map(function (t) {
      return '<div class="a2-row"><span>' + esc(t.dayLabel) + (t.from ? " · " + dot(t.from) + esc(t.from) : "") + (t.patientName ? " · " + esc(t.patientName) : "") + "<br>" + esc(t.text) + "</span></div>";
    }).join("") || "<p>Aucune.</p>");
    openPanel("releve", "🤝 Relève remplaçant", h);
  }

  /* 4. Recherche globale, fusionnée dans le champ du haut :
     un seul champ cherche patients (nom + adresse), ordonnances
     (échéance affichée, « ordonnance » accepté) et transmissions
     (texte, patient, auteur). La pilule « Recherche » en doublon
     sous la note du cabinet est retirée. */
  function renderGlobalResults() {
    var input = document.getElementById("search");
    var box = document.getElementById("a2-global-results");
    if (!input || !box) return;
    var q = fold(input.value.trim());
    var s = snap();
    if (q.length < 2 || !s || !s.unlocked) {
      box.hidden = true; box.innerHTML = ""; box.removeAttribute("data-h");
      return;
    }
    var patients = s.patients.filter(function (x) {
      return fold(x.name + " " + x.adresse).indexOf(q) >= 0 ||
        (x.ordoDays != null && fold(x.name + " ordonnance").indexOf(q) >= 0);
    }).slice(0, 10);
    var txs = s.txAll.filter(function (t) {
      return fold(t.text + " " + (t.patientName || "") + " " + (t.from || "")).indexOf(q) >= 0;
    }).slice(0, 10);
    var h = "";
    if (patients.length) {
      h += "<h3>Patients et ordonnances</h3>";
      patients.forEach(function (x) {
        h += '<button type="button" class="a2-res" data-open="' + esc(x.id) + '">👤 ' + esc(x.name) +
          "<small>" + esc(x.adresse || "") +
          (x.ordoDays != null ? " · ordonnance : " + (x.ordoDays < 0 ? "expirée" : x.ordoDays === 0 ? "expire aujourd'hui" : "fin dans " + x.ordoDays + " j") : "") +
          "</small></button>";
      });
    }
    if (txs.length) {
      h += "<h3>Transmissions</h3>";
      txs.forEach(function (t) {
        h += '<button type="button" class="a2-res" data-tx="1">✉️ ' + esc(t.text.slice(0, 120)) +
          "<small>" + esc(t.dayLabel) + (t.from ? " · " + esc(t.from) : "") +
          (t.patientName ? " · " + esc(t.patientName) : "") + "</small></button>";
      });
    }
    if (!h) h = "<p>Aucun résultat pour cette recherche.</p>";
    if (box.getAttribute("data-h") === h) { box.hidden = false; return; }
    box.setAttribute("data-h", h);
    box.innerHTML = h;
    box.hidden = false;
    Array.prototype.forEach.call(box.querySelectorAll("[data-open]"), function (b) {
      b.addEventListener("click", function () {
        box.hidden = true;
        if (act().openPatient) act().openPatient(b.getAttribute("data-open"));
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-tx]"), function (b) {
      b.addEventListener("click", function () {
        box.hidden = true;
        var t = document.getElementById("tab-transmissions");
        if (t) t.click();
      });
    });
  }
  function ensureGlobalSearch() {
    var input = document.getElementById("search");
    var row = document.getElementById("search-row");
    if (!input || !row || !row.parentNode) return;
    input.placeholder = "🔎 Patient, transmission, ordonnance…";
    if (!document.getElementById("a2-global-results")) {
      var box = document.createElement("div");
      box.id = "a2-global-results";
      box.hidden = true;
      box.setAttribute("aria-live", "polite");
      row.parentNode.insertBefore(box, row.nextSibling);
      input.addEventListener("input", renderGlobalResults);
    }
    renderGlobalResults();
  }

  /* 9. Qui est sur la tournée */
  function showQui() {
    var s = snap(); if (!s || !s.unlocked) return;
    var now = Date.now();
    var h = "<h3>Présence</h3>" + (s.people.length ? s.people.map(function (x) {
      var mins = x.lastSeen ? Math.round((now - x.lastSeen) / 60000) : null;
      var vu = mins == null ? "jamais vu" : mins < 3 ? "en ligne" : mins < 60 ? "vu il y a " + mins + " min" : "vu il y a " + Math.round(mins / 60) + " h";
      return row(dot(x.name) + esc(x.name) + (x.role === "admin" ? " · administratrice" : ""), vu);
    }).join("") : "<p>Personne pour l'instant.</p>");
    h += "<h3>Qui a fait quel passage aujourd'hui</h3>" + (s.todayEntries.filter(function (e) { return e.done; }).map(function (e) {
      return row("✓ " + esc(e.name), e.doneBy ? dot(e.doneBy) + esc(e.doneBy) : "—");
    }).join("") || "<p>Aucun passage coché.</p>");
    h += "<h3>Reste à faire</h3>" + (s.todayEntries.filter(function (e) { return !e.done; }).map(function (e) {
      return row(esc(e.name), e.cr ? esc(e.cr) : "");
    }).join("") || "<p>Tournée terminée 🎉</p>");
    openPanel("qui", "👥 Qui est sur la tournée", h);
  }

  /* Barre d'actions + note épinglée (11) + oubli (10) + hors ligne (13) */
  function ensureBar(s) {
    var list = document.getElementById("list");
    if (!list || !list.parentNode) return;
    var wrap = document.getElementById("a2-wrap");
    if (!wrap) {
      wrap = document.createElement("div"); wrap.id = "a2-wrap";
      wrap.innerHTML = '<div id="a2-offline"></div><div id="a2-note"></div><div id="a2-oubli"></div>' +
        '<div class="a2-bar">' +
        '<button type="button" class="a2-btn" id="a2-btn-releve">🤝 Relève</button>' +
        '<button type="button" class="a2-btn" id="a2-btn-qui">👥 Qui est là</button></div>';
      var amelBar = document.getElementById("amel-bar");
      if (amelBar && amelBar.parentNode) amelBar.parentNode.insertBefore(wrap, amelBar.nextSibling);
      else list.parentNode.insertBefore(wrap, list);
      wrap.querySelector("#a2-btn-releve").addEventListener("click", showReleve);
      wrap.querySelector("#a2-btn-qui").addEventListener("click", showQui);
    }
    if (!s || !s.unlocked) return;
    /* 13 hors ligne clair */
    var off = wrap.querySelector("#a2-offline");
    var offHtml = (s.sync && s.sync.k === "off")
      ? '<div class="a2-offline">📴 Hors ligne — tout reste lisible et modifiable. ' +
        (s.sync.n ? s.sync.n + " changement(s) partiront au retour du réseau." : "Synchronisation automatique au retour du réseau.") + "</div>" : "";
    if (off.getAttribute("data-h") !== offHtml) { off.innerHTML = offHtml; off.setAttribute("data-h", offHtml); }
    /* 11 note épinglée */
    var noteBox = wrap.querySelector("#a2-note");
    var note = s.note || {};
    var noteHtml = "";
    if (note.text) noteHtml = '<div class="a2-note"><b>📌 Note du cabinet :</b> ' + esc(note.text) +
      (note.by ? " <small>(" + esc(note.by) + ")</small>" : "") +
      (s.isAdmin ? '<button type="button" class="a2-btn" id="a2-note-edit">Modifier</button> <button type="button" class="a2-btn" id="a2-note-del">Retirer</button>' : "") + "</div>";
    else if (s.isAdmin) noteHtml = '<div class="a2-note"><b>📌 Note du cabinet :</b> aucune. <button type="button" class="a2-btn" id="a2-note-edit">Ajouter</button></div>';
    if (noteBox.getAttribute("data-h") !== noteHtml) {
      noteBox.innerHTML = noteHtml; noteBox.setAttribute("data-h", noteHtml);
      var eb = noteBox.querySelector("#a2-note-edit");
      if (eb) eb.addEventListener("click", function () {
        var cur = (snap() && snap().note && snap().note.text) || "";
        var p = openPanel("note", "📌 Note épinglée du cabinet",
          '<p>Visible par tout le cabinet en haut de la tournée (code portail, consigne du jour…). Modifiable par l\'administratrice.</p>' +
          '<textarea id="a2-note-text" class="a2-search" rows="3" maxlength="240" placeholder="Ex. Code portail 1234 · penser aux clés">' + esc(cur) + "</textarea>" +
          '<button type="button" class="a2-big" id="a2-note-save">Enregistrer la note</button>' +
          (cur ? '<button type="button" class="a2-big" id="a2-note-del2" style="background:#d64545">Retirer la note</button>' : ""));
        p.querySelector("#a2-note-save").addEventListener("click", function () {
          if (act().setNote) act().setNote(p.querySelector("#a2-note-text").value.trim());
          panel.hidden = true; setTimeout(refresh, 400);
        });
        var db = p.querySelector("#a2-note-del2");
        if (db) db.addEventListener("click", function () {
          if (!window.confirm("Retirer la note du cabinet ?")) return;
          if (act().setNote) act().setNote("");
          panel.hidden = true; setTimeout(refresh, 400);
        });
      });
      var delBtn = noteBox.querySelector("#a2-note-del");
      if (delBtn) delBtn.addEventListener("click", function () {
        if (!window.confirm("Retirer la note du cabinet ?")) return;
        if (act().setNote) act().setNote("");
        setTimeout(refresh, 400);
      });
    }
    /* 10 passage oublié */
    var oubliBox = wrap.querySelector("#a2-oubli");
    var heure = lsGet(LS_OUBLI, "12:00");
    var nowD = new Date();
    var nowHM = String(nowD.getHours()).padStart(2, "0") + ":" + String(nowD.getMinutes()).padStart(2, "0");
    var oublies = (nowHM >= heure) ? s.todayEntries.filter(function (e) { return !e.done && e.half === "am"; }) : [];
    var oubliHtml = oublies.length
      ? '<div class="a2-oubli"><b>⏰ Passage(s) du matin pas encore coché(s) :</b> ' +
        oublies.map(function (e) { return esc(e.name); }).join(", ") +
        '<br><label>Me prévenir à partir de <input type="time" id="a2-oubli-heure" value="' + esc(heure) + '"></label></div>' : "";
    if (oubliBox.getAttribute("data-h") !== oubliHtml) {
      oubliBox.innerHTML = oubliHtml; oubliBox.setAttribute("data-h", oubliHtml);
      var hi = oubliBox.querySelector("#a2-oubli-heure");
      if (hi) hi.addEventListener("change", function () { lsSet(LS_OUBLI, hi.value || "12:00"); refresh(); });
    }
  }

  /* 8. Modèles de transmission */
  var TEMPLATES = ["Pansement fait.", "Injection faite.", "Tension relevée :", "Prise de sang faite.", "Patient vu, tout va bien.", "À revoir demain :"];
  function ensureTemplates() {
    ["tx-rapide-text", "f-tx"].forEach(function (id) {
      var ta = document.getElementById(id);
      if (!ta || ta.getAttribute("data-a2-tpl")) return;
      ta.setAttribute("data-a2-tpl", "1");
      var bar = document.createElement("div"); bar.className = "a2-tpl";
      bar.innerHTML = TEMPLATES.map(function (t) { return '<button type="button">' + esc(t) + "</button>"; }).join("");
      ta.parentNode.insertBefore(bar, ta.nextSibling);
      Array.prototype.forEach.call(bar.querySelectorAll("button"), function (b) {
        b.addEventListener("click", function () {
          var cur = ta.value.trim();
          ta.value = (cur ? cur + " " : "") + b.textContent + " ";
          ta.focus();
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        });
      });
    });
  }

  /* 6. Code couleur : planning + semaine + présence */
  function colorize() {
    Array.prototype.forEach.call(document.querySelectorAll(".plan-who, .amel-day .who"), function (el) {
      var label = el.getAttribute("data-a2-name") || el.textContent;
      var name = label.replace(/\s*\(remplaçant\)\s*/, "").trim();
      if (!name || name === "à définir") return;
      var color = colorOf(name);
      if (el.getAttribute("data-a2-c") === color) return;
      el.setAttribute("data-a2-name", label);
      el.setAttribute("data-a2-c", color);
      el.innerHTML = dot(name) + esc(label);
    });
  }

  /* 1. Mode voiture : gros bouton dicter + progression */
  function ensureCar(s) {
    var car = document.getElementById("car-mode");
    if (!car) return;
    if (!document.getElementById("btn-car-dicter")) {
      var ref = document.getElementById("btn-car-skip");
      var b = document.createElement("button");
      b.type = "button"; b.className = "btn car-btn"; b.id = "btn-car-dicter";
      b.textContent = "🎤 Dicter transmission";
      if (ref && ref.parentNode) ref.parentNode.appendChild(b);
      b.addEventListener("click", function () { if (act().carTx) act().carTx(); });
    }
    if (s && s.unlocked && !car.hidden) {
      var done = s.todayEntries.filter(function (e) { return e.done; }).length;
      var left = document.getElementById("car-left");
      if (left && s.todayEntries.length) left.textContent = done + " / " + s.todayEntries.length + " faits · " + (s.todayEntries.length - done) + " restant(s)";
    }
  }

  /* 2. Photo ordonnance guidée + netteté */
  var guideStream = null;
  function stopGuide() {
    if (guideStream) { guideStream.getTracks().forEach(function (t) { t.stop(); }); guideStream = null; }
    var g = document.getElementById("a2-guide"); if (g) g.hidden = true;
  }
  function sharpness(canvas) {
    try {
      var w = 160, h = Math.max(1, Math.round(canvas.height * w / canvas.width));
      var c = document.createElement("canvas"); c.width = w; c.height = h;
      var ctx = c.getContext("2d"); ctx.drawImage(canvas, 0, 0, w, h);
      var d = ctx.getImageData(0, 0, w, h).data, sum = 0, n = 0;
      for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
        var i = (y * w + x) * 4;
        var lap = 4 * d[i] - d[i - 4] - d[i + 4] - d[i - w * 4] - d[i + w * 4];
        sum += lap * lap; n++;
      }
      return n ? sum / n : 0;
    } catch (e) { return -1; }
  }
  function showSharp(score) {
    var anchor = document.getElementById("ordo-ph-msg") || document.getElementById("btn-ordo-ph-add");
    if (!anchor || !anchor.parentNode) return;
    var old = document.getElementById("a2-sharp"); if (old) old.remove();
    var div = document.createElement("div");
    div.id = "a2-sharp";
    var ok = score >= 120;
    div.className = "a2-sharp " + (ok ? "ok" : "warn");
    div.textContent = score < 0 ? "Photo rangée dans cette fiche. Vérifiez qu'elle est lisible."
      : ok ? "✅ Photo nette, rangée dans cette fiche."
      : "⚠️ Photo peut-être floue : vérifiez-la dans la fiche, reprenez-la si le texte n'est pas lisible.";
    anchor.parentNode.insertBefore(div, anchor.nextSibling);
  }
  function openGuide() {
    var add = document.getElementById("btn-ordo-ph-add");
    if (add) add.click(); /* fixe le type « ordonnance » et la fiche courante */
    var g = document.getElementById("a2-guide");
    if (!g) {
      g = document.createElement("div"); g.id = "a2-guide"; g.className = "a2-guide"; g.hidden = true;
      g.innerHTML = '<p style="padding:14px;margin:0;font-weight:800">📄 Placez l\'ordonnance dans le cadre, bien à plat, sans reflet.</p>' +
        '<video id="a2-guide-video" autoplay playsinline muted></video><div class="a2-frame"></div>' +
        '<div class="a2-guide-bar"><button type="button" id="a2-guide-cancel" style="background:#444;color:#fff">Annuler</button>' +
        '<button type="button" id="a2-guide-shot" style="background:#2c7a73;color:#fff">📷 Prendre la photo</button></div>';
      document.body.appendChild(g);
      g.querySelector("#a2-guide-cancel").addEventListener("click", stopGuide);
      g.querySelector("#a2-guide-shot").addEventListener("click", function () {
        var video = g.querySelector("#a2-guide-video");
        if (!video.videoWidth) { stopGuide(); fallbackCamera(); return; }
        var canvas = document.createElement("canvas");
        canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        canvas.getContext("2d").drawImage(video, 0, 0);
        var score = sharpness(canvas);
        canvas.toBlob(function (blob) {
          stopGuide();
          if (!blob) { fallbackCamera(); return; }
          var file = new File([blob], "ordonnance.jpg", { type: "image/jpeg" });
          var inp = document.getElementById("ph-input");
          try {
            var dt = new DataTransfer(); dt.items.add(file);
            inp.files = dt.files;
            inp.dispatchEvent(new Event("change", { bubbles: true }));
            showSharp(score);
          } catch (e) { fallbackCamera(); }
        }, "image/jpeg", 0.85);
      });
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { fallbackCamera(); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }).then(function (stream) {
      guideStream = stream;
      g.hidden = false;
      g.querySelector("#a2-guide-video").srcObject = stream;
    }).catch(function () { fallbackCamera(); });
  }
  function fallbackCamera() {
    var src = document.querySelector("#ordo-ph-source [data-ph-src='camera']");
    if (src) src.click();
  }
  function ensureGuideBtn() {
    var add = document.getElementById("btn-ordo-ph-add");
    if (!add || document.getElementById("btn-ordo-ph-guide")) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "btn btn-primary"; b.id = "btn-ordo-ph-guide";
    b.textContent = "📷 Photo guidée (cadre + netteté)";
    add.parentNode.insertBefore(b, add);
    b.addEventListener("click", openGuide);
  }

  /* 12. Historique patient simple, dans l'onglet Transmissions de la fiche */
  function ensureHistory(s) {
    var pane = document.getElementById("fp-tx");
    if (!pane || pane.hidden || !s || !s.unlocked) return;
    var pid = act().currentPatientId ? act().currentPatientId() : "";
    var box = document.getElementById("a2-history");
    if (!box) {
      box = document.createElement("div"); box.id = "a2-history";
      pane.appendChild(box);
    }
    var hist = (s.historyByPatient || {})[pid] || [];
    var txs = (s.txByPatient || {})[pid] || [];
    var html = "<h3 class=\"fiche-h\">Historique simple</h3><p class=\"hint\">Derniers passages et transmissions. Pas un dossier médical.</p>" +
      (hist.slice(0, 10).map(function (h) {
        return row((h.done ? "✓ " : "· ") + esc(h.dayLabel), h.by ? dot(h.by) + esc(h.by) : "");
      }).join("") || "<p>Aucun passage enregistré.</p>") +
      (txs.slice(0, 6).map(function (t) {
        return '<div class="a2-row"><span>' + esc(t.dayLabel) + (t.from ? " · " + esc(t.from) : "") + "<br>" + esc(t.text) + "</span></div>";
      }).join(""));
    var key = pid + "|" + html.length + "|" + (hist[0] ? hist[0].day : "");
    if (box.getAttribute("data-k") !== key) { box.innerHTML = html; box.setAttribute("data-k", key); }
  }

  /* Planning : prénoms du cabinet à toucher (un tap remplit le champ
     du jour choisi) ; la saisie libre reste possible en complément.
     Prénoms lus dans les données du cabinet (roster + présence,
     « Développeur » déjà exclu de l'instantané) : personne inventée. */
  function ensurePlanChips(s) {
    var input = document.getElementById("plan-name");
    if (!input || !input.parentNode || !s || !s.unlocked) return;
    var seen = {}, people = [];
    (s.people || []).forEach(function (p) {
      var name = p && p.name ? String(p.name).trim() : "";
      if (!name || seen[fold(name)]) return;
      seen[fold(name)] = 1;
      people.push({ name: name, admin: p.role === "admin" });
    });
    people.sort(function (a, b) {
      if (a.admin !== b.admin) return a.admin ? -1 : 1;
      return a.name.localeCompare(b.name, "fr");
    });
    var box = document.getElementById("a2-plan-chips");
    if (!people.length) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement("div");
      box.id = "a2-plan-chips"; box.className = "a2-plan-chips";
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", "Prénoms du cabinet : touchez un prénom pour enregistrer qui travaille ce jour");
      input.parentNode.insertBefore(box, input.nextSibling);
    }
    var sig = people.map(function (p) { return p.name + ":" + colorOf(p.name); }).join("|");
    if (box.getAttribute("data-sig") !== sig) {
      box.setAttribute("data-sig", sig);
      box.innerHTML = people.map(function (p) {
        return '<button type="button" class="a2-plan-chip" data-name="' + esc(p.name) + '" aria-pressed="false" style="background:' + colorOf(p.name) + ';border-color:' + colorOf(p.name) + '">' + esc(p.name) + "</button>";
      }).join("");
      Array.prototype.forEach.call(box.querySelectorAll(".a2-plan-chip"), function (b) {
        b.addEventListener("click", function () {
          input.value = b.getAttribute("data-name") || "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          if (input.blur) input.blur();
          var save = document.getElementById("btn-plan-save");
          if (save) save.click();
        });
      });
    }
    var cur = fold(input.value.trim());
    Array.prototype.forEach.call(box.querySelectorAll(".a2-plan-chip"), function (b) {
      var on = fold(b.getAttribute("data-name") || "") === cur && cur !== "";
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function refresh() {
    try {
      injectCss();
      var s = snap();
      PEOPLE_COLORS = (s && s.peopleColors) || {};
      ensureGlobalSearch();
      ensureBar(s);
      ensurePlanChips(s);
      ensureTemplates();
      colorize();
      ensureCar(s);
      ensureGuideBtn();
      ensureHistory(s);
    } catch (e) { /* ne jamais casser Vydel */ }
  }
  refresh();
  setInterval(refresh, 1500);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") refresh(); });
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
  window.__vydelAmel2Ready = true;
})();
