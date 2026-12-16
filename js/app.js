(() => {
  // Klassen (m² per inwoner) en kleuren (ColorBrewer YlOrBr, kleurenblind-veilig)
  const NUL_KLEUR = '#f7f7f2';
  const KLASSEN = [
    { min: 0, max: 0.03, kleur: '#ffffd4', label: '0 – 0,03' },
    { min: 0.03, max: 0.07, kleur: '#fed98e', label: '0,03 – 0,07' },
    { min: 0.07, max: 0.14, kleur: '#fe9929', label: '0,07 – 0,14' },
    { min: 0.14, max: 0.34, kleur: '#d95f0e', label: '0,14 – 0,34' },
    { min: 0.34, max: Infinity, kleur: '#993404', label: '≥ 0,34' },
  ];

  const nf = (v, d = 0) => v == null ? '–' : Number(v).toLocaleString('nl-NL', { minimumFractionDigits: d, maximumFractionDigits: d });

  // Legenda
  const legend = document.getElementById('legend-items');
  legend.innerHTML = `<div class="li"><span class="sw" style="background:${NUL_KLEUR}"></span>0 (geen terras)</div>` +
    KLASSEN.map(k => `<div class="li"><span class="sw" style="background:${k.kleur}"></span>${k.label}</div>`).join('');

  const fillColor = ['case',
    ['!=', ['get', 'status'], 'waarde'], '#d9d9d9',
    ['<=', ['get', 'terras_m2'], 0], NUL_KLEUR,
    ['step', ['coalesce', ['get', 'm2_per_inwoner'], 0],
      KLASSEN[0].kleur, 0.03, KLASSEN[1].kleur, 0.07, KLASSEN[2].kleur, 0.14, KLASSEN[3].kleur, 0.34, KLASSEN[4].kleur]
  ];

  const map = new maplibregl.Map({
    container: 'map',
    style: 'https://tiles.openfreemap.org/styles/positron',
    center: [4.9, 52.36], zoom: 11, maxZoom: 19,
  });
  map.addControl(new maplibregl.NavigationControl(), 'top-left');
  window.terrasKaart = map; // handig voor debuggen in de console

  // Arceerpatroon voor n.v.t.
  function hatchImage() {
    const s = 8, c = document.createElement('canvas'); c.width = c.height = s;
    const g = c.getContext('2d');
    g.fillStyle = '#eeeeee'; g.fillRect(0, 0, s, s);
    g.strokeStyle = '#aaaaaa'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, s); g.lineTo(s, 0); g.moveTo(-2, 2); g.lineTo(2, -2); g.moveTo(s - 2, s + 2); g.lineTo(s + 2, s - 2); g.stroke();
    return g.getImageData(0, 0, s, s);
  }

  let buurten = null, bbox = {};

  function featureBBox(f) {
    let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    const walk = c => typeof c[0] === 'number' ? (x0 = Math.min(x0, c[0]), y0 = Math.min(y0, c[1]), x1 = Math.max(x1, c[0]), y1 = Math.max(y1, c[1])) : c.forEach(walk);
    walk(f.geometry.coordinates);
    return [[x0, y0], [x1, y1]];
  }
  const mergeBBox = bs => bs.reduce((a, b) => [[Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])], [Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])]]);

  function popupHTML(p) {
    const waarde = p.status === 'waarde';
    return `<div class="popup"><h4>${p.buurtnaam}</h4>
      <div class="loc">${p.wijknaam ?? ''} · ${p.stadsdeelnaam ?? ''}</div>
      <table>
        <tr><td>Inwoners (1-1-2026)</td><td>${nf(p.inwoners)}</td></tr>
        <tr><td>Aantal terrassen</td><td>${nf(p.aantal_terrassen)}</td></tr>
        <tr><td>Terras</td><td>${nf(p.terras_m2)} m²</td></tr>
        <tr class="hl"><td>m² per inwoner</td><td>${waarde ? nf(p.m2_per_inwoner, 3) : 'n.v.t.'}</td></tr>
      </table>${waarde ? '' : '<div class="loc" style="margin-top:6px">Minder dan 100 inwoners</div>'}</div>`;
  }

  function updatePanel(sd, syncChart = true) {
    const fs = buurten.features.filter(f => !sd || f.properties.stadsdeelcode === sd);
    const m2 = fs.reduce((a, f) => a + (f.properties.terras_m2 || 0), 0);
    const n = fs.reduce((a, f) => a + (f.properties.aantal_terrassen || 0), 0);
    const inw = fs.reduce((a, f) => a + (f.properties.inwoners || 0), 0);
    document.getElementById('stat-m2inw').textContent = nf(inw ? m2 / inw : null, 3);
    document.getElementById('stat-m2').textContent = nf(m2);
    document.getElementById('stat-n').textContent = nf(n);
    document.getElementById('stat-inw').textContent = nf(inw);
    const naam = sd ? fs[0]?.properties.stadsdeelnaam : null;
    document.getElementById('stat-scope').textContent = sd ? `(stadsdeel ${naam})` : '(heel Amsterdam)';

    // grafiek volgt het kaartfilter
    if (syncChart) {
      huidigSd = sd;
      document.getElementById('chart-sd').value = sd;
    }
    renderChart();
  }

  // ---------- grafiek: meeste en minste terras
  let huidigSd = '', modus = 'inw';
  const klasseKleur = p => p.status !== 'waarde' ? null
    : p.terras_m2 <= 0 ? NUL_KLEUR
    : KLASSEN.find(k => p.m2_per_inwoner < k.max).kleur;

  function zoomNaar(p) {
    const b = bbox[p.buurtcode];
    map.fitBounds(b, { padding: 60, maxZoom: 16 });
    new maplibregl.Popup({ maxWidth: '280px' }).setLngLat([(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2]).setHTML(popupHTML(p)).addTo(map);
  }

  function groep(titel, lijst, waarde, fmt) {
    const max = Math.max(...lijst.map(waarde), 0) || 1;
    const div = document.createElement('div');
    div.className = 'grp';
    div.innerHTML = `<h3>${titel}</h3>`;
    lijst.forEach((f, i) => {
      const p = f.properties, v = waarde(f), kleur = klasseKleur(p);
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'bar-row';
      row.title = `${p.buurtnaam} (${p.wijknaam}, ${p.stadsdeelnaam})\n${nf(p.terras_m2)} m² terras · ${nf(p.aantal_terrassen)} terrassen · ${nf(p.inwoners)} inwoners\nm² per inwoner: ${p.status === 'waarde' ? nf(p.m2_per_inwoner, 3) : 'n.v.t.'}\nKlik om in te zoomen`;
      row.innerHTML = `<span class="bar-lbl"><span class="rk">${i + 1}.</span> ${p.buurtnaam} <small>${p.stadsdeelnaam}</small></span>
        <span class="bar-line"><span class="bar ${kleur ? '' : 'hatch'}" style="width:max(3px, calc((100% - 70px) * ${v / max}));${kleur ? `background:${kleur}` : ''}"></span><span class="bar-val">${fmt(v)}</span></span>`;
      row.onclick = () => zoomNaar(p);
      div.appendChild(row);
    });
    return div;
  }

  function renderChart() {
    const sdNaam = huidigSd ? buurten.features.find(f => f.properties.stadsdeelcode === huidigSd)?.properties.stadsdeelnaam : null;
    document.getElementById('chart-title').textContent = 'Meeste en minste terras – ' + (sdNaam ? 'Stadsdeel ' + sdNaam : 'Heel Amsterdam');
    const fs = buurten.features.filter(f => (!huidigSd || f.properties.stadsdeelcode === huidigSd) && f.properties.aantal_terrassen > 0);
    const el = document.getElementById('chart'), note = document.getElementById('chart-note');
    el.innerHTML = '';
    let lijst, waarde, fmt, eenheid;
    if (modus === 'inw') {
      lijst = fs.filter(f => f.properties.status === 'waarde');
      waarde = f => f.properties.m2_per_inwoner; fmt = v => nf(v, v < 0.1 ? 3 : 2); eenheid = 'm² per inwoner';
    } else {
      lijst = fs; waarde = f => f.properties.terras_m2; fmt = v => nf(v) + ' m²'; eenheid = 'm² terras';
    }
    lijst = [...lijst].sort((a, b) => waarde(b) - waarde(a));
    const n = Math.min(10, Math.floor(lijst.length / 2));
    el.appendChild(groep(`Meeste terras <small>(${eenheid})</small>`, lijst.slice(0, n), waarde, fmt));
    el.appendChild(groep(`Minste terras <small>(${eenheid})</small>`, lijst.slice(-n).reverse(), waarde, fmt));
    const scope = huidigSd ? 'in dit stadsdeel' : 'in Amsterdam';
    const nul = buurten.features.filter(f => (!huidigSd || f.properties.stadsdeelcode === huidigSd) && f.properties.aantal_terrassen === 0 && f.properties.status === 'waarde').length;
    note.innerHTML = `Alleen buurten met minstens één terras${modus === 'inw' ? ' en 100 of meer inwoners' : ''} ${scope}. ` +
      `${nf(nul)} buurten met inwoners hebben geen terras. Elke groep heeft een eigen schaal; de kleur is de klasse op de kaart` +
      `${modus === 'tot' ? ' (gearceerd = n.v.t., minder dan 100 inwoners)' : ''}. Klik op een balk om in te zoomen.`;
  }

  document.querySelectorAll('.seg button').forEach(b => b.addEventListener('click', () => {
    modus = b.dataset.mode;
    document.querySelectorAll('.seg button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    renderChart();
  }));

  // Data los van de kaart laden: zijpaneel en grafiek verschijnen ook als de achtergrondkaart traag is.
  let kaartKlaar = false;
  let terrassen = null;
  const actief = new Set();          // aangevinkte vergunningtypes
  let alleenBier = true;             // alleen terrassen waar alcohol geschonken mag worden
  let alleenPubliek = true;          // alleen publiek toegankelijke terrassen (geen clubkantines e.d.)

  // Losse terrassen aan/uit. De listener staat buiten map.on('load'), zodat een klik
  // vóór het laden van de kaart niet verloren gaat; bij het laden wordt de stand overgenomen.
  const terrasZichtbaar = () => document.getElementById('toggle-terras').checked ? 'visible' : 'none';
  document.getElementById('toggle-terras').addEventListener('change', e => {
    if (!kaartKlaar) return;
    ['terrassen-fill', 'terrassen-line'].forEach(l => map.setLayoutProperty(l, 'visibility', terrasZichtbaar()));
    if (e.target.checked && map.getZoom() < 15) map.easeTo({ zoom: 15 });
  });
  const dataKlaar = Promise.all([
    fetch('data/processed/buurten_terras_wgs84.geojson?v=8').then(r => r.json()),
    fetch('data/processed/terrassen_wgs84.geojson?v=8').then(r => r.json()),
  ]).then(([b, t]) => {
    buurten = b; terrassen = t;
    buurten.features.forEach((f, i) => { f.id = i; bbox[f.properties.buurtcode] = featureBBox(f); });
    initTypes();
    initBier();
    herbereken();
    initPanel();
  });

  // ---------- filter op type vergunning: per buurt opnieuw berekenen
  const typeVan = p => p.categorie || 'Onbekend';

  function herbereken() {
    const agg = {};
    terrassen.features.forEach(f => {
      const p = f.properties;
      if (!p.buurtcode || !actief.has(typeVan(p)) || (alleenBier && !p.biertje) || (alleenPubliek && !p.publiek)) return;
      const a = agg[p.buurtcode] || (agg[p.buurtcode] = [0, 0]);
      a[0] += p.area_m2; a[1] += 1;
    });
    buurten.features.forEach(f => {
      const p = f.properties, [m2, n] = agg[p.buurtcode] || [0, 0];
      p.terras_m2 = Math.round(m2 * 10) / 10;
      p.aantal_terrassen = n;
      p.m2_per_inwoner = p.status === 'waarde' ? p.terras_m2 / p.inwoners : null;
      p.m2_per_1000_inwoners = p.m2_per_inwoner == null ? null : Math.round(p.m2_per_inwoner * 10000) / 10;
    });
    const alle = document.querySelectorAll('#type-list input').length;
    document.getElementById('type-count').textContent = actief.size === alle ? `(alle ${alle})` : `(${actief.size} van ${alle})`;
    if (kaartKlaar) {
      map.getSource('buurten').setData(buurten);
      const tf = ['all', ['in', ['get', 'categorie'], ['literal', [...actief]]]]
        .concat(alleenBier ? [['==', ['get', 'biertje'], true]] : [])
        .concat(alleenPubliek ? [['==', ['get', 'publiek'], true]] : []);
      map.setFilter('terrassen-fill', tf);
      map.setFilter('terrassen-line', tf);
    }
    updatePanel(document.getElementById('stadsdeel').value, false);
  }

  function initBier() {
    const cb = document.getElementById('toggle-bier');
    const zet = () => {
      alleenBier = cb.checked;
      document.getElementById('titel').textContent = alleenBier ? 'Biertjesterras per inwoner' : 'Terras per inwoner';
      document.getElementById('subtitel').textContent = alleenBier
        ? 'm² terras waar je een biertje kunt drinken, per inwoner, per buurt in Amsterdam'
        : 'm² vergund terras per inwoner, per buurt in Amsterdam (alle terrassen)';
      document.title = (alleenBier ? 'Biertjesterras' : 'Terras') + ' per inwoner – Amsterdam';
    };
    cb.addEventListener('change', () => { zet(); herbereken(); });
    zet();
    const pb = document.getElementById('toggle-publiek');
    alleenPubliek = pb.checked;
    pb.addEventListener('change', () => { alleenPubliek = pb.checked; herbereken(); });
  }

  function initTypes() {
    const stats = {};
    terrassen.features.forEach(f => {
      const t = typeVan(f.properties), s = stats[t] || (stats[t] = { n: 0, m2: 0 });
      s.n += 1; s.m2 += f.properties.area_m2;
    });
    const list = document.getElementById('type-list');
    Object.entries(stats).sort((a, b) => b[1].m2 - a[1].m2).forEach(([t, s]) => {
      actief.add(t);
      const lab = document.createElement('label');
      lab.className = 'check type-item';
      lab.innerHTML = `<input type="checkbox" checked> <span>${t}</span> <small>${nf(s.n)} · ${nf(s.m2)} m²</small>`;
      lab.querySelector('input').addEventListener('change', e => { e.target.checked ? actief.add(t) : actief.delete(t); herbereken(); });
      list.appendChild(lab);
    });
    const zetAlles = aan => {
      list.querySelectorAll('input').forEach(i => { i.checked = aan; });
      Object.keys(stats).forEach(t => aan ? actief.add(t) : actief.delete(t));
      herbereken();
    };
    document.getElementById('type-all').onclick = () => zetAlles(true);
    document.getElementById('type-none').onclick = () => zetAlles(false);
    document.getElementById('type-count').textContent = `(alle ${Object.keys(stats).length})`;
  }

  function initPanel() {
    const sel = document.getElementById('stadsdeel');
    const sds = [...new Map(buurten.features.map(f => [f.properties.stadsdeelcode, f.properties.stadsdeelnaam])).entries()]
      .filter(([c]) => c).sort((a, b) => a[1].localeCompare(b[1], 'nl'));
    sds.forEach(([c, n]) => sel.add(new Option(n, c)));
    sel.addEventListener('change', () => {
      const sd = sel.value;
      if (kaartKlaar) {
        const f = sd ? ['==', ['get', 'stadsdeelcode'], sd] : null;
        map.setFilter('buurten-fill', f);
        map.setFilter('buurten-line', f);
        map.setFilter('buurten-nvt', f ? ['all', ['!=', ['get', 'status'], 'waarde'], f] : ['!=', ['get', 'status'], 'waarde']);
      }
      const bs = buurten.features.filter(x => !sd || x.properties.stadsdeelcode === sd).map(x => bbox[x.properties.buurtcode]);
      map.fitBounds(mergeBBox(bs), { padding: 40 });
      updatePanel(sd);
    });
    // eigen keuzelijst van de grafiek (standaard Zuid)
    const csel = document.getElementById('chart-sd');
    sds.forEach(([c, n]) => csel.add(new Option(n, c)));
    csel.addEventListener('change', () => { huidigSd = csel.value; renderChart(); });
    updatePanel('');
    huidigSd = 'K'; csel.value = 'K'; renderChart();
    map.fitBounds(mergeBBox(Object.values(bbox)), { padding: 20, duration: 0 });
  }

  map.on('load', async () => {
    map.addImage('hatch', hatchImage());
    await dataKlaar;

    const firstSymbol = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
    map.addSource('buurten', { type: 'geojson', data: buurten });
    map.addLayer({ id: 'buurten-fill', type: 'fill', source: 'buurten',
      paint: { 'fill-color': fillColor, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0.8, 15.5, 0.35] } }, firstSymbol);
    map.addLayer({ id: 'buurten-nvt', type: 'fill', source: 'buurten', filter: ['!=', ['get', 'status'], 'waarde'],
      paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.8 } }, firstSymbol);
    map.addLayer({ id: 'buurten-line', type: 'line', source: 'buurten',
      paint: { 'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#222', '#ffffff'],
        'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 2.2, 0.6] } }, firstSymbol);

    map.addSource('terrassen', { type: 'geojson', data: terrassen });
    map.addLayer({ id: 'terrassen-fill', type: 'fill', source: 'terrassen', minzoom: 15,
      layout: { visibility: terrasZichtbaar() }, paint: { 'fill-color': '#2c7fb8', 'fill-opacity': 0.7 } });
    map.addLayer({ id: 'terrassen-line', type: 'line', source: 'terrassen', minzoom: 15,
      layout: { visibility: terrasZichtbaar() }, paint: { 'line-color': '#08306b', 'line-width': 0.8 } });

    // Hover + popup
    let hoverId = null;
    const hoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: '280px' });
    map.on('mousemove', 'buurten-fill', e => {
      const f = e.features[0];
      if (hoverId !== null) map.setFeatureState({ source: 'buurten', id: hoverId }, { hover: false });
      hoverId = f.id; map.setFeatureState({ source: 'buurten', id: hoverId }, { hover: true });
      map.getCanvas().style.cursor = 'pointer';
      hoverPopup.setLngLat(e.lngLat).setHTML(popupHTML(f.properties)).addTo(map);
    });
    map.on('mouseleave', 'buurten-fill', () => {
      if (hoverId !== null) map.setFeatureState({ source: 'buurten', id: hoverId }, { hover: false });
      hoverId = null; map.getCanvas().style.cursor = ''; hoverPopup.remove();
    });
    map.on('click', e => {
      const t = map.getLayoutProperty('terrassen-fill', 'visibility') === 'visible'
        ? map.queryRenderedFeatures(e.point, { layers: ['terrassen-fill'] }) : [];
      if (t.length) {
        const p = t[0].properties;
        hoverPopup.remove();
        new maplibregl.Popup({ maxWidth: '280px' }).setLngLat(e.lngLat).setHTML(
          `<div class="popup"><h4>${p.naam}</h4><div class="loc">${p.adres}</div><table>
           <tr><td>Categorie</td><td>${p.categorie ?? '–'}${p.specificatie && p.specificatie !== p.categorie ? ' / ' + p.specificatie : ''}</td></tr>
           <tr><td>Biertje</td><td>${p.biertje ? 'ja' : 'nee (alcoholvrij)'}</td></tr>
           <tr><td>Publiek</td><td>${p.publiek ? 'ja' : 'nee (club/vereniging)'}</td></tr>
           <tr class="hl"><td>Terras</td><td>${nf(p.area_m2, 1)} m²</td></tr>
           <tr><td>Buurt</td><td>${p.buurtnaam ?? '–'}</td></tr>
           <tr><td>Vergunning tot</td><td>${p.einddatum ?? '–'}</td></tr></table></div>`).addTo(map);
        return;
      }
      const b = map.queryRenderedFeatures(e.point, { layers: ['buurten-fill'] });
      if (b.length) { hoverPopup.remove(); new maplibregl.Popup({ maxWidth: '280px' }).setLngLat(e.lngLat).setHTML(popupHTML(b[0].properties)).addTo(map); }
    });

    // Terrassen aan/uit

    kaartKlaar = true;
    herbereken();
    const sd = document.getElementById('stadsdeel').value;
    if (sd) document.getElementById('stadsdeel').dispatchEvent(new Event('change'));
  });
})();
