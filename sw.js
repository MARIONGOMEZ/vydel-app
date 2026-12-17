/* Vydel — cache de l’appli + veille du blob chiffré (aucun nom hors appareil). */
const CACHE = "tournee-shell-1.99.78-app";
const SHELL = [
  "./",
  "./index.html",
  "./css/app.css?v=1.99.78-app",
  "./css/leaflet.css",
  "./css/leaflet.css?v=1.99.78-app",
  "./js/app.js",
  "./js/app.js?v=1.99.78-app",
  "./js/photo-sync.js",
  "./js/photo-sync.js?v=1.99.78-app",
  "./js/agent.js",
  "./js/agent.js?v=1.99.78-app",
  "./js/ameliorations.js",
  "./js/ameliorations.js?v=1.99.78-app",
  "./js/ameliorations2.js?v=1.99.78-app",
  "./js/retour-android.js",
  "./js/retour-android.js?v=1.99.78-app",
  "./js/import.js",
  "./js/import.js?v=1.99.78-app",
  "./js/leaflet.js",
  "./js/leaflet.js?v=1.99.78-app",
  "./js/mqtt.min.js",
  "./js/mqtt.min.js?v=1.99.78-app",
  "./js/mqtt-lite.js",
  "./js/mqtt-lite.js?v=1.99.78-app",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];
const IDB_NAME = "tournee-idb";
const JSONBLOB = "https://jsonblob.com/api/jsonBlob";
const POLL_MS = 18000;

let pollTimer = null;

/* 1.99.45 : installation durcie — si l'ouverture du cache échoue
   (stockage plein, quota iOS), on continue quand même vers skipWaiting()
   sans pré-cache : un échec de stockage ne doit plus condamner
   l'activation du nouveau service worker. Le fetch réseau-d'abord
   servira les fichiers, et le cache se remplira ensuite. */
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      for (const u of SHELL) {
        /* 1.99.67 : cache "reload" — GitHub Pages envoie un cache HTTP de
           10 minutes ; sans cela, le nouveau cache pouvait ranger une
           ancienne page récupérée dans le cache HTTP du téléphone. */
        try { await cache.add(new Request(u, { cache: "reload" })); } catch (e) {}
      }
    } catch (e) {}
    await self.skipWaiting();
  })());
});

/* 1.99.44 : rechargement forcé des pages restées sur une ancienne version.
   Une page 1.99.25 ignore le message NEW_VERSION (elle ne connaît que
   REMOTE_TX / ESSAI_J2) et son bouton « Actualiser » est cassé (il efface tous
   les caches puis recharge avec l'ancien numéro) : sans ce rechargement
   forcé, elle ne bouge jamais, même avec un service worker neuf aux
   commandes. Les pages 1.99.43+ répondent UPDATE_ACK (ou DONT_NAVIGATE si
   une fiche est ouverte) et se rechargent toutes seules ; on ne recharge
   de force que les pages présentes à l'activation qui n'ont pas répondu,
   2 s après le message, et seulement la page de l'appli (racine /
   index.html). Le brouillon d'une fiche est enregistré à chaque frappe,
   donc un rechargement forcé ne perd qu'au plus la frappe en cours.
   WindowClient.navigate() n'existe pas partout : on vérifie avant.
   1.99.45 : si navigate() manque, une notification unique propose
   d'ouvrir l'appli (repli ci-dessous). */
