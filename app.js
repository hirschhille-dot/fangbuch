/* Fangbuch – Oberfläche, Speicher (lokal + Supabase), GPS, Wetter, Karte, Auswertung */
(function () {
  "use strict";
  const F = window.FB;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmt = (v, d = 1) => v == null || isNaN(v) ? "–" : Number(v).toFixed(d).replace(".", ",");
  const dDE = iso => iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(2, 4) : "–";
  function show(el, text, err) { el.textContent = text; el.classList.remove("hidden"); el.classList.toggle("err", !!err); }

  /* ================= Speicher ================= */
  const TABLES = ["spots", "sessions", "catches", "plans"];
  const COLS = {
    spots: ["id", "lat", "lon", "country", "water", "zone", "depth", "struct", "notes"],
    plans: ["id", "lat", "lon", "country", "water", "place", "name", "permit", "checked", "target", "notes", "created"],
    sessions: ["id", "date", "start_time", "end_time", "spots", "country", "live", "attempts", "note", "weather", "extra_misses", "lat", "lon"],
    catches: ["id", "session", "date", "time", "spot", "country", "lat", "lon", "result", "species", "cm", "lure", "size", "color", "weight", "rig", "setup", "retrieve", "tempo", "bite",
      "water_temp", "air_temp", "pressure", "pressure_trend", "humidity", "wind_speed", "wind_dir", "wind_gust", "cloud_cover", "precip", "weather_code", "weather_status", "weather_src",
      "sunset", "light", "moon", "moon_ill", "release", "capture", "notes", "raw", "lure_type", "lure_action", "color_class", "clarity"]
  };
  const LS = { data: "fb.data.v1", queue: "fb.queue.v1", synced: "fb.syncedUser", newcols: "fb.newcolsMissing", plans: "fb.plansMissing" };
  /* Tabelle „plans“ (geplante Stellen). Fehlt sie in Supabase noch, bleiben die Stellen lokal und werden später hochgeladen. */
  let plansMissing = localStorage.getItem(LS.plans) === "1";
  const isMissingTable = e => { const m = String((e && e.message) || ""); return /plans/.test(m) && /does not exist|could not find|schema cache/i.test(m); };
  function setPlansMissing(v) {
    plansMissing = v;
    if (v) { localStorage.setItem(LS.plans, "1"); banner("Hinweis: In Supabase fehlt noch die Tabelle für geplante Stellen. Führe einmal supabase/update-planung.sql aus. Bis dahin bleiben sie nur auf diesem Gerät.", true); }
    else localStorage.removeItem(LS.plans);
  }
  /* Neue Spalten (Vorhersage). Fehlen sie in Supabase noch, wird ohne sie synchronisiert und später nachgeholt. */
  const NEWCOLS = { catches: ["lure_type", "lure_action", "color_class", "clarity"] };
  let newColsMissing = localStorage.getItem(LS.newcols) === "1";
  const strip = (t, o) => { if (newColsMissing && NEWCOLS[t]) NEWCOLS[t].forEach(k => delete o[k]); return o; };
  let D = { spots: [], sessions: [], catches: [], plans: [] }, Q = [];
  let SB = null, USER = null, flushing = false;
  try { const x = JSON.parse(localStorage.getItem(LS.data)); if (x) D = Object.assign(D, x); } catch (e) { }
  try { Q = JSON.parse(localStorage.getItem(LS.queue)) || []; } catch (e) { Q = []; }
  function saveLocal() { try { localStorage.setItem(LS.data, JSON.stringify(D)); localStorage.setItem(LS.queue, JSON.stringify(Q)); } catch (e) { banner("Speicher auf dem Gerät ist voll oder gesperrt.", true); } }
  function clean(t, row) { const o = {}; COLS[t].forEach(k => { if (row[k] !== undefined) o[k] = row[k]; }); return o; }
  function enqueue(t, op, id) { Q = Q.filter(q => !(q.t === t && q.id === id)); Q.push({ t, op, id }); }
  function put(t, row, opts = {}) {
    const i = D[t].findIndex(r => r.id === row.id);
    if (i >= 0) D[t][i] = Object.assign({}, D[t][i], row); else D[t].push(row);
    enqueue(t, "up", row.id); saveLocal(); if (!opts.quiet) render(); flush();
  }
  function del(t, id) { D[t] = D[t].filter(r => r.id !== id); enqueue(t, "del", id); saveLocal(); render(); flush(); }
  async function flush() {
    if (!SB || !USER || !navigator.onLine || flushing) { setSync(); return; }
    flushing = true; setSync();
    while (true) {
      const q = Q.find(x => !(x.t === "plans" && plansMissing)); if (!q) break;
      try {
        if (q.op === "up") {
          const row = D[q.t].find(r => r.id === q.id);
          if (row) {
            let { error } = await SB.from(q.t).upsert(strip(q.t, { ...clean(q.t, row), user_id: USER.id }), { onConflict: "user_id,id" });
            if (error && NEWCOLS[q.t] && !newColsMissing && NEWCOLS[q.t].some(k => String(error.message || "").includes(k))) {
              newColsMissing = true; localStorage.setItem(LS.newcols, "1");
              banner("Hinweis: In Supabase fehlen die neuen Spalten für die Vorhersage. Führe einmal supabase/update-vorhersage.sql aus. Bis dahin bleiben die neuen Felder nur auf diesem Gerät.", true);
              ({ error } = await SB.from(q.t).upsert(strip(q.t, { ...clean(q.t, row), user_id: USER.id }), { onConflict: "user_id,id" }));
            }
            if (error && q.t === "plans" && isMissingTable(error)) { setPlansMissing(true); continue; }
            if (error) throw error;
          }
        } else {
          const { error } = await SB.from(q.t).delete().eq("id", q.id);
          if (error && q.t === "plans" && isMissingTable(error)) { setPlansMissing(true); continue; }
          if (error) throw error;
        }
        Q.splice(Q.indexOf(q), 1); saveLocal();
      } catch (e) { flushing = false; setSync("Sync-Fehler: " + (e.message || e)); return; }
    }
    flushing = false; setSync();
  }
  async function pull() {
    if (!SB || !USER || !navigator.onLine) return;
    for (const t of TABLES) {
      const { data, error } = await SB.from(t).select("*");
      if (error && t === "plans" && isMissingTable(error)) { if (!plansMissing) setPlansMissing(true); continue; }
      if (error) { setSync("Laden fehlgeschlagen: " + error.message); return; }
      if (t === "plans" && plansMissing) { setPlansMissing(false); D.plans.forEach(r => enqueue("plans", "up", r.id)); }
      const pending = new Set(Q.filter(q => q.t === t).map(q => q.id));
      const local = D[t].filter(r => pending.has(r.id));
      const deleted = new Set(Q.filter(q => q.t === t && q.op === "del").map(q => q.id));
      const prev = new Map(D[t].map(r => [r.id, r]));
      D[t] = data.filter(r => !pending.has(r.id) && !deleted.has(r.id)).map(r => {
        const o = clean(t, r); const p = prev.get(r.id);
        if (p && NEWCOLS[t]) NEWCOLS[t].forEach(k => { if (o[k] == null && p[k] != null) o[k] = p[k]; });
        return o;
      }).concat(local);
    }
    saveLocal(); render();
  }
  function setSync(err) {
    const el = $("syncState");
    if (err) { el.textContent = "Sync-Fehler"; el.title = err; return; }
    if (!SB) { el.textContent = "nur lokal"; return; }
    if (!USER) { el.textContent = "nicht angemeldet"; return; }
    if (!navigator.onLine) { el.textContent = Q.length ? `offline · ${Q.length} wartend` : "offline"; return; }
    el.textContent = flushing ? "synchronisiere …" : (Q.length ? `${Q.length} wartend` : "synchron");
  }
  function nextId(t, prefix, width) {
    let mx = 0; D[t].forEach(x => { const m = String(x.id).match(new RegExp("^" + prefix + "(\\d+)$")); if (m) mx = Math.max(mx, +m[1]); });
    return prefix + String(mx + 1).padStart(width, "0");
  }
  function nextSpotId(cc) {
    const pre = cc === "DE" ? "DE-HI-" : cc + "-"; let mx = 0;
    D.spots.forEach(s => { if (s.id.startsWith(pre)) { const n = parseInt(s.id.slice(pre.length)); if (!isNaN(n)) mx = Math.max(mx, n); } });
    return pre + F.pad(mx + 1);
  }
  const spotById = id => D.spots.find(s => s.id === id);
  const activeSession = () => D.sessions.find(s => s.live && s.date && !s.end_time);
  function banner(t, err) { show($("banner"), t, err); clearTimeout(banner.t); banner.t = setTimeout(() => $("banner").classList.add("hidden"), 7000); }

  /* ================= Supabase ================= */
  async function initAuth() {
    const C = window.FB_CONFIG || {};
    if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY || !window.supabase) { $("authInfo").textContent = "Cloud-Sync ist noch nicht eingerichtet (config.js). Die App speichert alles auf diesem Gerät."; $("authForm").classList.add("hidden"); setSync(); return; }
    SB = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await SB.auth.getSession(); await onUser(data.session ? data.session.user : null);
    SB.auth.onAuthStateChange((_e, sess) => { const u = sess ? sess.user : null; if ((u && u.id) !== (USER && USER.id)) onUser(u); });
  }
  async function onUser(u) {
    USER = u;
    $("authForm").classList.toggle("hidden", !!u); $("authOut").classList.toggle("hidden", !u);
    $("authInfo").textContent = u ? "Angemeldet als " + u.email + ". Deine Daten werden mit der Cloud abgeglichen." : "Melde dich an, damit deine Daten auf allen Geräten gleich sind.";
    setSync();
    if (!u) return;
    if (localStorage.getItem(LS.synced) !== u.id) {
      TABLES.forEach(t => D[t].forEach(r => enqueue(t, "up", r.id)));
      localStorage.setItem(LS.synced, u.id); saveLocal();
    }
    if (newColsMissing) {
      const { error } = await SB.from("catches").select(NEWCOLS.catches.join(",")).limit(1);
      if (!error) { newColsMissing = false; localStorage.removeItem(LS.newcols); D.catches.forEach(r => { if (NEWCOLS.catches.some(k => r[k] != null)) enqueue("catches", "up", r.id); }); saveLocal(); }
    }
    await flush(); await pull(); await flush();
  }
  $("btnLogin").addEventListener("click", async () => {
    if (!SB) return; const { error } = await SB.auth.signInWithPassword({ email: $("au-mail").value.trim(), password: $("au-pw").value });
    if (error) show($("authMsg"), "Anmeldung fehlgeschlagen: " + error.message, true); else show($("authMsg"), "Angemeldet.");
  });
  $("btnSignup").addEventListener("click", async () => {
    if (!SB) return; const { error } = await SB.auth.signUp({ email: $("au-mail").value.trim(), password: $("au-pw").value, options: { emailRedirectTo: location.href.split("#")[0] } });
    if (error) show($("authMsg"), "Konto anlegen fehlgeschlagen: " + error.message, true);
    else show($("authMsg"), "Konto angelegt. Bestätige den Link in der E-Mail und melde dich dann hier an.");
  });
  $("btnLogout").addEventListener("click", async () => { if (SB) await SB.auth.signOut(); onUser(null); });
  $("btnSync").addEventListener("click", async () => { await flush(); await pull(); await flush(); banner("Synchronisiert."); });
  window.addEventListener("online", () => { flush().then(pull).then(backfill); });
  window.addEventListener("offline", () => setSync());

  /* ================= GPS ================= */
  let lastPos = null;
  function getPos(timeout = 15000) {
    return new Promise((res, rej) => {
      if (!navigator.geolocation) return rej(new Error("Dieses Gerät kann keinen Standort liefern."));
      navigator.geolocation.getCurrentPosition(p => { lastPos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), t: Date.now() }; res(lastPos); },
        e => rej(new Error(e.code === 1 ? "Standortzugriff verweigert. Erlaube ihn in den Browser-Einstellungen." : "Standort nicht gefunden. Versuch es draußen noch einmal.")),
        { enableHighAccuracy: true, timeout, maximumAge: 20000 });
    });
  }

  /* ================= Session ================= */
  let pendingPos = null;
  $("btnStart").addEventListener("click", async () => {
    const b = $("btnStart"); b.disabled = true; $("gpsState").textContent = "Suche Standort …";
    try {
      const p = await getPos(); $("gpsState").textContent = `GPS ±${p.acc} m`;
      const n = F.nearestSpot(D.spots, p);
      if (n && n.d <= Math.max(30, p.acc)) await beginSession(n.spot.id, p, `Spot ${n.spot.id} erkannt (${Math.round(n.d)} m entfernt).`);
      else {
        pendingPos = p;
        const near = n ? spotById(n.spot.id) : null;
        $("ns-country").value = near ? (near.country || "DE") : "DE";
        $("ns-id").value = nextSpotId($("ns-country").value);
        $("ns-water").value = near && n.d < 3000 ? (near.water || "") : "";
        $("ns-zone").value = near && n.d < 300 ? (near.zone || "") : "";
        $("newSpotMsg").textContent = n ? `Neuer Platz: ${Math.round(n.d)} m vom nächsten Spot (${n.spot.id}) entfernt.` : "Erster Spot an dieser Stelle.";
        $("sessNone").classList.add("hidden"); $("newSpot").classList.remove("hidden");
      }
    } catch (e) { $("gpsState").textContent = ""; banner(e.message + " Du kannst den Spot auch von Hand wählen.", true); }
    b.disabled = false;
  });
  $("ns-country").addEventListener("change", () => $("ns-id").value = nextSpotId($("ns-country").value));
  $("btnCancelSpot").addEventListener("click", () => { $("newSpot").classList.add("hidden"); render(); });
  $("btnSaveSpot").addEventListener("click", async () => {
    const id = $("ns-id").value.trim(); if (!id) return banner("Bitte eine Spot-ID eingeben.", true);
    if (spotById(id)) return banner("Diese Spot-ID gibt es schon.", true);
    if (!pendingPos) return banner("Kein Standort vorhanden.", true);
    put("spots", { id, lat: +pendingPos.lat.toFixed(6), lon: +pendingPos.lon.toFixed(6), country: $("ns-country").value, water: $("ns-water").value.trim(), zone: $("ns-zone").value.trim() || "Neu",
      depth: $("ns-depth").value ? +$("ns-depth").value : null, struct: $("ns-struct").value.trim() });
    $("newSpot").classList.add("hidden");
    await beginSession(id, pendingPos, `Spot ${id} angelegt.`);
  });
  $("btnStartManual").addEventListener("click", () => { const id = $("s-spot").value; if (!id) return; beginSession(id, null, "", $("s-start").value); });
  async function beginSession(spotId, p, msg, start) {
    const sp = spotById(spotId); const id = nextId("sessions", "S", 4);
    const s = { id, date: F.todayISO(), start_time: start || F.nowHM(), end_time: null, spots: [spotId], country: sp.country || "DE", live: true, attempts: [], note: "", weather: null, lat: p ? p.lat : sp.lat, lon: p ? p.lon : sp.lon, extra_misses: 0 };
    put("sessions", s); $("f-spot").value = spotId; banner((msg ? msg + " " : "") + "Session " + id + " läuft.");
    try { const w = await F.fetchWeather(s.lat, s.lon, s.date, s.start_time); put("sessions", { id, weather: w }); }
    catch (e) { banner("Wetter gerade nicht abrufbar. Es wird nachgetragen, sobald du online bist.", true); }
  }
  $("btnEnd").addEventListener("click", () => { const a = activeSession(); if (a) put("sessions", { id: a.id, end_time: F.nowHM() }); });

  /* ================= Fang melden ================= */
  let editId = null;
  function fillForm(v) {
    const set = (id, val) => { if (val !== null && val !== undefined && val !== "") $(id).value = val; };
    set("f-result", v.result); set("f-species", v.species); set("f-cm", v.cm); set("f-time", v.time); set("f-lure", v.lure); set("f-size", v.size); set("f-color", v.color);
    set("f-weight", v.weight); set("f-rig", v.rig); set("f-setup", v.setup); set("f-retrieve", v.retrieve); set("f-tempo", v.tempo); set("f-bite", v.bite);
    set("f-wt", v.waterTemp ?? v.water_temp); set("f-release", v.release); set("f-notes", v.notes);
    set("f-ltype", v.lure_type); set("f-lact", v.lure_action); set("f-ccls", v.color_class); set("f-clar", v.clarity);
    prefillClasses();
  }
  /* Köderart, Ködertyp und Farbklasse aus Köder/Montage/Farbe vorbelegen, solange du sie nicht selbst gewählt hast */
  const CLS_FIELDS = [["f-ltype", "lure_type"], ["f-lact", "lure_action"], ["f-ccls", "color_class"]];
  function prefillClasses() {
    const g = F.classify({ lure: $("f-lure").value, rig: $("f-rig").value, color: $("f-color").value });
    CLS_FIELDS.forEach(([id, k]) => { if (!$(id).dataset.user && g[k]) $(id).value = g[k]; });
  }
  ["f-lure", "f-rig", "f-color"].forEach(id => $(id).addEventListener("input", prefillClasses));
  ["f-ltype", "f-lact", "f-ccls"].forEach(id => $(id).addEventListener("change", () => $(id).dataset.user = "1"));
  function lastClarity() { const c = D.catches.filter(x => x.clarity && x.date === F.todayISO()).sort((a, b) => (b.time || "").localeCompare(a.time || ""))[0]; return c ? c.clarity : ""; }
  function resetForm() {
    ["c-text", "f-species", "f-cm", "f-lure", "f-size", "f-color", "f-weight", "f-rig", "f-retrieve", "f-bite", "f-notes"].forEach(i => $(i).value = "");
    ["f-ltype", "f-lact", "f-ccls"].forEach(id => { $(id).value = ""; delete $(id).dataset.user; }); $("f-clar").value = lastClarity();
    $("f-tempo").value = ""; $("f-setup").value = lastSetup(); $("f-result").value = "Gelandet"; $("f-release").value = "Zurückgesetzt"; $("f-time").value = F.nowHM();
    editId = null; $("catchTitle").textContent = "Fang oder Biss melden"; $("btnDelete").classList.add("hidden"); $("btnCancelEdit").classList.add("hidden");
  }
  function lastSetup() { const c = D.catches.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))[0]; return c ? (c.setup || "") : ""; }
  $("btnParse").addEventListener("click", () => {
    const v = F.parse($("c-text").value); fillForm(v);
    banner(Object.keys(v).length ? "Felder ausgefüllt. Kurz prüfen, dann speichern." : "Nichts erkannt. Füll die Felder bitte selbst aus.", !Object.keys(v).length);
  });
  $("btnCancelEdit").addEventListener("click", resetForm);
  $("btnSave").addEventListener("click", async () => {
    const b = $("btnSave");
    const result = $("f-result").value, species = $("f-species").value.trim();
    if (result === "Gelandet" && (!species || !$("f-cm").value)) return show($("saveMsg"), "Für einen Fang bitte Fischart und Länge angeben.", true);
    let spot = spotById($("f-spot").value);
    if (!spot) return show($("saveMsg"), "Bitte zuerst einen Spot wählen oder eine Session starten.", true);
    b.disabled = true;
    const a = activeSession(); const old = editId ? D.catches.find(c => c.id === editId) : null;
    const date = old ? old.date : (a ? a.date : F.todayISO()); const time = $("f-time").value || F.nowHM();
    let pos = null;
    if (!old && a) { try { pos = await getPos(8000); } catch (e) { pos = null; } }
    if (pos) {
      const n = F.nearestSpot(D.spots, pos);
      if (n && n.d <= Math.max(30, pos.acc) && n.spot.id !== spot.id) { spot = n.spot; $("f-spot").value = spot.id; }
      else if (n && n.d > Math.max(40, pos.acc * 1.5) && confirm(`Du bist ${Math.round(n.d)} m vom nächsten Spot (${n.spot.id}) entfernt. Hier einen neuen Spot anlegen?`)) {
        const sid = nextSpotId(spot.country || "DE");
        put("spots", { id: sid, lat: +pos.lat.toFixed(6), lon: +pos.lon.toFixed(6), country: spot.country || "DE", water: spot.water || "", zone: n.d < 300 ? spot.zone : "Neu", depth: null, struct: "" }, { quiet: true });
        spot = spotById(sid);
        if (a && !(a.spots || []).includes(sid)) put("sessions", { id: a.id, spots: (a.spots || []).concat([sid]) }, { quiet: true });
      }
    }
    const st = F.sunTimes(spot.lat, spot.lon, date); const mo = F.moon(date, time);
    const num = id => $(id).value === "" ? null : +$(id).value;
    const row = {
      id: old ? old.id : nextId("catches", "F", 4), session: old ? old.session : (a ? a.id : null), date, time, spot: spot.id, country: spot.country || "DE",
      lat: pos ? +pos.lat.toFixed(6) : (old ? old.lat : spot.lat), lon: pos ? +pos.lon.toFixed(6) : (old ? old.lon : spot.lon),
      result, species: species || null, cm: result === "Gelandet" ? num("f-cm") : null, lure: $("f-lure").value.trim(), size: num("f-size"), color: $("f-color").value.trim(), weight: num("f-weight"),
      rig: $("f-rig").value.trim(), setup: $("f-setup").value, retrieve: $("f-retrieve").value.trim(), tempo: $("f-tempo").value, bite: $("f-bite").value.trim(), water_temp: num("f-wt"),
      release: result === "Gelandet" ? $("f-release").value : "", notes: $("f-notes").value.trim(), raw: $("c-text").value.trim() || (old ? old.raw : ""),
      sunset: F.m2hm(st.su), light: F.lightPhase(time, st), moon: mo.name, moon_ill: mo.ill, capture: old ? old.capture : "Live",
      lure_type: $("f-ltype").value || null, lure_action: $("f-lact").value || null, color_class: $("f-ccls").value || null, clarity: $("f-clar").value || null
    };
    const changedWx = !old || old.spot !== row.spot || old.time !== row.time;
    if (changedWx) row.weather_status = "offen";
    put("catches", row);
    show($("saveMsg"), `${row.id} gespeichert: ${result === "Gelandet" ? species + " " + row.cm + " cm" : result} an ${spot.id}.`);
    $("saveMsg").classList.remove("err");
    resetForm(); b.disabled = false;
    if (changedWx) { try { const w = await F.fetchWeather(row.lat, row.lon, row.date, row.time); put("catches", Object.assign({ id: row.id }, w)); show($("saveMsg"), `${row.id} gespeichert, Wetter: ${F.wxSummary(w)}.`); } catch (e) { } }
  });
  $("btnDelete").addEventListener("click", () => { if (editId && confirm(editId + " wirklich löschen?")) { del("catches", editId); resetForm(); banner("Eintrag gelöscht."); } });
  $("btnAttempt").addEventListener("click", () => {
    const a = activeSession(); const t = $("a-text").value.trim();
    if (!a) return $("attMsg").textContent = "Starte zuerst eine Session.";
    if (!t) return $("attMsg").textContent = "Was hast du probiert?";
    put("sessions", { id: a.id, attempts: (a.attempts || []).concat([{ time: F.nowHM(), spot: $("f-spot").value, text: t }]) });
    $("a-text").value = ""; $("attMsg").textContent = "Gespeichert.";
  });
  function editCatch(id) {
    const c = D.catches.find(x => x.id === id); if (!c) return;
    resetForm(); editId = id; CLS_FIELDS.forEach(([fid, k]) => { if (c[k]) $(fid).dataset.user = "1"; }); fillForm(c); $("f-clar").value = c.clarity || ""; $("f-spot").value = c.spot; $("f-time").value = c.time || ""; $("f-release").value = c.release || "";
    $("c-text").value = c.raw || ""; $("catchTitle").textContent = id + " bearbeiten"; $("btnDelete").classList.remove("hidden"); $("btnCancelEdit").classList.remove("hidden");
    showTab("melden"); $("catchCard").scrollIntoView({ behavior: "smooth" });
  }

  /* ================= Sprechen ================= */
  (function () {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { $("btnMic").classList.add("hidden"); return; }
    let rec = null, base = "";
    $("btnMic").addEventListener("click", () => {
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = "de-DE"; rec.interimResults = true; rec.continuous = true;
      base = $("c-text").value.trim();
      rec.onresult = e => { let fin = "", tmp = ""; for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) fin += r[0].transcript; else tmp += r[0].transcript; } if (fin) base = (base + " " + fin).trim(); $("c-text").value = (base + " " + tmp).trim(); };
      rec.onend = () => { rec = null; $("btnMic").setAttribute("aria-pressed", "false"); $("btnMic").textContent = "Sprechen"; if ($("c-text").value.trim()) $("btnParse").click(); };
      rec.onerror = e => { if (e.error === "not-allowed") banner("Mikrofon nicht erlaubt. Du kannst auch das Mikrofon der Tastatur nutzen.", true); };
      rec.start(); $("btnMic").setAttribute("aria-pressed", "true"); $("btnMic").textContent = "Fertig";
    });
  })();

  /* ================= Wetter nachtragen ================= */
  let backfilling = false;
  async function backfill(manual) {
    if (backfilling || !navigator.onLine) { if (manual) $("bfMsg").textContent = "Offline – später noch einmal."; return; }
    backfilling = true; let n = 0, fail = 0;
    const open = D.catches.filter(c => c.weather_status === "offen" || (!c.weather_status && c.air_temp == null));
    for (const c of open) {
      const sp = spotById(c.spot); const lat = c.lat ?? (sp && sp.lat), lon = c.lon ?? (sp && sp.lon); if (lat == null || !c.date) continue;
      try { const w = await F.fetchWeather(lat, lon, c.date, c.time); put("catches", Object.assign({ id: c.id }, w), { quiet: true }); n++; } catch (e) { fail++; }
    }
    for (const s of D.sessions.filter(s => s.date && !s.weather)) {
      const sp = spotById((s.spots || [])[0]); const lat = s.lat ?? (sp && sp.lat), lon = s.lon ?? (sp && sp.lon); if (lat == null) continue;
      try { const w = await F.fetchWeather(lat, lon, s.date, s.start_time); put("sessions", { id: s.id, weather: w }, { quiet: true }); n++; } catch (e) { fail++; }
    }
    backfilling = false; render();
    if (manual) $("bfMsg").textContent = n ? `${n} Einträge ergänzt${fail ? `, ${fail} fehlgeschlagen` : ""}.` : (fail ? "Wetterdienst nicht erreichbar." : "Alles vollständig.");
  }
  $("btnBackfill").addEventListener("click", () => backfill(true));

  /* ================= Rendering ================= */
  let country = "all", filt = "all", selected = null, MAP = null, LAYER = null, POSM = null;
  function inC(x) { return country === "all" || (x.country || "DE") === country; }
  function fillSelects() {
    const sorted = D.spots.slice().sort((a, b) => a.id.localeCompare(b.id));
    const opts = sorted.map(s => `<option value="${esc(s.id)}">${esc(s.id)} · ${esc(s.zone || "")}</option>`).join("");
    for (const id of ["s-spot", "f-spot"]) { const v = $(id).value; if ($(id).dataset.o !== opts) { $(id).innerHTML = opts; $(id).dataset.o = opts; } if (v) $(id).value = v; }
    if (!$("f-setup").options.length) { $("f-setup").innerHTML = `<option value=""></option>` + F.TACKLE.map(t => `<option value="${t[0]}">${t[0]} – ${esc(t[1].split(" · ")[0])}</option>`).join(""); $("f-setup").value = lastSetup(); }
    const lures = [...new Set(D.catches.map(c => c.lure).filter(Boolean))].sort();
    $("lureList").innerHTML = lures.map(l => `<option>${esc(l)}</option>`).join("");
    const cs = [...new Set(D.spots.concat(D.plans).map(s => s.country || "DE"))].sort();
    const seg = ["all", ...cs].map(c => `<button data-c="${c}" aria-pressed="${country === c}">${c === "all" ? "Alle Länder" : c}</button>`).join("");
    for (const id of ["segCountry", "segCountry2"]) if ($(id).innerHTML !== seg) { $(id).innerHTML = seg; $(id).querySelectorAll("button").forEach(b => b.addEventListener("click", () => { country = b.dataset.c; selected = null; render(); fitMap(); })); }
  }
  function renderStatus() {
    const a = activeSession(); const open = D.catches.filter(c => c.weather_status === "offen").length;
    $("status").innerHTML = (a ? `<span class="pill live">${esc(a.id)} läuft</span>` : "") + (open ? `<span class="pill warn">${open} × Wetter offen</span>` : "");
  }
  function renderSession() {
    const a = activeSession(); const newOpen = !$("newSpot").classList.contains("hidden");
    $("sessNone").classList.toggle("hidden", !!a || newOpen); $("sessLive").classList.toggle("hidden", !a);
    if (!$("s-start").value) $("s-start").value = F.nowHM();
    if (!a) return;
    const mins = a.date === F.todayISO() ? ((F.hm2m(F.nowHM()) - F.hm2m(a.start_time)) + 1440) % 1440 : null;
    $("sl-time").textContent = mins == null ? "–" : Math.floor(mins / 60) + ":" + F.pad(mins % 60) + " h";
    const sp = spotById((a.spots || [])[0]); const st = sp ? F.sunTimes(sp.lat, sp.lon, a.date) : null;
    $("sl-meta").textContent = `${a.id} · Start ${a.start_time} · ${(a.spots || []).join(", ")}${st ? ` · Sonnenuntergang ${F.m2hm(st.su)}, Dämmerung bis ${F.m2hm(st.civ)}` : ""}`;
    const cs = D.catches.filter(c => c.session === a.id); const fish = cs.filter(c => c.result === "Gelandet").length;
    $("sl-chips").innerHTML = `<span class="chip good">${fish} Fisch${fish === 1 ? "" : "e"}</span><span class="chip">${cs.length} Biss${cs.length === 1 ? "" : "e"}</span>` + ((a.attempts || []).length ? `<span class="chip">${a.attempts.length} × ohne Biss</span>` : "");
    const w = a.weather;
    $("sl-wx").innerHTML = w ? [["Luft", fmt(w.air_temp) + " °C"], ["Luftdruck", (w.pressure ?? "–") + " hPa"], ["Tendenz", (w.pressure_trend || "–").split(" (")[0]], ["Wind", F.compass(w.wind_dir) + " " + Math.round(w.wind_speed ?? 0) + " km/h"], ["Bewölkung", Math.round(w.cloud_cover ?? 0) + " %"], ["Wetter", F.wmo(w.weather_code)]].map(x => `<div>${x[0]}<b>${esc(x[1])}</b></div>`).join("") : `<div>Wetter<b>wird geladen …</b></div>`;
    if (!editId && sp && !$("f-spot").dataset.user) $("f-spot").value = sp.id;
  }
  $("f-spot").addEventListener("change", () => $("f-spot").dataset.user = "1");

  function spotStats(s) {
    const pass = c => filt === "all" || (filt === "other" ? c.species !== "Barsch" && c.species !== "Döbel" : c.species === filt);
    const fs = D.catches.filter(c => c.spot === s.id && c.result === "Gelandet" && pass(c)); const n = fs.length;
    const miss = filt === "all" ? D.catches.filter(c => c.spot === s.id && c.result !== "Gelandet").length : 0;
    return { fs, n, avg: n ? fs.reduce((a, f) => a + (f.cm || 0), 0) / n : null, max: n ? Math.max(...fs.map(f => f.cm || 0)) : null, miss };
  }
  const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const colorFor = v => v == null ? css("--panel") : v < 18 ? css("--accent-soft") : v <= 25 ? css("--accent-mid") : css("--accent");
  function ensureMap() {
    if (MAP || !window.L) return;
    MAP = L.map("map", { zoomControl: true }).setView([52.148, 9.94], 13);
    const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap-Mitwirkende" }).addTo(MAP);
    const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Bild © Esri, Maxar, Earthstar Geographics" });
    VISL = L.layerGroup().addTo(MAP); RSL = L.layerGroup().addTo(MAP); ASL = L.layerGroup().addTo(MAP); ZSL = L.layerGroup().addTo(MAP);
    L.control.layers({ "Karte": osm, "Satellit": sat }, { "VISpas-Gewässer (NL)": VISL, "Recherche-Spots NL": RSL, "Abgelegene Spots NL": ASL, "Sperrzonen Natura 2000": ZSL }, { position: "topright" }).addTo(MAP);
    LAYER = L.layerGroup().addTo(MAP); PLAYER = L.layerGroup().addTo(MAP);
    MAP.on("moveend overlayadd", visRefresh); MAP.on("overlayremove", e => { if (e.layer === VISL) { VISL.clearLayers(); visHint(""); } });
    renderResearch(); renderFar();
    MAP.on("contextmenu", e => { setAddMode(false); openPlan(null, e.latlng); });
    MAP.on("click", e => { if (addMode) { setAddMode(false); openPlan(null, e.latlng); } });
    if (window.FBDRUCK) window.FBDRUCK.attach(MAP);
    renderMap(); fitMap(); drawDraft(); visRefresh();
  }

  /* ================= VISpas-Gewässer (NL) als Kartenebene ================= */
  let VISL = null, RSL = null, ASL = null, ZSL = null, visTok = 0, visTimer = null;
  const NLBOX = { s: 50.7, w: 3.2, n: 53.7, e: 7.3 };
  const visHint = t => { $("visHint").textContent = t; };
  const yn = v => v ? "ja" : "nein";
  function visPopup(w) {
    return `<div class="vispop"><b>${esc(w.name)}</b>${w.vispas ? '<span class="vr-ok">Mit VISpas erlaubt</span>' : '<span class="vr-no">Nicht mit dem VISpas (eigene Erlaubnis nötig)</span>'}` +
      `<ul><li>Nachtangeln: ${yn(w.night)}</li><li>Kleine VISpas: ${yn(w.small)}</li><li>3. Rute: ${yn(w.third)}</li><li>Übernachten: ${yn(w.overnight)}</li>${w.extraDocs ? "<li>Weitere Dokumente nötig</li>" : ""}${w.until ? `<li>Eintrag gültig bis ${dDE(w.until)}</li>` : ""}</ul>` +
      `<small>Quelle: Kartendaten VISplanner, Stand heute. Verbindlich ist der <a href="https://www.visplanner.nl/map/" target="_blank" rel="noopener">VISplanner</a>.</small></div>`;
  }
  function visRefresh() {
    clearTimeout(visTimer);
    visTimer = setTimeout(async () => {
      if (!MAP || !MAP.hasLayer(VISL)) return;
      const b = MAP.getBounds(), z = MAP.getZoom();
      const inNL = b.getNorth() > NLBOX.s && b.getSouth() < NLBOX.n && b.getEast() > NLBOX.w && b.getWest() < NLBOX.e;
      if (!inNL) { VISL.clearLayers(); visHint(""); return; }
      if (z < 12) { VISL.clearLayers(); visHint("VISpas-Gewässer: näher heranzoomen, dann färbt die Karte jedes Gewässer grün (VISpas) oder orange (nicht VISpas)."); return; }
      if (!navigator.onLine) { visHint("Offline: VISpas-Gewässer können gerade nicht geladen werden."); return; }
      const tok = ++visTok; visHint("Lade VISpas-Gewässer …");
      const pad = b.pad(0.15), tol = 360 / (256 * Math.pow(2, z)) * 1.5;
      try {
        const ws = await F.visArea({ s: pad.getSouth(), w: pad.getWest(), n: pad.getNorth(), e: pad.getEast() }, tol);
        if (tok !== visTok) return;
        VISL.clearLayers();
        ws.sort((a, b) => a.vispas - b.vispas).forEach(w => {
          const c = w.vispas ? css("--p-vispas") : css("--p-kein");
          L.polygon(w.rings.map(r => r.map(([x, y]) => [y, x])), { color: c, weight: 1.5, fillColor: c, fillOpacity: w.vispas ? 0.28 : 0.22, dashArray: w.vispas ? null : "5 4", bubblingMouseEvents: true })
            .bindPopup(() => addMode ? "" : visPopup(w), { maxWidth: 280 }).on("popupopen", e => { if (addMode) e.popup.close(); }).addTo(VISL);
        });
        visHint(ws.length ? `${ws.length} Gewässer im Ausschnitt. Grün: mit VISpas, orange gestrichelt: nicht mit VISpas. Antippen für Details.` : "Keine Listen-Gewässer im Ausschnitt.");
      } catch (e) { if (tok === visTok) visHint("VISpas-Gewässer gerade nicht erreichbar. Prüf im VISplanner."); }
    }, 350);
  }

  /* ================= Recherche-Spots NL ================= */
  const SPC = { Barsch: "#e07a1f", Hecht: "#3d9440", Zander: "#c0336e" };
  function rsIcon(sp) {
    const c = sp.map(x => SPC[x] || "#888"), bg = c.length === 1 ? c[0] : `conic-gradient(${c.map((x, i) => `${x} ${i * 360 / c.length}deg ${(i + 1) * 360 / c.length}deg`).join(",")})`;
    return L.divIcon({ className: "pinwrap", html: `<span class="rs" style="background:${bg}"></span>`, iconSize: [24, 24], iconAnchor: [12, 12] });
  }
  function rsPopup(r) {
    const v = r.vis, lbl = { vispas: "Mit VISpas erlaubt", kein: "Nicht mit VISpas", offen: "VISpas-Status unklar" }[v.permit];
    return `<div class="rspop"><h3>${esc(r.name)}</h3><small>${esc(r.where)} · ${esc(r.source_type)}</small>` +
      `<div class="tags">${r.species.map(x => `<span style="background:${SPC[x]}">${esc(x)}</span>`).join("")}</div>` +
      `<p>${esc(r.tip)}</p><p class="vs p-${esc(v.permit)}"><b>${esc(lbl)}</b> · ${esc(v.water)}${v.night != null ? ` · Nachtangeln ${yn(v.night)}` : ""}${v.note ? "<br>" + esc(v.note) : ""}<br><small>Geprüft am ${dDE(window.FB_SPOTS_NL.checked)}</small></p>` +
      `<p><small>${r.sources.map(q => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.title)}</a>`).join(" · ")}</small></p>` +
      `<div class="btns"><button class="btn small primary" data-rsplan="${esc(r.id)}">Als Stelle planen</button><a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lon}" target="_blank" rel="noopener">Route</a></div></div>`;
  }
  function renderResearch() {
    if (!RSL || !window.FB_SPOTS_NL) return; RSL.clearLayers();
    window.FB_SPOTS_NL.spots.forEach(r => {
      if (D.plans.some(p => F.dist(p, r) < 60)) return; // schon als eigene Stelle geplant
      L.marker([r.lat, r.lon], { icon: rsIcon(r.species), title: r.name }).bindPopup(() => rsPopup(r), { maxWidth: 300 })
        .on("popupopen", e => { const b = e.popup.getElement().querySelector("[data-rsplan]"); if (b) b.addEventListener("click", () => { MAP.closePopup(); planFromResearch(r); }); })
        .addTo(RSL);
    });
  }
  function planFromResearch(r) {
    const v = r.vis;
    openPlan(null, L.latLng(r.lat, r.lon), {
      name: r.name, water: v.water, country: "NL", target: r.species.join(", "), permit: v.permit,
      notes: [r.kind ? r.kind + " (" + r.source_type + ")" : "", r.tip, r.warn ? "Achtung: " + r.warn : "", r.kind ? "" : v.note, "Quellen: " + r.sources.map(q => q.title).join("; ")].filter(Boolean).join("\n")
    });
  }

  /* ================= Abgelegene Spots NL + Sperrzonen (spots-nl-abgelegen.js) ================= */
  const FAR_C = { Watzone: "#2f8f46", Bauwerk: "#c27c10", Polder: "#6a4fb3" };
  const farIcon = r => L.divIcon({ className: "pinwrap", html: `<span class="rsk" style="background:${FAR_C[r.kind] || "#888"}">${esc((r.kind || "?")[0])}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  function farPopup(r) {
    return `<div class="rspop"><h3>${esc(r.name)}</h3><small>${esc(r.where)} · ${esc(r.kind)} · ${esc(r.source_type)}</small>` +
      `<div class="tags">${r.species.map(x => `<span style="background:${SPC[x]}">${esc(x)}</span>`).join("")}</div>` +
      `<p>${esc(r.tip)}</p>${r.warn ? `<p class="vs p-verboten"><b>Achtung:</b> ${esc(r.warn)}</p>` : ""}` +
      `<p class="vs p-offen"><b>VISpas noch nicht geprüft.</b> „Als Stelle planen“ prüft den Punkt automatisch.</p>` +
      `<p><small>${r.sources.map(q => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.title)}</a>`).join(" · ")}</small></p>` +
      `<div class="btns"><button class="btn small primary" data-rsplan="${esc(r.id)}">Als Stelle planen</button><a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lon}" target="_blank" rel="noopener">Route</a></div></div>`;
  }
  function zoneRing(z) {
    const k = Math.cos(z.lat * Math.PI / 180), pts = [];
    for (let i = 0; i < 48; i++) { const a = i / 48 * 2 * Math.PI; pts.push([z.lat + z.ry * Math.sin(a) / 111320, z.lon + z.rx * Math.cos(a) / (111320 * k)]); }
    return pts;
  }
  function renderFar() {
    const F2 = window.FB_SPOTS_NL_FAR; if (!ASL || !ZSL || !F2) return;
    ASL.clearLayers(); ZSL.clearLayers();
    F2.zones.forEach(z => L.polygon(zoneRing(z), { color: "#d23a2a", weight: 1.5, fillColor: "#d23a2a", fillOpacity: 0.2, dashArray: "5 4", bubblingMouseEvents: true })
      .bindPopup(() => addMode ? "" : `<div class="rspop"><h3>${esc(z.name)}</h3><p class="vs p-verboten"><b>Gesperrt, Lage nur ungefähr.</b> Kein Betreten, auch kein Waten. Vor Ort gelten Schilder und Bojen.</p>${z.note ? `<p>${esc(z.note)}</p>` : ""}<p><small><a href="${esc(z.source.url)}" target="_blank" rel="noopener">${esc(z.source.title)}</a></small></p></div>`, { maxWidth: 280 })
      .on("popupopen", e => { if (addMode) e.popup.close(); }).addTo(ZSL));
    F2.spots.forEach(r => {
      if (D.plans.some(p => F.dist(p, r) < 60)) return;
      L.marker([r.lat, r.lon], { icon: farIcon(r), title: r.name }).bindPopup(() => farPopup(r), { maxWidth: 300 })
        .on("popupopen", e => { const b = e.popup.getElement().querySelector("[data-rsplan]"); if (b) b.addEventListener("click", () => { MAP.closePopup(); planFromResearch(r); }); })
        .addTo(ASL);
    });
  }

  /* VISpas-Prüfung für die Stelle im Planungsformular */
  let visPlanTok = 0;
  async function visCheckPlan() {
    const box = $("planVisRes");
    if (!planEdit) return;
    const nl = $("p-country").value === "NL", { lat, lon } = planEdit;
    const inBox = lat > NLBOX.s && lat < NLBOX.n && lon > NLBOX.w && lon < NLBOX.e;
    if (!nl && !inBox) { visPlanTok++; box.classList.add("hidden"); return; }
    if (!navigator.onLine) { if (nl) { box.classList.remove("hidden"); box.innerHTML = "VISpas-Prüfung braucht Netz."; } return; }
    const tok = ++visPlanTok;
    if (nl) { box.classList.remove("hidden"); box.textContent = "Prüfe VISpas-Gewässer …"; }
    const ny = (+F.todayISO().slice(0, 4) + 1) + "-01-01";
    let now, next;
    try { [now, next] = await Promise.all([F.visCheck(lat, lon), F.visCheck(lat, lon, ny)]); } catch (e) { if (tok === visPlanTok) box.textContent = "VISpas-Daten gerade nicht erreichbar. Prüf im VISplanner."; return; }
    if (tok !== visPlanTok || !planEdit) return;
    if (!now.length && !nl) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    if (!nl) setCountry("NL");
    if (!now.length) { box.innerHTML = "Kein Listen-Gewässer im Umkreis von 40 m. Setz die Raute direkt ans Ufer oder prüf im VISplanner."; return; }
    const w = now[0], sug = w.vispas ? "vispas" : "kein";
    const nx = next.find(x => x.name === w.name) || next[0];
    const nextTxt = !nx ? `Ab 1.1.${ny.slice(0, 4)}: kein Eintrag, die neue Liste ist evtl. noch nicht veröffentlicht.` : nx.vispas !== w.vispas || nx.night !== w.night ? `Ab 1.1.${ny.slice(0, 4)} ändert sich etwas: ${nx.vispas ? "mit VISpas" : "nicht mit VISpas"}, Nachtangeln ${yn(nx.night)}.` : `Ab 1.1.${ny.slice(0, 4)}: unverändert.`;
    box.innerHTML = `<div><b>${esc(w.name)}</b>: <span class="${w.vispas ? "vr-ok" : "vr-no"}">${w.vispas ? "mit VISpas erlaubt" : "nicht mit dem VISpas"}</span></div>` +
      `<div>Nachtangeln ${yn(w.night)} · Kleine VISpas ${yn(w.small)} · 3. Rute ${yn(w.third)} · Übernachten ${yn(w.overnight)}${w.extraDocs ? " · weitere Dokumente nötig" : ""}</div>` +
      (now.length > 1 ? `<div class="hint">Auch hier: ${now.slice(1).map(x => esc(x.name) + (x.vispas ? " (VISpas)" : " (nicht VISpas)")).join(", ")}</div>` : "") +
      `<div class="hint">${esc(nextTxt)}</div>` +
      ($("p-permit").value !== sug ? `<div class="btns"><button class="btn small" id="btnVisTake">Als „${esc(permitLabel(sug))}“ übernehmen</button></div>` : "");
    if ($("p-permit").value === "offen" && !planEdit.id) setPermit(sug);
    const t = $("btnVisTake"); if (t) t.addEventListener("click", () => { setPermit(sug); visCheckPlan(); });
    if (!$("p-water").value.trim()) $("p-water").value = w.name;
  }
  function setPermit(v) { $("p-permit").value = v; updatePlanInfo(); if (DRAFT) DRAFT.setIcon(planIcon(v, true)); }
  function fitMap() {
    if (!MAP) return;
    const pts = (layerMode === "plan" ? [] : D.spots.filter(inC)).concat(layerMode === "catch" ? [] : D.plans.filter(inC)).map(s => [s.lat, s.lon]);
    if (pts.length) MAP.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
  }

  /* ================= Planung: Stellen, an denen du angeln willst ================= */
  const PERMITS = [["offen", "Noch nicht geprüft"], ["vispas", "Erlaubt mit VISpas"], ["karte", "Erlaubt mit Karte/Schein"], ["kein", "Nicht mit VISpas erlaubt"], ["verboten", "Angeln verboten"]];
  const permitLabel = v => (PERMITS.find(p => p[0] === v) || PERMITS[0])[1];
  const PERMIT_INFO = {
    NL: "In den Niederlanden darfst du mit dem VISpas nur an Gewässern auf den Lijsten van VISwateren angeln. Im VISplanner heißt grün: mit deinem VISpas erlaubt, rot oder orange: nicht. Achte dort auch auf Sonderregeln wie Nachtangeln oder eine dritte Rute.",
    DE: "In Deutschland brauchst du je Gewässer eine eigene Erlaubnis (Vereins- oder Gastkarte) plus Fischereischein. Der VISpas gilt hier nicht.",
    DK: "In Dänemark brauchst du den staatlichen Angelschein (Fisketegn), an vielen Seen und Auen zusätzlich eine Tageskarte. Der VISpas gilt hier nicht."
  };
  $("p-permit").innerHTML = PERMITS.map(p => `<option value="${p[0]}">${p[1]}</option>`).join("");
  $("planLegend").innerHTML = PERMITS.map(p => `<span><i class="pin-l p-${p[0]}"></i>${p[1]}</span>`).join("");
  let PLAYER = null, DRAFT = null, planEdit = null, addMode = false, layerMode = "both", lookTok = 0;
  const staleCheck = p => p && p.checked && p.permit !== "offen" && p.checked.slice(0, 4) < F.todayISO().slice(0, 4);
  function planIcon(permit, sel) { return L.divIcon({ className: "pinwrap", html: `<span class="pin p-${permit || "offen"}${sel ? " sel" : ""}"></span>`, iconSize: [28, 28], iconAnchor: [14, 14] }); }
  function setAddMode(v) {
    addMode = v; $("btnPlanAdd").setAttribute("aria-pressed", v);
    $("planHint").textContent = v ? "Tippe jetzt auf die Stelle, an der du angeln willst." : "Lange auf die Karte drücken oder „+ Stelle planen“ antippen, um eine Stelle zu markieren, an der du angeln willst.";
    if (MAP) MAP.getContainer().classList.toggle("placing", v);
  }
  $("btnPlanAdd").addEventListener("click", () => setAddMode(!addMode));
  document.querySelectorAll("#segLayer button").forEach(b => b.addEventListener("click", () => setLayer(b.dataset.l)));
  function setLayer(l) { layerMode = l; document.querySelectorAll("#segLayer button").forEach(x => x.setAttribute("aria-pressed", x.dataset.l === l)); renderMap(); }

  function openPlan(id, ll, pre) {
    const p = id ? D.plans.find(x => x.id === id) : null;
    if (!p && !ll) return;
    const near = !p ? F.nearestSpot(D.spots.concat(D.plans), { lat: ll.lat, lon: ll.lng }) : null;
    planEdit = { id: p ? p.id : null, lat: p ? p.lat : +ll.lat.toFixed(6), lon: p ? p.lon : +ll.lng.toFixed(6), place: p ? p.place || "" : "" };
    $("p-name").value = p ? p.name || "" : ""; $("p-water").value = p ? p.water || "" : ""; delete $("p-water").dataset.user;
    setCountry(p ? p.country : (country !== "all" ? country : (near && near.d < 50000 ? near.spot.country : "DE")) || "DE");
    $("p-permit").value = p ? p.permit || "offen" : "offen"; $("p-target").value = p ? p.target || "" : ""; $("p-notes").value = p ? p.notes || "" : "";
    $("planTitle").textContent = p ? (p.name || p.id) : "Neue Stelle";
    $("btnPlanDel").classList.toggle("hidden", !p); $("btnPlanSpot").classList.toggle("hidden", !p);
    $("planMsg").classList.add("hidden"); $("planLook").textContent = ""; $("waterList").innerHTML = "";
    if (pre) {
      $("p-name").value = pre.name || ""; $("p-water").value = pre.water || ""; if (pre.water) $("p-water").dataset.user = "1";
      setCountry(pre.country || "NL"); $("p-target").value = pre.target || ""; $("p-notes").value = pre.notes || ""; $("p-permit").value = pre.permit || "offen";
    }
    $("planVisRes").classList.add("hidden"); $("planVisRes").innerHTML = "";
    $("planCard").classList.remove("hidden");
    if (layerMode === "catch") setLayer("both"); else renderMap();
    drawDraft(); updatePlanInfo();
    if (!p) lookup(); visCheckPlan();
    $("planCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function closePlan() { planEdit = null; lookTok++; visPlanTok++; $("planCard").classList.add("hidden"); drawDraft(); renderMap(); }
  function setCountry(cc) {
    if (![...$("p-country").options].some(o => o.value === cc)) $("p-country").insertAdjacentHTML("beforeend", `<option>${esc(cc)}</option>`);
    $("p-country").value = cc;
  }
  function drawDraft() {
    if (DRAFT) { DRAFT.remove(); DRAFT = null; }
    if (!planEdit || !MAP) return;
    DRAFT = L.marker([planEdit.lat, planEdit.lon], { icon: planIcon($("p-permit").value, true), draggable: true, zIndexOffset: 1000, title: "Zum Verschieben ziehen" }).addTo(MAP);
    DRAFT.on("dragend", () => { const g = DRAFT.getLatLng(); planEdit.lat = +g.lat.toFixed(6); planEdit.lon = +g.lng.toFixed(6); updatePlanInfo(); lookup(); visCheckPlan(); });
    if (!MAP.getBounds().contains([planEdit.lat, planEdit.lon])) MAP.setView([planEdit.lat, planEdit.lon], Math.max(MAP.getZoom(), 15));
  }
  async function lookup() {
    if (!planEdit) return;
    const tok = ++lookTok, { lat, lon } = planEdit;
    $("planLook").textContent = navigator.onLine ? "Suche Gewässer …" : "Offline: Gewässer bitte selbst eintragen.";
    if (!navigator.onLine) return;
    let r; try { r = await F.lookupWater(lat, lon); } catch (e) { r = { waters: [], error: true }; }
    if (tok !== lookTok || !planEdit) return;
    if (r.place) planEdit.place = r.place;
    if (r.country && !planEdit.id) setCountry(r.country);
    $("waterList").innerHTML = r.waters.map(w => `<option>${esc(w)}</option>`).join("");
    if (!$("p-water").dataset.user && (r.waters.length || !planEdit.id)) $("p-water").value = r.waters[0] || "";
    $("planLook").textContent = r.error ? "Gewässersuche gerade nicht erreichbar. Trag das Gewässer selbst ein." : !r.waters.length ? "Kein benanntes Gewässer in der Nähe gefunden." : r.waters.length > 1 ? "In der Nähe: " + r.waters.join(", ") : "";
    updatePlanInfo(); if (r.country === "NL" && $("planVisRes").classList.contains("hidden")) visCheckPlan();
  }
  function updatePlanInfo() {
    if (!planEdit) return;
    const cc = $("p-country").value, p = planEdit.id ? D.plans.find(x => x.id === planEdit.id) : null;
    $("planLoc").textContent = `${planEdit.lat.toFixed(5)}, ${planEdit.lon.toFixed(5)}${planEdit.place ? " · " + planEdit.place : ""}`;
    $("planRoute").href = `https://www.google.com/maps/dir/?api=1&destination=${planEdit.lat},${planEdit.lon}`;
    $("planVis").classList.toggle("hidden", cc !== "NL");
    $("planInfo").textContent = PERMIT_INFO[cc] || "Prüf vor dem Angeln, welche Erlaubnis für dieses Gewässer gilt.";
    $("planPermitBox").className = "permit p-" + $("p-permit").value;
    const local = plansMissing && USER ? " Gespeichert nur auf diesem Gerät, bis die Tabelle in Supabase angelegt ist." : "";
    $("planChecked").textContent = (p && p.checked && p.permit !== "offen" ? `Erlaubnis zuletzt geprüft am ${dDE(p.checked)}.${staleCheck(p) ? " Die Gewässerlisten gelten pro Jahr, bitte neu prüfen." : ""}` : "") + local;
  }
  $("p-water").addEventListener("input", () => $("p-water").dataset.user = "1");
  $("p-country").addEventListener("change", () => { updatePlanInfo(); visCheckPlan(); });
  $("p-permit").addEventListener("change", () => { updatePlanInfo(); if (DRAFT) DRAFT.setIcon(planIcon($("p-permit").value, true)); });
  $("btnPlanClose").addEventListener("click", closePlan);
  $("btnPlanCopy").addEventListener("click", async () => {
    if (!planEdit) return; const t = planEdit.lat.toFixed(6) + ", " + planEdit.lon.toFixed(6);
    try { await navigator.clipboard.writeText(t); show($("planMsg"), "Koordinaten kopiert: " + t); } catch (e) { show($("planMsg"), t); }
  });
  $("btnPlanSave").addEventListener("click", () => {
    if (!planEdit) return;
    const old = planEdit.id ? D.plans.find(x => x.id === planEdit.id) : null, permit = $("p-permit").value;
    const row = {
      id: old ? old.id : nextId("plans", "P", 3), lat: planEdit.lat, lon: planEdit.lon, country: $("p-country").value, water: $("p-water").value.trim(), place: planEdit.place || "",
      name: $("p-name").value.trim(), permit, target: $("p-target").value.trim(), notes: $("p-notes").value.trim(),
      checked: permit === "offen" ? null : (old && old.permit === permit && old.checked ? old.checked : F.todayISO()), created: old && old.created ? old.created : F.todayISO()
    };
    planEdit.id = row.id; put("plans", row);
    $("planTitle").textContent = row.name || row.id; $("btnPlanDel").classList.remove("hidden"); $("btnPlanSpot").classList.remove("hidden");
    updatePlanInfo(); show($("planMsg"), `${row.id} gespeichert: ${permitLabel(permit)}.`);
  });
  $("btnPlanDel").addEventListener("click", () => {
    if (!planEdit || !planEdit.id || !confirm((($("p-name").value.trim()) || planEdit.id) + " wirklich löschen?")) return;
    const id = planEdit.id; closePlan(); del("plans", id); banner("Geplante Stelle gelöscht.");
  });
  $("btnPlanSpot").addEventListener("click", () => {
    const p = planEdit && D.plans.find(x => x.id === planEdit.id); if (!p) return;
    const n = F.nearestSpot(D.spots, p);
    if (n && n.d <= 30) return show($("planMsg"), `Hier gibt es schon den Spot ${n.spot.id} (${Math.round(n.d)} m entfernt).`);
    const sid = nextSpotId(p.country || "DE");
    put("spots", { id: sid, lat: p.lat, lon: p.lon, country: p.country || "DE", water: p.water || "", zone: p.name || "Neu", depth: null, struct: "", notes: p.notes || "" });
    show($("planMsg"), `Spot ${sid} angelegt. Wenn du dort „Session starten“ tippst, wird er automatisch erkannt.`);
  });
  function renderPlans() {
    const order = { vispas: 0, karte: 1, offen: 2, kein: 3, verboten: 4 };
    const ps = D.plans.filter(inC).map(p => ({ p, d: lastPos ? F.dist(lastPos, p) : null }))
      .sort((a, b) => (a.d != null && b.d != null ? a.d - b.d : 0) || (order[a.p.permit] ?? 2) - (order[b.p.permit] ?? 2) || (a.p.name || a.p.id).localeCompare(b.p.name || b.p.id));
    $("planBody").innerHTML = ps.map(({ p, d }) => `<tr class="row" data-id="${esc(p.id)}"><td><b>${esc(p.name || p.id)}</b><small>${esc([p.water, p.place, p.country].filter(Boolean).join(" · "))}</small></td>` +
      `<td><span class="chip pc p-${esc(p.permit || "offen")}">${esc(permitLabel(p.permit))}</span>${staleCheck(p) ? ' <span class="chip warn">neu prüfen</span>' : ""}</td><td>${esc(p.target || "")}</td>` +
      `<td class="n">${d == null ? "–" : d < 1000 ? Math.round(d) + " m" : fmt(d / 1000) + " km"}</td></tr>`).join("") ||
      `<tr><td colspan="4" class="hint">Noch keine Stelle geplant. Drück lange auf die Karte, um eine anzulegen.</td></tr>`;
    $("planBody").querySelectorAll("tr.row").forEach(tr => tr.addEventListener("click", () => { const p = D.plans.find(x => x.id === tr.dataset.id); if (MAP && p) MAP.setView([p.lat, p.lon], 16); openPlan(tr.dataset.id); }));
  }
  function renderPlanLayer() {
    if (!MAP) return; PLAYER.clearLayers(); renderResearch(); renderFar();
    if (layerMode === "catch") return;
    D.plans.filter(inC).forEach(p => {
      if (planEdit && planEdit.id === p.id) return;
      L.marker([p.lat, p.lon], { icon: planIcon(p.permit), title: p.name || p.id }).addTo(PLAYER)
        .bindTooltip(`${esc(p.name || p.id)}: ${esc(permitLabel(p.permit))}`, { direction: "top", offset: [0, -10] })
        .on("click", () => { setAddMode(false); openPlan(p.id); });
    });
  }
  function renderMap() {
    renderPlans();
    const list = D.spots.filter(inC).map(s => ({ s, st: spotStats(s) })).sort((a, b) => b.st.n - a.st.n || (b.st.avg || 0) - (a.st.avg || 0) || b.st.miss - a.st.miss);
    const maxN = Math.max(1, ...list.map(x => x.st.n));
    $("spotBody").innerHTML = list.map(({ s, st }) => `<tr class="row" data-id="${esc(s.id)}"><td><b>${esc(s.id)}</b></td><td>${esc(s.zone || "")}</td><td class="n"><span class="bar" style="width:${st.n / maxN * 36}px"></span>${st.n}</td><td class="n">${fmt(st.avg)}</td><td class="n">${st.max ?? "–"}</td><td class="n">${st.miss || "–"}</td><td class="n">${s.depth != null ? fmt(s.depth) + " m" : "–"}</td></tr>`).join("");
    $("spotBody").querySelectorAll("tr").forEach(tr => tr.addEventListener("click", () => { selected = tr.dataset.id; const s = spotById(selected); if (MAP && s) MAP.setView([s.lat, s.lon], 17); renderDetail(); }));
    renderDetail();
    if (!MAP) return;
    LAYER.clearLayers(); renderPlanLayer();
    if (layerMode !== "plan") list.slice().reverse().forEach(({ s, st }) => {
      const r = st.n ? 7 + 5 * Math.sqrt(st.n) : 6;
      if (st.miss) L.circleMarker([s.lat, s.lon], { radius: r + 4, color: css("--miss"), weight: 2, dashArray: "4 4", fill: false, interactive: false }).addTo(LAYER);
      const m = L.circleMarker([s.lat, s.lon], { radius: r, color: st.n ? "#ffffff" : css("--empty"), weight: 2, fillColor: colorFor(st.avg), fillOpacity: st.n ? 0.95 : 1 }).addTo(LAYER);
      m.bindTooltip(`${s.id}: ${st.n} Fisch${st.n === 1 ? "" : "e"}${st.n ? ", Ø " + fmt(st.avg) + " cm" : ""}`, { direction: "top" });
      m.on("click", () => { selected = s.id; renderDetail(); $("spotDetail").scrollIntoView({ behavior: "smooth", block: "nearest" }); });
    });
    if (lastPos) { if (POSM) POSM.remove(); POSM = L.circleMarker([lastPos.lat, lastPos.lon], { radius: 6, color: "#1e6fd9", weight: 3, fillColor: "#1e6fd9", fillOpacity: .4 }).addTo(MAP).bindTooltip("Du"); }
  }
  function renderDetail() {
    const s = spotById(selected); if (!s) { $("spotDetail").innerHTML = `<p class="hint">Tippe auf einen Punkt oder eine Zeile.</p>`; return; }
    const st = spotStats(s); const all = D.catches.filter(c => c.spot === s.id).sort((a, b) => (b.cm || 0) - (a.cm || 0));
    $("spotDetail").innerHTML = `<h3>${esc(s.id)}</h3><p class="hint">${esc([s.water, s.zone].filter(Boolean).join(" · "))} · ${s.depth != null ? fmt(s.depth) + " m" : "Tiefe ?"} · ${esc(s.country || "DE")}</p>
      <div class="chips"><span class="chip ${st.n ? "good" : ""}">${st.n} Fisch${st.n === 1 ? "" : "e"}</span>${st.n ? `<span class="chip">Ø ${fmt(st.avg)} cm</span><span class="chip">max ${st.max} cm</span>` : ""}${st.miss ? `<span class="chip miss">${st.miss} Fehlbiss</span>` : ""}</div>
      ${s.struct ? `<p style="margin:0">${esc(s.struct)}</p>` : ""}
      ${all.length ? `<ul class="fl">${all.map(c => `<li class="${c.result !== "Gelandet" ? "missed" : c.cm > 25 ? "big" : ""}"><b>${c.result === "Gelandet" ? esc(c.species) + " " + c.cm + " cm" : esc(c.result)}</b> · ${dDE(c.date)} ${esc(c.time || "")}<small>${esc([c.lure, c.size ? c.size + '"' : "", c.color, c.weight ? c.weight + " g" : "", c.setup, c.light, c.pressure ? c.pressure + " hPa " + (c.pressure_trend || "").split(" (")[0] : ""].filter(Boolean).join(" · "))}</small></li>`).join("")}</ul>` : `<p class="hint">Noch kein Fisch.</p>`}
      <p class="hint">${s.lat.toFixed(6)}, ${s.lon.toFixed(6)} · <a href="https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}" target="_blank" rel="noopener">Route</a></p>`;
  }
  document.querySelectorAll("#segSpecies button").forEach(b => b.addEventListener("click", () => { filt = b.dataset.f; document.querySelectorAll("#segSpecies button").forEach(x => x.setAttribute("aria-pressed", x === b)); renderMap(); }));

  function renderAnalysis() {
    const cs = D.catches.filter(inC); const ss = D.sessions.filter(s => s.date && inC(s));
    const fish = cs.filter(c => c.result === "Gelandet"); const extra = D.sessions.reduce((a, s) => a + (s.extra_misses || 0), 0);
    let hrs = 0, ft = 0; ss.forEach(s => { const h = F.durH(s); if (h) { hrs += h; ft += D.catches.filter(c => c.session === s.id && c.result === "Gelandet").length; } });
    const big = fish.slice().sort((a, b) => (b.cm || 0) - (a.cm || 0))[0];
    $("kpi").innerHTML = [[fish.length, "Fische"], [fmt(hrs) + " h", "Angelzeit"], [hrs ? fmt(ft / hrs, 2) : "–", "Fische pro Stunde"], [cs.length ? Math.round(fish.length / (cs.length + (country === "all" ? extra : 0)) * 100) + " %" : "–", "Landequote"], [big ? big.cm + " cm" : "–", big ? "Größter: " + big.species : "Größter Fisch"], [ss.length, "Sessions"]]
      .map(x => `<div class="tile"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join("");
    const blocks = [
      ["Lichtphase", c => c.light], ["Setup", c => c.setup], ["Köder", c => c.lure], ["Farbe", c => c.color], ["Montage", c => c.rig], ["Tempo", c => c.tempo],
      ["Luftdruck-Tendenz", c => (c.pressure_trend || "").split(" (")[0] || null], ["Mondphase", c => c.moon], ["Abschnitt", c => (spotById(c.spot) || {}).zone], ["Monat", c => c.date ? c.date.slice(0, 7) : null]
    ];
    $("analysis").innerHTML = blocks.map(([title, fn]) => {
      const g = F.groupStats(cs, fn); const mx = Math.max(1, ...g.map(x => x.fish));
      return `<div class="card"><h3>Nach ${esc(title)}</h3><div class="tblwrap"><table><thead><tr><th>${esc(title)}</th><th class="n">Bisse</th><th class="n">Fische</th><th class="n">Ø cm</th><th class="n">Max</th></tr></thead><tbody>${g.map(x => `<tr><td>${esc(x.key)}</td><td class="n">${x.bites}</td><td class="n"><span class="bar" style="width:${x.fish / mx * 30}px"></span>${x.fish}</td><td class="n">${fmt(x.avg)}</td><td class="n">${x.max || "–"}</td></tr>`).join("")}</tbody></table></div></div>`;
    }).join("") + (() => {
      const rows = ss.map(s => { const h = F.durH(s); const n = D.catches.filter(c => c.session === s.id && c.result === "Gelandet").length; const sp = spotById((s.spots || [])[0]); const st = sp ? F.sunTimes(sp.lat, sp.lon, s.date) : null; const rel = st && s.start_time ? Math.round(F.hm2m(s.start_time) - st.su) : null; return { s, h, n, rel }; }).filter(x => x.h);
      return `<div class="card"><h3>Fische pro Stunde je Session</h3><p class="hint">Start relativ zum Sonnenuntergang (negativ = vorher)</p><div class="tblwrap"><table><thead><tr><th>Session</th><th class="n">Start vs. SU</th><th class="n">Dauer</th><th class="n">Fische</th><th class="n">F/Std</th></tr></thead><tbody>${rows.sort((a, b) => b.n / b.h - a.n / a.h).map(x => `<tr><td>${esc(x.s.id)} · ${dDE(x.s.date)}</td><td class="n">${x.rel == null ? "–" : (x.rel > 0 ? "+" : "") + x.rel + " min"}</td><td class="n">${fmt(x.h, 2)} h</td><td class="n">${x.n}</td><td class="n">${fmt(x.n / x.h, 2)}</td></tr>`).join("")}</tbody></table></div></div>`;
    })();
  }
  function renderBook() {
    const cs = D.catches.filter(inC).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    $("catchBody").innerHTML = cs.map(c => `<tr class="row" data-id="${esc(c.id)}"><td>${esc(c.id)}</td><td>${dDE(c.date)}</td><td>${esc(c.time || "")}</td><td>${esc(c.spot)}</td><td>${c.result === "Gelandet" ? esc(c.species) : `<span class="chip miss">${esc(c.result)}</span>`}</td><td class="n">${c.cm ?? "–"}</td><td>${esc([c.lure, c.size ? c.size + '"' : "", c.color].filter(Boolean).join(" · "))}</td><td>${esc(c.setup || "")}</td><td>${c.weather_status === "offen" ? `<span class="chip warn">offen</span>` : c.air_temp != null ? esc(fmt(c.air_temp) + " °C · " + (c.pressure ?? "–") + " hPa") : esc(c.weather_status || "")}</td></tr>`).join("") || `<tr><td colspan="9" class="hint">Noch keine Einträge. Unter „Konto“ kannst du deine bisherigen Fänge importieren.</td></tr>`;
    $("catchBody").querySelectorAll("tr.row").forEach(tr => tr.addEventListener("click", () => editCatch(tr.dataset.id)));
    const ss = D.sessions.filter(s => s.date && inC(s)).sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time));
    $("sessBody").innerHTML = ss.map(s => { const h = F.durH(s); const f = D.catches.filter(c => c.session === s.id && c.result === "Gelandet").length; const b = D.catches.filter(c => c.session === s.id).length;
      return `<tr><td>${esc(s.id)}${s.live && !s.end_time ? ' <span class="chip good">läuft</span>' : ""}</td><td>${dDE(s.date)}</td><td>${esc(s.start_time || "")}–${esc(s.end_time || "")}</td><td>${esc((s.spots || []).join(", "))}</td><td class="n">${h ? fmt(h, 2) + " h" : "–"}</td><td class="n">${b}</td><td class="n">${f}</td><td class="n">${h ? fmt(f / h, 2) : "–"}</td><td>${s.weather ? esc(F.wxSummary(s.weather)) : esc(s.note || "")}</td></tr>`; }).join("");
    $("dataInfo").textContent = `${D.spots.length} Spots · ${D.sessions.filter(s => s.date).length} Sessions · ${D.catches.length} Einträge auf diesem Gerät${Q.length ? ` · ${Q.length} noch nicht synchronisiert` : ""}.`;
    $("tackleBody").innerHTML = F.TACKLE.map(t => `<tr><td><b>${t[0]}</b></td><td>${esc(t[1])}</td></tr>`).join("");
  }
  function render() { fillSelects(); renderStatus(); renderSession(); renderMap(); renderAnalysis(); renderBook(); setSync(); if (window.FBDRUCK) window.FBDRUCK.refresh(); }

  /* ================= Reiter ================= */
  function showTab(v) {
    document.querySelectorAll(".tabbar button").forEach(x => x.setAttribute("aria-selected", x.dataset.v === v));
    document.querySelectorAll(".view").forEach(x => x.classList.toggle("on", x.id === "v-" + v));
    if (v === "karte") { ensureMap(); setTimeout(() => { if (MAP) { MAP.invalidateSize(); renderMap(); } }, 50); }
    window.scrollTo(0, 0);
  }
  document.querySelectorAll(".tabbar button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.v)));

  /* ================= Import / Export ================= */
  function importData(obj, label) {
    let n = 0;
    TABLES.forEach(t => (obj[t] || []).forEach(r => { if (!r.id) return; const i = D[t].findIndex(x => x.id === r.id); const row = clean(t, r); if (i >= 0) D[t][i] = row; else D[t].push(row); enqueue(t, "up", r.id); n++; }));
    saveLocal(); render(); flush(); show($("dataMsg"), `${label}: ${n} Datensätze übernommen.`);
  }
  $("btnImport").addEventListener("click", () => $("fileImport").click());
  $("fileImport").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; try { importData(JSON.parse(await f.text()), "Sicherung"); } catch (x) { show($("dataMsg"), "Datei nicht lesbar.", true); } });
  function download(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
  $("btnBackup").addEventListener("click", () => download("Fangbuch_" + F.todayISO() + ".json", new Blob([JSON.stringify(D, null, 1)], { type: "application/json" })));
  function exportXlsx() {
    if (!window.XLSX) return banner("Excel-Export braucht einmal Internet.", true);
    const wb = XLSX.utils.book_new();
    const cR = D.catches.slice().sort((a, b) => a.id.localeCompare(b.id)).map(c => ({ "Fang-ID": c.id, Session: c.session || "", Datum: c.date, Uhrzeit: c.time, Land: c.country, Spot: c.spot, Ergebnis: c.result, Fischart: c.species || "", "Länge cm": c.cm ?? "",
      Köder: c.lure || "", "Größe Zoll": c.size ?? "", Farbe: c.color || "", "Gewicht g": c.weight ?? "", Montage: c.rig || "", Setup: c.setup || "", Führung: c.retrieve || "", Tempo: c.tempo || "", Biss: c.bite || "",
      "Wasser °C": c.water_temp ?? "", "Luft °C": c.air_temp ?? "", "Luftdruck hPa": c.pressure ?? "", "Drucktendenz": c.pressure_trend || "", "Luftfeuchte %": c.humidity ?? "", "Wind km/h": c.wind_speed ?? "", "Windrichtung": F.compass(c.wind_dir), "Böen km/h": c.wind_gust ?? "",
      "Bewölkung %": c.cloud_cover ?? "", "Niederschlag mm": c.precip ?? "", Wetter: F.wmo(c.weather_code), Sonnenuntergang: c.sunset || "", Lichtphase: c.light || "", Mond: c.moon || "", "Mond %": c.moon_ill ?? "",
      Verbleib: c.release || "", Erfassung: c.capture || "", Wetterquelle: c.weather_src || c.weather_status || "", Breite: c.lat ?? "", Länge: c.lon ?? "", Notizen: c.notes || "" }));
    const sR = D.sessions.slice().sort((a, b) => a.id.localeCompare(b.id)).map(s => ({ Session: s.id, Datum: s.date || "", Start: s.start_time || "", Ende: s.end_time || "", "Dauer h": F.durH(s) ?? "", Land: s.country || "", Spots: (s.spots || []).join(", "),
      Bisse: D.catches.filter(c => c.session === s.id).length + (s.extra_misses || 0), Fische: D.catches.filter(c => c.session === s.id && c.result === "Gelandet").length, "Wetter Start": s.weather ? F.wxSummary(s.weather) : "", "Versuche ohne Biss": (s.attempts || []).map(a => a.text).join("; "), Notiz: s.note || "" }));
    const pR = D.spots.slice().sort((a, b) => a.id.localeCompare(b.id)).map(s => ({ Spot: s.id, Land: s.country || "", Gewässer: s.water || "", Abschnitt: s.zone || "", Breite: s.lat, Länge: s.lon, "Tiefe m": s.depth ?? "", Struktur: s.struct || "", Fische: D.catches.filter(c => c.spot === s.id && c.result === "Gelandet").length }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cR), "Fänge"); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sR), "Sessions");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pR), "Spots");
    const lR = D.plans.slice().sort((a, b) => a.id.localeCompare(b.id)).map(p => ({ ID: p.id, Name: p.name || "", Land: p.country || "", Gewässer: p.water || "", Ort: p.place || "", Erlaubnis: permitLabel(p.permit), "Geprüft am": p.checked || "", Zielfisch: p.target || "", Breite: p.lat, Länge: p.lon, Notizen: p.notes || "" }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lR.length ? lR : [{ ID: "" }]), "Planung");XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(F.TACKLE.map(t => ({ Code: t[0], Kombo: t[1] }))), "Tackle");
    download("Fangbuch_" + F.todayISO() + ".xlsx", new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  }
  $("btnExport").addEventListener("click", exportXlsx); $("btnExport2").addEventListener("click", exportXlsx);

  /* ================= Start ================= */
  resetForm(); render();
  setInterval(() => { if (activeSession()) renderSession(); }, 30000);
  initAuth().catch(e => setSync("Anmeldung: " + e.message)).finally(() => { if (navigator.onLine) setTimeout(() => backfill(false), 1500); });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => { });
  window.FBAPP = { D, render, importData, showTab, get Q() { return Q; }, get addMode() { return addMode; } };
})();
