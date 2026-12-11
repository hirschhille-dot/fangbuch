/* LuckyBite – Luftdruck-Ampel: Druckstabilität und Fischarten-Eignung über den Niederlanden (Open-Meteo, 3/5/7 Tage) */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmt = (v, d = 1) => v == null || isNaN(v) ? "–" : Number(v).toFixed(d).replace(".", ",");

  /* Raster: 0,25° über NL und Randgebiete (17 × 12 = 204 Punkte) */
  const LON0 = 3.25, LAT0 = 50.75, STEP = 0.25, NX = 17, NY = 12;
  const BOUNDS = [[LAT0 - STEP / 2, LON0 - STEP / 2], [LAT0 + (NY - 0.5) * STEP, LON0 + (NX - 0.5) * STEP]];
  const LS_KEY = "fb.druck.v1", MAX_AGE = 3 * 3600e3;

  let map = null, overlay = null, pin = null, on = false, days = 3, mode = "stab", data = null, sel = null, busy = false;

  /* ---------- Bewertung ---------- */
  // Unruhe-Score 0–100 (0 = stabil): Tempo 40 %, Spanne 30 %, Hin und Her 30 %
  function unrest(p, i0, n) {
    let mn = 1e9, mx = -1e9, t = 0;
    for (let i = i0; i <= i0 + n; i++) { mn = Math.min(mn, p[i]); mx = Math.max(mx, p[i]); if (i >= 3) t = Math.max(t, Math.abs(p[i] - p[i - 3])); }
    let s = 0; const dn = Math.floor(n / 24);
    for (let k = 0; k < dn; k++) s += Math.abs(p[i0 + (k + 1) * 24] - p[i0 + k * 24]);
    const z = s - Math.abs(p[i0 + dn * 24] - p[i0]), r = mx - mn;
    return { t, r, z, s: 100 * (0.4 * Math.min(1, t / 3) + 0.3 * Math.min(1, r / 20) + 0.3 * Math.min(1, z / 15)) };
  }
  // Stündliche Eignung 0–1 je Fischart (0,5 = neutral). Faustregeln, siehe Info-Text.
  const clamp = v => Math.max(0, Math.min(1, v));
  const RULES = {
    Zander(p, d3, d24) {
      let v = 0.5;
      if (d3 <= -0.3 && d3 >= -1.5) v += 0.35;                 // leicht fallend, Front im Anzug
      else if (Math.abs(d3) < 0.3 && Math.abs(d24) < 3) v += 0.2; // stabil
      if (d3 < -2.5) v -= 0.2;                                  // Sturz, Sturmtief
      if (d24 < -8) v -= 0.45;                                  // sehr starker Fall über 24 h
      if (d24 > 5) v -= 0.4; else if (d24 > 3) v -= 0.2;        // Anstieg nach Kaltfront
      if (p > 1028 && Math.abs(d24) < 3) v -= 0.15;             // festes Hoch, meist klar
      return clamp(v);
    },
    Hecht(p, d3, d24) {
      let v = 0.5;
      if (p < 1010) v += 0.2; if (p < 1000) v += 0.1;            // tiefer Druck
      if (d3 <= -0.3 && d3 >= -3) v += 0.25;                     // fallend
      if (d24 > 6) v -= 0.4; else if (d24 > 3) v -= 0.2;         // Anstieg nach Front
      if (p > 1028) v -= 0.15;                                   // Hoch
      return clamp(v);
    },
    Barsch(p, d3, d24) {
      let v = 0.5;
      if (Math.abs(d3) < 0.4 && Math.abs(d24) < 3) v += 0.35;   // stabil
      if (Math.abs(d24) > 8) v -= 0.35; else if (Math.abs(d24) > 5) v -= 0.2;
      if (Math.abs(d3) > 1.5) v -= 0.15;
      if (d24 > 5) v -= 0.1;                                     // Anstieg nach Front zusätzlich
      return clamp(v);
    }
  };
  function suit(p, i0, n, sp) {
    const f = RULES[sp]; let s = 0, c = 0;
    for (let i = i0; i < i0 + n; i++) { if (i < 24) continue; s += f(p[i], p[i] - p[i - 3], p[i] - p[i - 24]); c++; }
    return c ? 100 * s / c : 50;
  }
  // Wert 0–100, hoch = grün
  function value(p, i0, n) { return mode === "stab" ? 100 - unrest(p, i0, n).s : suit(p, i0, n, mode); }

  const COL = [[0, [214, 58, 48]], [30, [238, 133, 52]], [50, [240, 200, 64]], [70, [140, 196, 72]], [100, [38, 160, 92]]];
  function col(v) { for (let i = 1; i < COL.length; i++) if (v <= COL[i][0]) { const [a, ca] = COL[i - 1], [b, cb] = COL[i], f = (v - a) / (b - a); return ca.map((c, j) => Math.round(c + (cb[j] - c) * f)); } return COL[4][1]; }
  const rgb = v => `rgb(${col(v).join(",")})`;
  const verdict = v => mode === "stab" ? (v >= 75 ? "ruhig" : v >= 50 ? "leicht unruhig" : v >= 28 ? "unruhig" : "sehr wechselhaft") : (v >= 65 ? "günstig" : v >= 52 ? "eher günstig" : v >= 40 ? "neutral" : "ungünstig");

  /* ---------- Daten ---------- */
  function startIndex() {
    const t = data.time, now = new Date(); const pad = n => String(n).padStart(2, "0");
    const key = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
    const i = t.indexOf(key); return i >= 24 ? i : Math.max(24, t.findIndex(x => x >= key));
  }
  async function load(force) {
    if (!force) { try { const c = JSON.parse(localStorage.getItem(LS_KEY) || "null"); if (c && Date.now() - c.at < MAX_AGE) { data = c; return; } } catch (e) { /* ignorieren */ } }
    const lats = [], lons = [];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { lats.push((LAT0 + j * STEP).toFixed(2)); lons.push((LON0 + i * STEP).toFixed(2)); }
    const qs = new URLSearchParams({ latitude: lats.join(","), longitude: lons.join(","), hourly: "pressure_msl", past_days: "1", forecast_days: "8", timezone: "Europe/Berlin" });
    const res = await fetch("https://api.open-meteo.com/v1/forecast?" + qs);
    if (!res.ok) throw new Error("Open-Meteo antwortet nicht (" + res.status + ")");
    const j = await res.json(); const arr = Array.isArray(j) ? j : [j];
    if (arr.length !== NX * NY) throw new Error("Unvollständige Antwort");
    data = { at: Date.now(), time: arr[0].hourly.time, p: arr.map(o => o.hourly.pressure_msl.map(v => v == null ? null : Math.round(v * 10) / 10)) };
    data.p.forEach(s => { for (let i = 1; i < s.length; i++) if (s[i] == null) s[i] = s[i - 1]; });
    try { localStorage.setItem(LS_KEY, JSON.stringify(data)); } catch (e) { /* Speicher voll: dann eben ohne Zwischenspeicher */ }
  }
  // Druckreihe an beliebigem Punkt (bilinear zwischen Rasterpunkten)
  function seriesAt(lat, lon) {
    const fx = Math.max(0, Math.min(NX - 1.001, (lon - LON0) / STEP)), fy = Math.max(0, Math.min(NY - 1.001, (lat - LAT0) / STEP));
    const x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y, g = (i, j) => data.p[j * NX + i];
    const a = g(x, y), b = g(x + 1, y), c = g(x, y + 1), d = g(x + 1, y + 1);
    return a.map((_, k) => (a[k] * (1 - ax) + b[k] * ax) * (1 - ay) + (c[k] * (1 - ax) + d[k] * ax) * ay);
  }

  /* ---------- Zeichnen ---------- */
  function drawOverlay() {
    if (!map || !data) return;
    const i0 = startIndex(), n = Math.min(days * 24, data.time.length - 1 - i0);
    const v = data.p.map(s => value(s, i0, n));
    const W = 220, H = 200, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const cx = cv.getContext("2d"), im = cx.createImageData(W, H);
    const merc = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
    const yN = merc(BOUNDS[1][0]), yS = merc(BOUNDS[0][0]);
    for (let r = 0; r < H; r++) {
      const my = yN - (r + 0.5) / H * (yN - yS), lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * 180 / Math.PI;
      const fy = Math.max(0, Math.min(NY - 1.001, (lat - LAT0) / STEP)), y = Math.floor(fy), ay = fy - y;
      for (let c = 0; c < W; c++) {
        const lon = BOUNDS[0][1] + (c + 0.5) / W * (BOUNDS[1][1] - BOUNDS[0][1]);
        const fx = Math.max(0, Math.min(NX - 1.001, (lon - LON0) / STEP)), x = Math.floor(fx), ax = fx - x;
        const val = (v[y * NX + x] * (1 - ax) + v[y * NX + x + 1] * ax) * (1 - ay) + (v[(y + 1) * NX + x] * (1 - ax) + v[(y + 1) * NX + x + 1] * ax) * ay;
        im.data.set([...col(val), 255], (r * W + c) * 4);
      }
    }
    cx.putImageData(im, 0, 0);
    if (overlay) overlay.setUrl(cv.toDataURL()); else overlay = L.imageOverlay(cv.toDataURL(), BOUNDS, { pane: "druck", opacity: 0.55, interactive: false }).addTo(map);
    const t0 = data.time[i0], t1 = data.time[i0 + n];
    $("drStatus").textContent = `Open-Meteo, Stand ${new Date(data.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} · ${dLabel(t0)} bis ${dLabel(t1)}`;
    renderPoint();
  }
  const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const dLabel = iso => { const d = new Date(iso); return WD[d.getDay()] + " " + d.getDate() + "."; };

  function renderPoint() {
    const box = $("drPoint");
    if (!sel || !data) { box.innerHTML = `<p class="hint">Tippe auf die Karte, um einen Ort zu bewerten.</p>`; return; }
    const p = seriesAt(sel.lat, sel.lon), i0 = startIndex(), n = Math.min(days * 24, p.length - 1 - i0), v = value(p, i0, n), u = unrest(p, i0, n);
    const now = p[i0], d3 = now - p[i0 - 3], d24 = now - p[i0 - 24];
    const dayCells = [];
    for (let k = 0; k < 7 && i0 + (k + 1) * 24 < p.length; k++) {
      const a = i0 + k * 24, dv = mode === "stab" ? 100 - unrest(p, a, 24).s : suit(p, a, 24, mode);
      dayCells.push(`<span class="dr-day${k < days ? "" : " fade"}" style="--c:${rgb(dv)}"><b>${dLabel(data.time[a])}</b><i>${Math.round(dv)}</i><small>${fmt(p[a + 24] - p[a])}</small></span>`);
    }
    box.innerHTML = `<div class="row-between"><h3>${esc(sel.name)}</h3><span class="chip" style="border-color:${rgb(v)};color:${rgb(v)};font-weight:700">${Math.round(v)} · ${verdict(v)}</span></div>
      <p class="hint">Jetzt ${fmt(now)} hPa · ${fmt(d3)} hPa/3 h · ${fmt(d24)} hPa/24 h · im Zeitraum: Spanne ${fmt(u.r)} hPa, max. ${fmt(u.t)} hPa/3 h, Hin und Her ${fmt(u.z)} hPa</p>
      <div class="dr-days">${dayCells.join("")}</div>
      <p class="hint">Je Tag: Wert 0–100 (${mode === "stab" ? "Ruhe" : "Eignung " + mode}) und Druckänderung über 24 h. Blasse Tage liegen außerhalb des gewählten Zeitraums.</p>`;
  }

  /* ---------- Eigene Fänge nach Drucktendenz ---------- */
  function ownCatches() {
    const D = window.FBAPP && window.FBAPP.D; const box = $("drOwn");
    if (!D) { box.textContent = ""; return; }
    const sp = mode === "stab" ? null : mode;
    const fs = D.catches.filter(c => c.result === "Gelandet" && (!sp || c.species === sp) && c.pressure_trend);
    const g = {}; fs.forEach(c => { const k = c.pressure_trend.split(" (")[0]; g[k] = (g[k] || 0) + 1; });
    const order = ["stark fallend", "fallend", "stabil", "steigend", "stark steigend"];
    box.innerHTML = fs.length
      ? `Deine ${sp ? esc(sp) + "-" : ""}Fänge nach Drucktendenz (3 h): ` + order.filter(k => g[k]).map(k => `<b>${k}</b> ${g[k]}`).join(" · ") + (fs.length < 15 ? ". Noch zu wenige für ein Muster." : ".")
      : `Noch keine ${sp ? esc(sp) + "-" : ""}Fänge mit Druckdaten. Jeder neue Fang wird automatisch mit Drucktendenz gespeichert.`;
  }

  /* ---------- Steuerung ---------- */
  async function refresh(force) {
    if (busy) return; busy = true; $("drStatus").textContent = "Lade Luftdruck-Vorhersage …";
    try { await load(force); drawOverlay(); }
    catch (e) { $("drStatus").textContent = "Vorhersage nicht geladen: " + e.message + (navigator.onLine ? "" : " (offline)"); }
    busy = false;
  }
  function setOn(v) {
    on = v; $("btnDruck").setAttribute("aria-pressed", v); $("druckCard").classList.toggle("hidden", !v);
    if (!map) return;
    if (v) { map.fitBounds([[50.75, 3.35], [53.55, 7.2]]); refresh(false); }
    else { if (overlay) { overlay.remove(); overlay = null; } if (pin) { pin.remove(); pin = null; } }
  }
  function setMode(m) {
    mode = m; document.querySelectorAll("#drMode button").forEach(b => b.setAttribute("aria-pressed", b.dataset.m === m));
    $("drLegL").textContent = m === "stab" ? "wechselhaft" : "ungünstig"; $("drLegR").textContent = m === "stab" ? "ruhig" : "günstig";
    document.querySelectorAll(".dr-info details").forEach(d => { d.open = d.dataset.m === m; });
    ownCatches(); if (on) drawOverlay();
  }
  function init() {
    if (!$("btnDruck")) return;
    $("btnDruck").addEventListener("click", () => setOn(!on));
    document.querySelectorAll("#drDays button").forEach(b => b.addEventListener("click", () => { days = +b.dataset.d; document.querySelectorAll("#drDays button").forEach(x => x.setAttribute("aria-pressed", x === b)); if (on) drawOverlay(); }));
    document.querySelectorAll("#drMode button").forEach(b => b.addEventListener("click", () => setMode(b.dataset.m)));
    $("drReload").addEventListener("click", () => refresh(true));
    setMode("stab");
  }
  // Wird von app.js aufgerufen, sobald die Leaflet-Karte steht
  function attach(m) {
    map = m; map.createPane("druck"); map.getPane("druck").style.zIndex = 350; map.getPane("druck").style.pointerEvents = "none";
    map.on("click", e => {
      if (!on || (window.FBAPP && window.FBAPP.addMode)) return;
      const { lat, lng } = e.latlng;
      if (lat < BOUNDS[0][0] || lat > BOUNDS[1][0] || lng < BOUNDS[0][1] || lng > BOUNDS[1][1]) { sel = null; renderPoint(); return; }
      sel = { lat, lon: lng, name: `${fmt(lat, 2)}° N, ${fmt(lng, 2)}° O` };
      if (pin) pin.setLatLng(e.latlng); else pin = L.circleMarker(e.latlng, { radius: 7, color: "#fff", weight: 3, fillColor: "#15302c", fillOpacity: 1, interactive: false }).addTo(map);
      renderPoint(); $("drPoint").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    if (on) setOn(true);
  }
  window.FBDRUCK = { attach, refresh: () => { ownCatches(); } };
  init();
})();