const updAckedIds = new Set();
const updSeenIds = new Set();
const updNotifiedIds = new Set(); /* 1.99.45 : notification de repli envoyée une seule fois par version */

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim()).then(() => startWatch()).then(() => {
      /* 1.99.43 : prévenir les pages ouvertes que le nouveau service worker
         a pris le contrôle, pour qu'elles se mettent à jour toutes seules. */
      return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
        list.forEach((c) => {
          try { updSeenIds.add(c.id); } catch (e) {}
          try { c.postMessage({ type: "NEW_VERSION", ver: CACHE }); } catch (e) {}
        });
      });
    }).then(() => new Promise((resolve) => {
      setTimeout(() => {
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
          list.forEach((c) => {
            try {
              if (!updSeenIds.has(c.id)) return; /* page chargée après l'activation : déjà neuve */
              if (updAckedIds.has(c.id)) return; /* elle s'en occupe elle-même */
              let p = "";
              try { p = new URL(c.url).pathname; } catch (e) {}
              if (p !== "/" && !p.endsWith("/index.html")) return;
              if (typeof c.navigate === "function") {
                const fresh = new URL("./index.html?t=" + Date.now(), c.url).href;
                c.navigate(fresh);
              } else if (!updNotifiedIds.has(c.id)) {
                /* 1.99.45 : navigate() absent (vieux iOS) — on ne peut pas
                   recharger la page de force ; une notification unique
                   propose d'ouvrir l'appli, ce qui la relance à froid
                   sous le nouveau service worker. Le gestionnaire
                   notificationclick existant ouvre alors l'appli. */
                updNotifiedIds.add(c.id);
                var _np = null;
                try {
                  _np = self.registration.showNotification("Vydel", {
                    body: "Nouvelle version installée — touchez pour l'ouvrir",
                    icon: "./icons/icon-192.png",
                    badge: "./icons/icon-192.png",
                    tag: "vydel-update-1.99.78-app",
                    renotify: false,
                    data: { k: "", tab: "tournee" }
                  });
                } catch (e) {}
                if (_np && _np.catch) _np.catch(function () {});
              }
            } catch (e) {}
          });
          updSeenIds.clear();
          updAckedIds.clear();
          resolve();
        }).catch(() => resolve());
      }, 2000);
    }))
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Version check: network only, jamais de cache stale (sinon la fenêtre MAJ ne sort pas)
  if (url.searchParams.has("tourneeCheck") || (url.searchParams.has("t") && url.pathname.endsWith(".html") && req.mode !== "navigate")) {
    event.respondWith(fetch(req, { cache: "no-store" }));
    return;
  }
  const isDoc = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/") || url.pathname === "" || url.pathname.endsWith("/js/app.js") || url.pathname.endsWith("/js/import.js") || url.pathname.endsWith("/js/agent.js") || url.pathname.endsWith("/js/ameliorations.js") || url.pathname.endsWith("/js/retour-android.js") || url.pathname.endsWith("/js/photo-sync.js") || url.pathname.endsWith("/sw.js") || url.pathname.endsWith("/css/app.css");
  /* 1.99.43 : la page et ses scripts ne doivent jamais venir d'un cache HTTP
     périmé — on va au réseau à chaque fois, avec repli sur le cache de
     l'appli si le réseau est coupé (hors-ligne). Les autres fichiers
     gardent leur comportement (cache d'abord, réseau en tâche de fond). */
  const net = (isDoc ? fetch(req, { cache: "no-store" }) : fetch(req)).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((cache) => cache.put(req, copy));
    }
    return res;
  });
  if (isDoc || req.mode === "navigate") {
    event.respondWith(net.catch(async () => {
      const cached = await caches.match(req) || await caches.match("./index.html") || await caches.match("./");
      return cached || Response.error();
    }));
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => net.catch(() => cached).then((res) => res || cached))
  );
});

