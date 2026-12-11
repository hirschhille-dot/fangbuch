/* LuckyBite – Luftdruck-Ampel: Druckstabilität und Eignung für Zander, Hecht, Barsch (Open-Meteo, 24 h bis 7 Tage).
   Das Raster folgt dem Kartenausschnitt: beim Verschieben oder Zoomen wird für den sichtbaren Bereich neu geladen. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fmt = (v, d = 1) => v == null || isNaN(v) ? "–" : Number(v).toFixed(d).replace(".", ",");
  const SPECIES = ["Barsch", "Zander", "Hecht"];
  const SPC = { Barsch: "#e07a1f", Zander: "#c0336e", Hecht: "#3d9440" };
  // Kombifarben für „Arten“: Schlüssel = Anfangsbuchstaben der günstigen Arten
  const COMBO = {
    B: ["Barsch", "#e07a1f"], Z: ["Zander", "#c0336e"], H: ["Hecht", "#3d9440"],
    BZ: ["Barsch + Zander", "#e23b2e"], BH: ["Barsch + Hecht", "#e3bd1c"], ZH: ["Zander + Hecht", "#2f6fd6"],
    BZH: ["Alle drei", "#6a35b8"]
  };
  const GOOD = 60;                 // ab diesem Wert gilt eine Art im Arten-Modus als günstig
  const LS_KEY = "fb.druck.v2", MAX_AGE = 3 * 3600e3, MAXPTS = 240;

  let map = null, overlay = null, pin = null, on = false, days = 3, mode = "stab", grid = null, sel = null, tok = 0, timer = null;
  const cache = new Map();

  /* ---------- Bewertung ---------- */
  // Unruhe 0–100 (0 = stabil): Tempo 40 %, Spanne 30 %, Hin und Her 30 %
  function unrest(p, i0, n) {
    let mn = 1e9, mx = -1e9, t = 0;
    for (let i = i0; i <= i0 + n; i++) { mn = Math.min(mn, p[i]); mx = Math.max(mx, p[i]); if (i >= 3) t = Math.max(t, Math.abs(p[i] - p[i - 3])); }
    let s = 0; const dn = Math.floor(n / 24);
    for (let k = 0; k < dn; k++) s += Math.abs(p[i0 + (k + 1) * 24] - p[i0 + k * 24]);
    const z = s - Math.abs(p[i0 + dn * 24] - p[i0]), r = mx - mn;
    return { t, r, z, s: 100 * (0.4 * Math.min(1, t / 3) + 0.3 * Math.min(1, r / 20) + 0.3 * Math.min(1, z / 15)) };
  }
  const clamp = v => Math.max(0, Math.min(1, v));
  // Stündliche Eignung 0–1 je Art (0,5 = neutral). Faustregeln, siehe Infotext.
  const RULES = {
    Zander(p, d3, d24) {
      let v = 0.5;
      if (d3 <= -0.3 && d3 >= -1.5) v += 0.35;                    // leicht fallend, Front im Anzug
      else if (Math.abs(d3) < 0.3 && Math.abs(d24) < 3) v += 0.2;  // stabil
      if (d3 < -2.5) v -= 0.2;                                     // Sturz
      if (d24 < -8) v -= 0.45;                                     // sehr starker Fall
      if (d24 > 5) v -= 0.4; else if (d24 > 3) v -= 0.2;           // Anstieg nach Kaltfront
      if (p > 1028 && Math.abs(d24) < 3) v -= 0.15;                // festes, klares Hoch
      return clamp(v);
    },
    Hecht(p, d3, d24) {
      let v = 0.5;
      if (p < 1010) v += 0.2; if (p < 1000) v += 0.1;
      if (d3 <= -0.3 && d3 >= -3) v += 0.25;
      if (d24 > 6) v -= 0.4; else if (d24 > 3) v -= 0.2;
      if (p > 1028) v -= 0.15;
      return clamp(v);
    },
    Barsch(p, d3, d24) {
      let v = 0.5;
      if (Math.abs(d3) < 0.4 && Math.abs(d24) < 3) v += 0.35;
      if (Math.abs(d24) > 8) v -= 0.35; else if (Math.abs(d24) > 5) v -= 0.2;
      if (Math.abs(d3) > 1.5) v -= 0.15;
      if (d24 > 5) v -= 0.1;
      return clamp(v);
    }
  };
  const hourly = (sp, p, i) => RULES[sp](p[i], p[i] - p[i - 3], p[i] - p[i - 24]);
  const hourlyCalm = (p, i) => 1 - clamp(Math.abs(p[i] - p[i - 3]) / 2.5 * 0.6 + Math.abs(p[i] - p[i - 24]) / 10 * 0.4);
  function suit(p, i0, n, sp) { let s = 0, c = 0; for (let i = Math.max(24, i0); i < i0 + n; i++) { s += hourly(sp, p, i); c++; } return c ? 100 * s / c : 50; }
  const calm = (p, i0, n) => 100 - unrest(p, i0, n).s;
  // Werte je Rasterpunkt für den aktuellen Modus: eine Zahl oder (Arten) drei Zahlen
  function values(p, i0, n) { return mode === "stab" ? [calm(p, i0, n)] : mode === "arten" ? SPECIES.map(s => suit(p, i0, n, s)) : [suit(p, i0, n, mode)]; }

  const COL = [[0, [214, 58, 48]], [30, [238, 133, 52]], [50, [240, 200, 64]], [70, [140, 196, 72]], [100, [38, 160, 92]]];
  function col(v) { for (let i = 1; i < COL.length; i++) if (v <= COL[i][0]) { const [a, ca] = COL[i - 1], [b, cb] = COL[i], f = (v - a) / (b - a); return ca.map((c, j) => Math.round(c + (cb[j] - c) * f)); } return COL[4][1]; }
  const rgb = v => `rgb(${col(v).join(",")})`;
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const comboKey = vs => SPECIES.map((s, i) => vs[i] >= GOOD ? s[0] : "").join("");
  const verdict = v => mode === "stab" ? (v >= 75 ? "ruhig" : v >= 50 ? "leicht unruhig" : v >= 28 ? "unruhig" : "sehr wechselhaft") : (v >= 65 ? "günstig" : v >= 52 ? "eher günstig" : v >= 40 ? "neutral" : "ungünstig");

  /* ---------- Raster passend zum Kartenausschnitt ---------- */
  const STEPS = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2];
  function wanted() {
    const b = map.getBounds(), s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
    const sp = Math.max(n - s, (e - w) * Math.cos((s + n) / 360 * Math.PI));
    let i = STEPS.findIndex(x => x >= sp / 13); if (i < 0) i = STEPS.length - 1;
    for (; ; i++) {
      const st = STEPS[Math.min(i, STEPS.length - 1)];
      const lat0 = Math.max(-80, Math.floor(s / st) * st - st), lat1 = Math.min(80, Math.ceil(n / st) * st + st);
      const lon0 = Math.floor(w / st) * st - st, lon1 = Math.ceil(e / st) * st + st;
      const g = { step: st, lat0: +lat0.toFixed(4), lon0: +lon0.toFixed(4), ny: Math.round((lat1 - lat0) / st) + 1, nx: Math.round((lon1 - lon0) / st) + 1 };
      if (g.nx * g.ny <= MAXPTS || i >= STEPS.length - 1) { g.key = `${st}|${g.lat0}|${g.lon0}|${g.nx}|${g.ny}`; return g; }
    }
  }
  const gBounds = g => [[g.lat0 - g.step / 2, g.lon0 - g.step / 2], [g.lat0 + (g.ny - 0.5) * g.step, g.lon0 + (g.nx - 0.5) * g.step]];
  // Deckt das geladene Raster den Ausschnitt in passender Auflösung ab?
  function covers(g, w) {
    if (!g || Date.now() - g.at > MAX_AGE) return false;
    if (g.step > w.step * 1.01 || g.step < w.step / 2.6) return false;
    return g.lat0 <= w.lat0 + 1e-6 && g.lon0 <= w.lon0 + 1e-6 && g.lat0 + (g.ny - 1) * g.step >= w.lat0 + (w.ny - 1) * w.step - 1e-6 && g.lon0 + (g.nx - 1) * g.step >= w.lon0 + (w.nx - 1) * w.step - 1e-6;
  }
  async function fetchGrid(w) {
    const lats = [], lons = [];
    for (let j = 0; j < w.ny; j++) for (let i = 0; i < w.nx; i++) { lats.push((w.lat0 + j * w.step).toFixed(3)); lons.push((w.lon0 + i * w.step).toFixed(3)); }
    const qs = new URLSearchParams({ latitude: lats.join(","), longitude: lons.join(","), hourly: "pressure_msl", past_days: "1", forecast_days: "8", timezone: "Europe/Berlin" });
    const res = await fetch("https://api.open-meteo.com/v1/forecast?" + qs);
    if (!res.ok) throw new Error("Open-Meteo antwortet nicht (" + res.status + ")");
    const j = await res.json(); const arr = Array.isArray(j) ? j : [j];
    if (arr.length !== w.nx * w.ny) throw new Error("Unvollständige Antwort");
    const g = Object.assign({}, w, { at: Date.now(), time: arr[0].hourly.time, p: arr.map(o => o.hourly.pressure_msl.map(v => v == null ? null : Math.round(v * 10) / 10)) });
    g.p.forEach(s => { if (s[0] == null) s[0] = s.find(v => v != null) ?? 1013; for (let i = 1; i < s.length; i++) if (s[i] == null) s[i] = s[i - 1]; });
    return g;
  }
  function remember(g) {
    cache.set(g.key, g); while (cache.size > 6) cache.delete(cache.keys().next().value);
    try { localStorage.setItem(LS_KEY, JSON.stringify(g)); } catch (e) { /* zu groß oder gesperrt: nur im Speicher */ }
  }
  function fromStore() { try { localStorage.removeItem("fb.druck.v1"); const g = JSON.parse(localStorage.getItem(LS_KEY) || "null"); if (g && Date.now() - g.at < MAX_AGE) cache.set(g.key, g); } catch (e) { /* ignorieren */ } }

  async function update(force) {
    if (!on || !map) return;
    const w = wanted(), my = ++tok;
    let g = force ? null : (covers(grid, w) ? grid : [...cache.values()].find(c => covers(c, w)));
    if (!g) {
      status("Lade Luftdruck-Vorhersage für diesen Ausschnitt …");
      try { g = await fetchGrid(w); remember(g); }
      catch (e) { if (my === tok) status("Vorhersage nicht geladen: " + e.message + (navigator.onLine ? "" : " (offline)")); return; }
      if (my !== tok) return;
    }
    if (g === grid && overlay) return;
    grid = g; draw();
  }
  const status = t => { $("drStatus").textContent = t; };
  function startIndex(time) {
    const now = new Date(), pad = n => String(n).padStart(2, "0");
    const key = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
    const i = time.indexOf(key); return i >= 24 ? i : Math.max(24, time.findIndex(x => x >= key));
  }
  const span = (len, i0) => Math.min(days * 24, len - 1 - i0);
  function seriesAt(g, lat, lon) {
    const fx = Math.max(0, Math.min(g.nx - 1.001, (lon - g.lon0) / g.step)), fy = Math.max(0, Math.min(g.ny - 1.001, (lat - g.lat0) / g.step));
    const x = Math.floor(fx), y = Math.floor(fy), ax = fx - x, ay = fy - y, at = (i, j) => g.p[j * g.nx + i];
    const a = at(x, y), b = at(x + 1, y), c = at(x, y + 1), d = at(x + 1, y + 1);
    return a.map((_, k) => (a[k] * (1 - ax) + b[k] * ax) * (1 - ay) + (c[k] * (1 - ax) + d[k] * ax) * ay);
  }

  /* ---------- Kartenebene ---------- */
  function draw() {
    if (!map || !grid) return;
    const g = grid, i0 = startIndex(g.time), n = span(g.time.length, i0);
    const V = g.p.map(s => values(s, i0, n)), K = V[0].length;
    const B = gBounds(g), W = Math.min(420, g.nx * 24), H = Math.min(420, g.ny * 24);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const cx = cv.getContext("2d"), im = cx.createImageData(W, H);
    const merc = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
    const yN = merc(B[1][0]), yS = merc(B[0][0]), vs = new Array(K);
    for (let r = 0; r < H; r++) {
      const my = yN - (r + 0.5) / H * (yN - yS), lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * 180 / Math.PI;
      const fy = Math.max(0, Math.min(g.ny - 1.001, (lat - g.lat0) / g.step)), y = Math.floor(fy), ay = fy - y;
      for (let c = 0; c < W; c++) {
        const lon = B[0][1] + (c + 0.5) / W * (B[1][1] - B[0][1]);
        const fx = Math.max(0, Math.min(g.nx - 1.001, (lon - g.lon0) / g.step)), x = Math.floor(fx), ax = fx - x;
        const a = V[y * g.nx + x], b = V[y * g.nx + x + 1], cc = V[(y + 1) * g.nx + x], d = V[(y + 1) * g.nx + x + 1];
        for (let k = 0; k < K; k++) vs[k] = (a[k] * (1 - ax) + b[k] * ax) * (1 - ay) + (cc[k] * (1 - ax) + d[k] * ax) * ay;
        let px;
        if (mode === "arten") {
          const key = comboKey(vs);
          if (!key) px = [0, 0, 0, 0];
          else { const best = Math.max(...vs); px = [...hex(COMBO[key][1]), Math.round(120 + 135 * clamp((best - GOOD) / 20))]; }
        } else px = [...col(vs[0]), 255];
        im.data.set(px, (r * W + c) * 4);
      }
    }
    cx.putImageData(im, 0, 0);
    const url = cv.toDataURL(), op = mode === "arten" ? 0.7 : 0.5;
    if (overlay) { overlay.setUrl(url); overlay.setBounds(L.latLngBounds(B)); overlay.setOpacity(op); }
    else overlay = L.imageOverlay(url, B, { pane: "druck", opacity: op, interactive: false }).addTo(map);
    status(`Open-Meteo, Stand ${new Date(g.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} · ${dLabel(g.time[i0])} ${g.time[i0].slice(11, 16)} bis ${dLabel(g.time[i0 + n])} · Raster ca. ${fmt(g.step * 111, 0)} km`);
    renderPoint();
  }
  const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const dLabel = iso => { const d = new Date(iso); return WD[d.getDay()] + " " + d.getDate() + "."; };

  /* ---------- Ort: Kennzahlen, Verlauf, Tage ---------- */
  function renderPoint() {
    const box = $("drPoint");
    if (!sel) { box.innerHTML = `<p class="hint">Tippe auf die Karte, um einen Ort zu bewerten.</p>`; return; }
    const p = sel.p, time = sel.time, i0 = startIndex(time), n = span(p.length, i0), u = unrest(p, i0, n);
    const now = p[i0], d3 = now - p[i0 - 3], d24 = now - p[i0 - 24];
    let head;
    if (mode === "arten") {
      const vs = SPECIES.map(s => suit(p, i0, n, s)), key = comboKey(vs);
      head = `<span class="chip" style="${key ? `border-color:${COMBO[key][1]};color:${COMBO[key][1]};` : ""}font-weight:700">${key ? "Günstig: " + COMBO[key][0] : "Keine Art klar günstig"}</span>`;
    } else { const v = mode === "stab" ? calm(p, i0, n) : suit(p, i0, n, mode); head = `<span class="chip" style="border-color:${rgb(v)};color:${rgb(v)};font-weight:700">${Math.round(v)} · ${verdict(v)}</span>`; }
    const nd = Math.min(7, Math.floor((p.length - 1 - i0) / 24));
    const dayVal = (k, sp) => { const a = i0 + k * 24; return sp === "stab" ? calm(p, a, 24) : suit(p, a, 24, sp); };
    let daysHtml;
    if (mode === "arten") {
      daysHtml = `<div class="dr-tbl" style="--nd:${nd}">${SPECIES.map(s => `<span class="dr-sp" style="color:${SPC[s]}">${s}</span>` + Array.from({ length: nd }, (_, k) => { const v = dayVal(k, s); return `<span class="dr-c${k < days ? "" : " fade"}${v >= GOOD ? " good" : ""}" style="--c:${v >= GOOD ? SPC[s] : rgb(v)}">${Math.round(v)}</span>`; }).join("")).join("")}<span></span>${Array.from({ length: nd }, (_, k) => `<span class="dr-d">${dLabel(time[i0 + k * 24])}</span>`).join("")}</div>`;
    } else daysHtml = `<div class="dr-days">${Array.from({ length: nd }, (_, k) => { const v = dayVal(k, mode); return `<span class="dr-day${k < days ? "" : " fade"}" style="--c:${rgb(v)}"><b>${dLabel(time[i0 + k * 24])}</b><i>${Math.round(v)}</i><small>${fmt(p[i0 + (k + 1) * 24] - p[i0 + k * 24])}</small></span>`; }).join("")}</div>`;
    box.innerHTML = `<div class="row-between"><h3>${esc(sel.name)}</h3>${head}</div>
      <p class="hint">Jetzt ${fmt(now)} hPa · ${fmt(d3)} hPa/3 h · ${fmt(d24)} hPa/24 h · im Zeitraum: Spanne ${fmt(u.r)} hPa, max. ${fmt(u.t)} hPa/3 h, Hin und Her ${fmt(u.z)} hPa</p>
      <svg class="dr-chart" id="drChart" role="img" aria-label="Luftdruckverlauf am gewählten Ort"></svg>
      <p class="hint">${mode === "arten" ? "Linie: Luftdruck. Bänder darunter: Stunden, in denen die Art günstig ist (kräftig = sehr günstig)." : `Linie: Luftdruck, Farbe je Stunde nach ${mode === "stab" ? "Ruhe" : "Eignung für " + mode}.`} Hell hinterlegt: gewählter Zeitraum.</p>
      ${daysHtml}
      <p class="hint">${mode === "arten" ? `Je Tag Eignung 0–100, ab ${GOOD} in der Farbe der Art.` : "Je Tag Wert 0–100 und Druckänderung über 24 h."} Blasse Tage liegen außerhalb des gewählten Zeitraums.</p>`;
    chart();
  }
  function chart() {
    const sv = $("drChart"); if (!sv || !sel) return;
    const p = sel.p, time = sel.time, i0 = startIndex(time), last = Math.min(p.length - 1, i0 + 7 * 24), a0 = i0 - 24;
    const strips = mode === "arten" ? 3 : 0, sh = 9, w = sv.clientWidth || 320, l = 36, r = 6, t = 8, ph = 140, h = t + ph + 18 + strips * (sh + 3) + (strips ? 4 : 0);
    const seg = p.slice(a0, last + 1), mn = Math.floor(Math.min(...seg) - 1), mx = Math.ceil(Math.max(...seg) + 1);
    const X = i => l + (i - a0) / (last - a0) * (w - l - r), Y = v => t + (mx - v) / (mx - mn) * ph, n = span(p.length, i0);
    let o = `<rect x="${X(i0)}" y="${t}" width="${X(i0 + n) - X(i0)}" height="${ph}" class="dr-win"/>`;
    const st = mx - mn > 24 ? 10 : mx - mn > 10 ? 5 : 2;
    for (let v = Math.ceil(mn / st) * st; v <= mx; v += st) o += `<line x1="${l}" x2="${w - r}" y1="${Y(v)}" y2="${Y(v)}" class="dr-grid"/><text x="${l - 4}" y="${Y(v) + 4}" text-anchor="end" class="dr-ax">${v}</text>`;
    const narrow = w < 380; let k = 0;
    for (let i = a0; i <= last; i++) {
      if (time[i].slice(11, 13) !== "00") continue;
      o += `<line x1="${X(i)}" x2="${X(i)}" y1="${t}" y2="${t + ph}" class="dr-grid"/>`;
      if (i + 14 <= last && (!narrow || k % 2 === 0)) o += `<text x="${X(i) + 3}" y="${t + ph + 13}" class="dr-ax">${dLabel(time[i])}</text>`;
      k++;
    }
    for (let i = a0 + 1; i <= last; i++) {
      const q = mode === "stab" ? hourlyCalm(p, i) * 100 : mode === "arten" ? null : hourly(mode, p, i) * 100;
      o += `<line x1="${X(i - 1).toFixed(1)}" y1="${Y(p[i - 1]).toFixed(1)}" x2="${X(i).toFixed(1)}" y2="${Y(p[i]).toFixed(1)}" ${q == null ? 'class="dr-line"' : `stroke="${rgb(q)}" stroke-width="3"`} stroke-linecap="round"${i <= i0 ? ' opacity=".4"' : ""}/>`;
    }
    if (strips) SPECIES.forEach((s, j) => {
      const y = t + ph + 20 + j * (sh + 3);
      o += `<text x="${l - 4}" y="${y + 8}" text-anchor="end" class="dr-ax" style="fill:${SPC[s]};font-weight:700">${s[0]}</text><rect x="${l}" y="${y}" width="${w - l - r}" height="${sh}" class="dr-track"/>`;
      // zusammenhängende Stunden gleicher Stärke als ein Balken (keine Streifen)
      let run = null; const flush = e => { if (run && run.a > 0) o += `<rect x="${X(run.i).toFixed(1)}" y="${y}" width="${(X(e) - X(run.i)).toFixed(1)}" height="${sh}" fill="${SPC[s]}" opacity="${run.a.toFixed(1)}"/>`; };
      for (let i = Math.max(24, a0); i <= last; i++) {
        const v = i < last ? hourly(s, p, i) * 100 : -1, a = v < GOOD ? 0 : Math.round((0.35 + 0.65 * clamp((v - GOOD) / 25)) * 10) / 10;
        if (!run || run.a !== a) { flush(i); run = { i, a }; }
      }
      flush(last);
    });
    o += `<line x1="${X(i0)}" x2="${X(i0)}" y1="${t}" y2="${t + ph}" class="dr-now"/><text x="${X(i0) + 3}" y="${t + 11}" class="dr-ax">jetzt</text>`;
    sv.setAttribute("viewBox", `0 0 ${w} ${h}`); sv.style.height = h + "px"; sv.innerHTML = o;
  }

  /* ---------- Legende und eigene Fänge ---------- */
  function legend() {
    $("drLegend").innerHTML = mode === "arten"
      ? `<div class="dr-sw">${Object.values(COMBO).map(([nm, c]) => `<span><i style="background:${c}"></i>${nm}</span>`).join("")}<span><i class="none"></i>keine klar günstig</span></div>`
      : `<div class="dr-bar"></div><div class="dr-lbl"><span>${mode === "stab" ? "wechselhaft" : "ungünstig"}</span><span>neutral</span><span>${mode === "stab" ? "ruhig" : "günstig"}</span></div>`;
  }
  function ownCatches() {
    const D = window.FBAPP && window.FBAPP.D, box = $("drOwn"); if (!box) return;
    if (!D) { box.textContent = ""; return; }
    const sps = SPECIES.includes(mode) ? [mode] : SPECIES;
    const order = ["stark fallend", "fallend", "stabil", "steigend", "stark steigend"];
    const lines = sps.map(sp => {
      const fs = D.catches.filter(c => c.result === "Gelandet" && c.species === sp && c.pressure_trend);
      if (!fs.length) return `${sp}: noch keine Fänge mit Druckdaten`;
      const g = {}; fs.forEach(c => { const k = c.pressure_trend.split(" (")[0]; g[k] = (g[k] || 0) + 1; });
      return `${sp}: ` + order.filter(k => g[k]).map(k => `${k} ${g[k]}`).join(", ");
    });
    box.innerHTML = `<b>Deine Fänge nach Drucktendenz (3 h)</b><br>${lines.map(esc).join("<br>")}`;
  }

  /* ---------- Steuerung ---------- */
  function setOn(v) {
    on = v; $("btnDruck").setAttribute("aria-pressed", v); $("druckCard").classList.toggle("hidden", !v);
    if (!map) return;
    if (v) update(false);
    else { tok++; if (overlay) { overlay.remove(); overlay = null; } if (pin) { pin.remove(); pin = null; } sel = null; renderPoint(); }
  }
  function setMode(m) {
    mode = m; document.querySelectorAll("#drMode button").forEach(b => b.setAttribute("aria-pressed", b.dataset.m === m));
    document.querySelectorAll(".dr-info details").forEach(d => { d.open = d.dataset.m === m; });
    legend(); ownCatches(); if (on && grid) draw(); else renderPoint();
  }
  function init() {
    if (!$("btnDruck")) return;
    fromStore();
    $("btnDruck").addEventListener("click", () => setOn(!on));
    document.querySelectorAll("#drDays button").forEach(b => b.addEventListener("click", () => { days = +b.dataset.d; document.querySelectorAll("#drDays button").forEach(x => x.setAttribute("aria-pressed", x === b)); if (on && grid) draw(); }));
    document.querySelectorAll("#drMode button").forEach(b => b.addEventListener("click", () => setMode(b.dataset.m)));
    $("drReload").addEventListener("click", () => update(true));
    let lastW = 0; const ro = new ResizeObserver(() => { const w = $("drPoint").clientWidth; if (w !== lastW) { lastW = w; chart(); } }); ro.observe($("drPoint"));
    setMode("stab");
  }
  // Von app.js aufgerufen, sobald die Leaflet-Karte steht
  function attach(m) {
    map = m; map.createPane("druck"); map.getPane("druck").style.zIndex = 350; map.getPane("druck").style.pointerEvents = "none";
    map.on("moveend", () => { if (!on) return; clearTimeout(timer); timer = setTimeout(() => update(false), 450); });
    map.on("click", e => {
      if (!on || !grid || (window.FBAPP && window.FBAPP.addMode)) return;
      const { lat, lng } = e.latlng, B = gBounds(grid);
      if (lat < B[0][0] || lat > B[1][0] || lng < B[0][1] || lng > B[1][1]) return;
      sel = { lat, lon: lng, name: `${fmt(lat, 2)}° N, ${fmt(lng, 2)}° O`, p: seriesAt(grid, lat, lng), time: grid.time };
      if (pin) pin.setLatLng(e.latlng); else pin = L.circleMarker(e.latlng, { radius: 7, color: "#fff", weight: 3, fillColor: "#15302c", fillOpacity: 1, interactive: false }).addTo(map);
      renderPoint(); $("drPoint").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    if (on) setOn(true);
  }
  window.FBDRUCK = { attach, refresh: ownCatches };
  init();
})();