self.addEventListener("message", (event) => {
  const msg = event.data || {};
  if (msg.type === "START_WATCH") startWatch();
  if (msg.type === "STOP_WATCH") stopWatch();
  if (msg.type === "NOTIFY" && msg.body) {
    /* 1.99.37 : l'appli n'envoie pas le type ici (showSysNotif) ; on déduit
       l'onglet du tag ("tournee-tx" → Transmissions) ou du libellé
       ("Nouveau message…" → Messages), sinon la Tournée par défaut. */
    var nTag = String(msg.tag || "tournee");
    var nBody = String(msg.body || "");
    var nTab = (nTag.indexOf("planning") !== -1 || nBody.toLowerCase().indexOf("planning") !== -1) ? "planning" : ((nTag.indexOf("tx") !== -1 || nBody.toLowerCase().indexOf("transmission") !== -1)
      ? "transmissions"
      : (nBody.indexOf("Nouveau message") === 0 ? "messages" : "tournee"));
    event.waitUntil(self.registration.showNotification(msg.title || "Vydel", {
      body: msg.body,
      icon: "./icons/icon-192.png",
      badge: "./icons/icon-192.png",
      tag: nTag,
      renotify: true,
      data: { k: "", tab: nTab }
    }));
  }
  if (msg.type === "SKIP_WAIT") self.skipWaiting();
  /* 1.99.44 : la page dit qu'elle gère la mise à jour elle-même
     (UPDATE_ACK : elle se recharge ; DONT_NAVIGATE : une fiche est ouverte,
     elle affiche la fenêtre) — le service worker ne la recharge pas de force. */
  if ((msg.type === "UPDATE_ACK" || msg.type === "DONT_NAVIGATE") && event.source && event.source.id) {
    try { updAckedIds.add(event.source.id); } catch (e) {}
  }
});

/* Notifications push (1.99.3) : le serveur n’envoie que le type ("tx" | "msg"), jamais de nom ni de texte. */
const PUSH_TEXT = {
  tx: "Nouvelle transmission dans ton cabinet",
  msg: "Nouveau message dans ton cabinet",
  fait: "Passage fait dans ton cabinet",
  alerte: "Nouvelle alerte dans ton cabinet",
  /* 1.99.61 : photo ajoutée (fiche : ordonnance, plaie… ; ou transmission avec photo), transmission modifiée — type seul, aucun nom */
  photo: "Nouvelle photo dans ton cabinet",
  txphoto: "Nouvelle photo dans les transmissions de ton cabinet",
  txmod: "Transmission modifiée dans ton cabinet",
  planning: "Planning modifié dans ton cabinet",
  /* 1.99.8 : envoyé par le serveur des essais deux jours avant la fin de l’essai de 14 jours */
  essai2: "Attention, il vous reste deux jours pour utiliser Vydel. Notez qu'à la fin de ces deux jours, l'application sera bloquée et vous avez 30 jours pour récupérer vos données."
};
/* 1.99.37 : deep-link des notifications — chaque type ouvre son onglet.
   L'alerte s'affiche en rouge sur la carte du passage, dans la Tournée ;
   la transmission va dans Transmissions, le message dans Messages.
   Aucun nom ni texte patient n'est ajouté : seul le type (k) voyage. */
const TAB_FOR_K = { tx: "transmissions", msg: "messages", fait: "tournee", alerte: "tournee", essai2: "tournee", photo: "tournee", txphoto: "transmissions", txmod: "transmissions", planning: "planning" };
function tabForNotif(data) {
  const d = (data && typeof data === "object") ? data : {};
  const t = String(d.tab || "");
  if (t === "tournee" || t === "transmissions" || t === "planning" || t === "messages") return t;
  return TAB_FOR_K[String(d.k || "")] || "tournee";
}
self.addEventListener("push", (event) => {
  /* 1.99.67 : une notification réveille le service worker même appli
     fermée — on en profite pour demander au navigateur de vérifier
     s'il existe un service worker plus récent. Il s'installera tout
     seul (skipWaiting + claim) et rechargera les pages ouvertes. */
  try { event.waitUntil(self.registration.update().catch(() => {})); } catch (e) {}
  let k = "";
  try { k = (event.data && event.data.json() || {}).k || ""; } catch (e) {}
  const body = PUSH_TEXT[k] || "Du nouveau dans ton cabinet";
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    clients.forEach((c) => {
      try { c.postMessage({ type: k === "essai2" ? "ESSAI_J2" : (k === "msg" ? "REMOTE_MSG" : (k === "fait" ? "REMOTE_FAIT" : (k === "planning" ? "REMOTE_PLANNING" : "REMOTE_TX"))) }); } catch (e) {}
    });
    await self.registration.showNotification("Vydel", {
      body: body,
      icon: "./icons/icon-192.png",
      badge: "./icons/icon-192.png",
      tag: "tournee-push-" + (PUSH_TEXT[k] ? k : "x"),
      renotify: true,
      data: { k: k }
    });
    if (k !== "essai2" && k !== "fait") await bumpAppBadge();
  })());
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const p = await idbGet("push");
    if (!p || !p.g || !p.url) return;
    /* 1.99.35 : tous les cabinets suivis par ce téléphone, pas seulement le dernier ouvert */
    const gs = (Array.isArray(p.gs) && p.gs.length ? p.gs : [p.g]).filter((x) => /^[0-9a-f]{64}$/.test(String(x))).slice(-8);
    const vk = await fetch(p.url + "/vapid", { cache: "no-store" }).then((r) => r.json());
    const s = String(vk.k).replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "===".slice((s.length + 3) % 4));
    const key = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) key[i] = bin.charCodeAt(i);
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    await Promise.all(gs.map((g) => fetch(p.url + "/sub", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ g: g, sub: { endpoint: j.endpoint, keys: j.keys } }) }).catch(() => null)));
  })().catch(() => {}));
});

/* 1.99.37 : toucher une notification ouvre l'onglet du type reçu.
   Appli déjà ouverte : on la ramène au premier plan et on lui envoie
   { type: "OPEN_TAB", tab } (reçu dans js/import.js, qui simule un clic
   sur le bouton de l'onglet). Appli fermée : on l'ouvre avec ./#tab=<onglet>,
   lu au démarrage par js/import.js, qui attend le déverrouillage si besoin. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const tab = tabForNotif(event.notification.data);
  const url = "./#tab=" + tab;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      /* On privilégie la fenêtre de l'appli (racine ou index.html),
         pour ne pas envoyer le message à une autre page (ex. essai). */
      let target = null;
      for (const c of list) {
        if (c.url && "focus" in c) {
          if (!target) target = c;
          try {
            const p = new URL(c.url).pathname;
            if (p === "/" || p.endsWith("/index.html")) { target = c; break; }
          } catch (e) {}
        }
      }
      if (target) {
        try { target.postMessage({ type: "OPEN_TAB", tab: tab }); } catch (e) {}
        return target.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});

function startWatch() {
  stopWatch();
  pollTimer = setInterval(() => {
    tick().catch(() => {});
  }, POLL_MS);
}

function stopWatch() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet(key) {
  return idbOpen().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readonly");
        const r = tx.objectStore("kv").get(key);
        r.onsuccess = () => {
          db.close();
          resolve(r.result);
        };
        r.onerror = () => reject(r.error);
      })
  );
}

function idbPut(key, val) {
  return idbOpen().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(val, key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      })
  );
}

function unb64(str) {
  const s = atob(str);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

async function decryptEnvelope(env, aesKey) {
  const iv = unb64(env.iv);
  const ct = unb64(env.ct);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
  return JSON.parse(new TextDecoder().decode(pt));
}

function todayISO() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + m + "-" + day;
}

function faitIds(data) {
  const day = todayISO();
  const ids = [];
  const done = (data && data.done) || {};
  Object.keys(done).forEach((id) => {
    if (done[id] && done[id].d === day) ids.push(id);
  });
  ids.sort();
  return ids;
}

function recHasTxContent(rec) {
  if (!rec) return false;
  if (String(rec.text || "").trim()) return true;
  return (rec.voices || []).some((v) => v && v.id && !v.deletedAt);
}

function maxTxStamp(data) {
  let max = 0;
  const tx = (data && data.transmissions) || {};
  Object.keys(tx).forEach((day) => {
    const rec = tx[day];
    if (!recHasTxContent(rec)) return;
    const t = rec.updatedAt || 0;
    if (t > max) max = t;
  });
  const ptx = (data && data.patientTx) || {};
  Object.keys(ptx).forEach((pid) => {
    const days = ptx[pid] || {};
    Object.keys(days).forEach((day) => {
      const rec = days[day];
      if (!rec || !String(rec.text || "").trim()) return;
      const t = rec.updatedAt || 0;
      if (t > max) max = t;
    });
  });
  return max;
}

function maxOtherMsgT(data, myName) {
  let max = 0;
  ((data && data.messages) || []).forEach((m) => {
    if (!m || m.deletedAt) return;
    if (myName && m.from === myName) return;
    const t = m.t || 0;
    if (t > max) max = t;
  });
  return max;
}

function displayName(p) {
  return ((p.prenom || "") + " " + (p.nom || "")).trim() || "Passage";
}

async function tick() {
  const aesKey = await idbGet("cryptoKey");
  const watch = (await idbGet("watch")) || {};
  if (!aesKey || !watch.blobId) return;
  const share = watch.blobUrl || (JSONBLOB + "/" + encodeURIComponent(watch.blobId));
  const res = await fetch(share, {
    headers: { Accept: "application/json" }
  });
  if (!res.ok) return;
  const env = await res.json();
  if (!env || !env.ct || !env.iv) return;
  const data = await decryptEnvelope(env, aesKey);
  const ids = faitIds(data);
  const names = {};
  (data.patients || []).forEach((p) => {
    if (p && p.id) names[p.id] = displayName(p);
  });
  const day = todayISO();
  let prev = Array.isArray(watch.lastFait) ? watch.lastFait.slice() : [];
  if (watch.day && watch.day !== day) prev = ids.slice();
  const seen = {};
  prev.forEach((id) => { seen[id] = true; });
  const grown = ids.filter((id) => !seen[id]);
  const remoteTx = maxTxStamp(data);
  const prevTx = typeof watch.lastTx === "number" ? watch.lastTx : null;
  const txNewer = prevTx !== null && remoteTx > prevTx;
  const remoteMsg = maxOtherMsgT(data, watch.myName || "");
  const prevMsg = typeof watch.lastMsg === "number" ? watch.lastMsg : null;
  const msgNewer = prevMsg !== null && remoteMsg > prevMsg;
  watch.lastFait = ids;
  watch.names = {}; /* 1.91 : plus de noms en clair dans IndexedDB */
  watch.day = day;
  watch.lastTx = Math.max(watch.lastTx || 0, remoteTx);
  watch.lastMsg = Math.max(watch.lastMsg || 0, remoteMsg);
  await idbPut("watch", watch);
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const focused = clients.some((c) => c.focused);
  if (grown.length) {
    const label = grown.map((id) => names[id] || "Passage");
    const body = label.length === 1
      ? label[0] + " — fait"
      : label.length + " passages cochés : " + label.join(", ");
    clients.forEach((c) => {
      try { c.postMessage({ type: "REMOTE_FAIT", ids: grown }); } catch (e) {}
    });
    if (!focused) await showFaitNotif(body);
  }
  if (txNewer) {
    clients.forEach((c) => {
      try { c.postMessage({ type: "REMOTE_TX" }); } catch (e) {}
    });
    if (!focused) { await showTxNotif(); await bumpAppBadge(); }
  }
  if (msgNewer) {
    clients.forEach((c) => {
      try { c.postMessage({ type: "REMOTE_MSG" }); } catch (e) {}
    });
    if (!focused) { await showMsgNotif(); await bumpAppBadge(); }
  }
}


function bumpAppBadge() {
  try {
    if (self.navigator && self.navigator.setAppBadge) {
      return self.navigator.setAppBadge();
    }
  } catch (e) {}
  return Promise.resolve();
}

function showFaitNotif(body) {
  return self.registration.showNotification("Vydel", {
    body: body,
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: "tournee-fait",
    renotify: true,
    data: { k: "fait" }
  });
}

function showTxNotif() {
  return self.registration.showNotification("Vydel", {
    body: "Nouvelle transmission",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: "tournee-tx",
    renotify: true,
    data: { k: "tx" }
  });
}

function showMsgNotif() {
  return self.registration.showNotification("Vydel", {
    body: "Nouveau message",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: "tournee-msg",
    renotify: true,
    data: { k: "msg" }
  });
}

