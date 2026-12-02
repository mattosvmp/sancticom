// Guia "Tá se sentindo perdido?".
// O guia é só consulta: mostra a história de Nasdara um fato por vez, com
// o mapa aproximando o lugar de cada fato (dados de GET api/lore.json).
// Nada vai para o texto do jogador.
"use strict";

const $ = (s) => document.querySelector(s);

// Pasta do guia: a mesma pasta deste app.js (import.meta.url é o endereço
// do próprio arquivo). Os dados e imagens são achados a partir dela, então
// o guia funciona em qualquer pasta do site, sem configurar nada.
const BASE = new URL(".", import.meta.url);
const asset = (path) => new URL(path, BASE).href; // "img/x.jpg" → endereço completo
const lost = $("#hg-lost"), slot = $("#hg-balloonSlot"), lore = $("#hg-lore");
const map = $("#hg-map"); // a "janela" do mapa (o Leaflet desenha dentro de #leaflet)

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M12 3v2"/><path d="M8 7h8l-1 2H9z"/><rect x="8" y="9" width="8" height="10" rx="2"/><path d="M12 12v4M9 21h6"/></svg>';

// Escapa texto antes de pôr em innerHTML, para que nada do JSON vire HTML.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---- Estado -------------------------------------------------------------------
let events = [];      // fatos, em ordem
const ZOOM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';

// Foto com o botão "Ampliar" no canto. Usada no balão do mapa e nos fatos.
const photoHTML = (p, cls) => `
  <div class="hg-photo">
    <img class="${cls}" src="${esc(asset(p.photo))}" alt="Foto de ${esc(p.name)}" loading="lazy" width="1376" height="768">
    <button class="hg-photo__zoom" type="button" aria-label="Ampliar foto de ${esc(p.name)}" title="Ampliar">${ZOOM_ICON}</button>
  </div>`;

let places = {};      // id do lugar → { name, x, y, photo }
let current = 0;      // índice do fato na tela
let regionAreas = {}; // id → ponto clicável do mapa da região
let regionData = null; // dados do mapa da região (do lore.json)
let regionMap = null;  // o mapa interativo da região (criado na 1ª vez que abre)
let leaflet = null;   // o mapa interativo (objeto do Leaflet)
let pinLayer = null;  // marcadores do fato atual
let S = 0;            // lado da imagem do mapa, em "unidades" do Leaflet
let maxNative = 0;    // zoom em que o mapa está na resolução original
let hasView = false;  // o Leaflet só anima depois de ter uma posição inicial

// ---- Carregar -------------------------------------------------------------------
async function loadLore() {
  const res = await fetch(asset("api/lore.json"));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  events = data.events;
  places = Object.fromEntries(data.places.map((p) => [p.id, p]));

  $("#hg-leaflet").setAttribute("aria-label", data.map.alt);
  setupMap(data.map);

  // Mapa da região (Takistan e vizinhos), se existir no lore.json.
  if (data.region) {
    const r = data.region;
    regionData = r;
    regionAreas = Object.fromEntries((r.areas || []).map((a) => [a.id, a]));
    $("#hg-regionLeaflet").setAttribute("aria-label", r.alt);
    $("#hg-regionCredit").textContent = r.credit;
    if (r.creditUrl) $("#hg-regionCredit").href = r.creditUrl;
    $("#hg-regionToggle").hidden = false;
  }

  // Faixa de anos: o rótulo curto é o primeiro ano do "when"
  // ("1998–1999" → "1998"; "desde 2005" → "2005"; "hoje" fica "hoje").
  $("#hg-years").innerHTML = events.map((e, i) => {
    const short = (e.when.match(/\d{4}/) || [e.when])[0];
    return `<button type="button" data-step="${i}" title="${esc(e.title)}">
      <span class="hg-years__dot" aria-hidden="true"></span>${esc(short)}</button>`;
  }).join("");

  if (data.source) {
    const label = data.source.replace(/^https?:\/\//, "");
    $("#hg-loreSource").innerHTML =
      `Fonte: <a href="${esc(data.source)}" target="_blank" rel="noopener">${esc(label)}</a>`;
  }
}

// ---- Mostrar um fato --------------------------------------------------------------
function go(i) {
  current = Math.max(0, Math.min(events.length - 1, i));
  const e = events[current];
  const ids = e.places || [];
  leaflet?.closePopup(); // balão aberto de outro lugar: fecha antes de mudar o fato

  document.querySelectorAll("#hg-years button").forEach((b, j) => {
    if (j === current) b.setAttribute("aria-current", "step");
    else b.removeAttribute("aria-current");
  });

  const photos = ids.map((id) => places[id]).filter((p) => p.photo);
  // Fato com lugar no mapa: o cartão desce para a base do mapa, deixando
  // o centro livre para o foco. Sem lugar: fica no canto direito.
  $("#hg-mapCard").classList.toggle("hg-is-bottom", ids.length > 0);
  $("#hg-fact").innerHTML = `
    <p class="hg-fact__when">${esc(e.when)}</p>
    <h6 class="hg-fact__title">${esc(e.title)}</h6>
    <p class="hg-fact__text">${esc(e.fact)}</p>`;
  $("#hg-factPhotos").hidden = !photos.length;
  $("#hg-factPhotos").innerHTML = photos.map((p) => `
    <figure data-place="${esc(p.id)}">
      ${photoHTML(p, "")}
      <figcaption>${esc(p.name)}</figcaption>
    </figure>`).join("");

  $("#hg-count").textContent = `${current + 1} de ${events.length}`;
  $("#hg-prev").disabled = current === 0;
  $("#hg-next").disabled = current === events.length - 1;

  showRegion(false); // trocar de fato sempre volta para o mapa de Nasdara
  showPins(ids);
  frame(ids);
}

// ---- Mapa interativo (Leaflet) ---------------------------------------------------
// O mapa é cortado em tiles (pedaços de 256 px em vários níveis de zoom,
// gerados por cmd/tiles). O Leaflet baixa só os que aparecem na tela.
//
// Com CRS.Simple, o Leaflet usa coordenadas "planas". No zoom z, cada
// unidade vale 2^z pixels. Escolhemos o tamanho do mapa em unidades (S)
// para que, no zoom nativo máximo, o mapa tenha o tamanho original:
//   S × 2^maxNativeZoom = size   →   5120 px / 2^5 = 160 unidades.
// Atenção: no Leaflet a ordem é [y, x] (latitude, longitude). Usamos y
// negativo para baixo, assim a linha de tiles 0 é a de cima do mapa.
function setupMap(m) {
  S = m.size / 2 ** m.maxNativeZoom;
  const bounds = L.latLngBounds([-S, 0], [0, S]);
  leaflet = newMap("hg-leaflet", bounds);
  L.tileLayer(asset(m.tiles), {
    bounds,
    noWrap: true,                     // o mapa não se repete para os lados
    minNativeZoom: 0,
    maxNativeZoom: m.maxNativeZoom,   // além disso, amplia os tiles do último nível
    keepBuffer: 4,                    // guarda tiles ao redor: arrastar fica mais liso
  }).addTo(leaflet);
  maxNative = m.maxNativeZoom;

  // Todos os lugares do lore.json viram pontinhos clicáveis (ver placeDot).
  const dots = L.layerGroup().addTo(leaflet);
  // Fechar o balão volta ao enquadramento do fato atual.
  const reset = () => frame(events[current].places || []);
  Object.values(places).forEach((p) => placeDot(leaflet, toLatLng(p.x, p.y), p, reset).addTo(dots));

  // Os marcadores grandes do fato atual ficam numa camada por cima.
  pinLayer = L.layerGroup().addTo(leaflet);
}

// Cria um mapa do Leaflet com as opções que os dois mapas (Nasdara e
// região) usam: coordenadas planas, zoom contínuo, scroll ajustado e
// botões + e − no canto inferior direito.
function newMap(id, bounds) {
  const m = L.map(id, {
    crs: L.CRS.Simple,
    zoomSnap: 0,              // zoom contínuo: sem "degraus"
    zoomDelta: 1,             // cada clique no +/− (e duplo clique) dobra o tamanho
    // Roda do mouse e trackpad: o zoom do Leaflet anda aos saltos (junta
    // os eventos e pula de uma vez). Desligamos e usamos o nosso, suave
    // (ver wheelZoom abaixo).
    scrollWheelZoom: false,
    maxBounds: bounds,        // não deixa arrastar para fora do mapa
    maxBoundsViscosity: 1,    // ...nem um pouquinho
    attributionControl: false,
    zoomControl: false,
  });
  new SmoothZoom({ position: "bottomright", zoomInTitle: "Aproximar", zoomOutTitle: "Afastar" }).addTo(m);
  wheelZoom(m);
  return m;
}

// Zoom suave pela roda do mouse, pelo trackpad (rolar com dois dedos) e
// pela pinça. Cada evento da roda só move o ALVO do zoom; um laço de
// animação (requestAnimationFrame, ~60 vezes por segundo) aproxima o zoom
// atual do alvo um pouco por quadro. O ponto sob o cursor fica parado,
// como no Google Maps.
//
// Usamos _moveStart/_move/_moveEnd, as mesmas funções internas que o
// flyTo do Leaflet usa a cada quadro: elas movem o mapa sem apagar os
// tiles (setView apagaria e os tiles piscariam).
function wheelZoom(m) {
  let goal = null;    // zoom alvo (null = parado)
  let anchor = null;  // ponto do mapa sob o cursor (coordenada)
  let point = null;   // onde o cursor está na tela (pixels)
  let frame = 0;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  m.getContainer().addEventListener("wheel", (e) => {
    e.preventDefault(); // não rola a página junto
    // deltaMode: 0 = pixels, 1 = linhas, 2 = páginas. Normaliza para px.
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1);
    // Pinça no trackpad chega como roda com ctrlKey e números pequenos:
    // pesa mais. Roda/rolagem: ~100 px (um "clique" da roda) = 1 nível.
    const levels = -px / (e.ctrlKey ? 40 : 100);
    const base = goal ?? m.getZoom();
    goal = Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), base + levels));
    point = m.mouseEventToContainerPoint(e);
    anchor = m.containerPointToLatLng(point);
    if (!frame) {
      m._stop();              // cancela um voo em andamento (troca de fato)
      m._moveStart(true, false);
      frame = requestAnimationFrame(step);
    }
  }, { passive: false }); // passive: false permite o preventDefault

  // Se o mapa começar a ser arrastado, ou um voo (troca de fato, botões)
  // começar, a animação da roda para e deixa o outro movimento agir.
  const cancel = () => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    goal = null;
    m._moveEnd(true);
  };
  m.on("dragstart", cancel);

  function step() {
    if (m._flyToFrame) { frame = 0; goal = null; return; } // um voo assumiu
    const z0 = m.getZoom();
    // Anda 25% do que falta a cada quadro: rápido no começo, macio no fim.
    const done = reduced || Math.abs(goal - z0) < 0.002;
    const z = done ? goal : z0 + (goal - z0) * 0.25;
    // Centro que deixa "anchor" embaixo de "point" no zoom z.
    const offset = point.subtract(m.getSize().divideBy(2));
    let center = m.unproject(m.project(anchor, z).subtract(offset), z);
    center = m._limitCenter(center, z, m.options.maxBounds); // sem borda vazia
    m._move(center, z);
    if (done) {
      m._moveEnd(true);
      goal = null;
      frame = 0;
    } else {
      frame = requestAnimationFrame(step);
    }
  }
}

// Botões + e − com zoom suave. O botão padrão do Leaflet troca o zoom num
// "salto" de 0,25 s: a imagem estica e depois os tiles novos aparecem de
// uma vez. Aqui cada clique vira um voo curto (flyTo), o mesmo movimento
// das trocas de fato: o zoom anda aos poucos e os tiles vão chegando.
//
// L.Control.Zoom.extend cria uma "subclasse": tudo igual ao controle
// original, menos os dois métodos que reescrevemos.
const SmoothZoom = L.Control.Zoom.extend({
  _zoomIn(e) { smoothZoom(this._map, e.shiftKey ? 3 : 1); },
  _zoomOut(e) { smoothZoom(this._map, e.shiftKey ? -3 : -1); },
});

function smoothZoom(m, delta) {
  // Cliques seguidos somam: o alvo parte do alvo anterior (guardado em
  // m._zoomGoal), não do zoom do meio do voo.
  const from = m._zoomGoal ?? m.getZoom();
  const goal = Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), from + delta));
  if (goal === from) return;
  m._zoomGoal = goal;
  m.once("moveend", () => { if (m._zoomGoal === goal) m._zoomGoal = null; });
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // flyTo também segura o centro dentro do mapa (maxBounds): ao afastar
  // perto da borda, ele desliza junto, sem tranco no final.
  m.flyTo(m.getCenter(), goal, { animate: !reduced, duration: 0.45, easeLinearity: 0.5 });
}

// Pontinho clicável de um lugar, usado nos dois mapas. O nome já está
// escrito no mapa ao lado; o clique aproxima o mapa do lugar e abre um
// balão (popup) com o nome, o tipo e, se houver, foto e nota da lore.
// O X do balão (ou um clique fora) fecha e chama reset(), que volta ao
// enquadramento anterior.
function placeDot(m, latLng, p, reset) {
  const marker = L.marker(latLng, {
    icon: L.divIcon({ className: "", iconSize: [0, 0], html: '<span class="hg-place-dot"></span>' }),
    title: p.name,      // dica ao passar o mouse
    keyboard: true,     // focável com Tab, abre com Enter
    riseOnHover: true,  // o ponto sob o mouse fica por cima dos outros
  }).bindPopup(`
    ${p.photo ? photoHTML(p, "hg-place-pop__photo") : ""}
    <b class="hg-place-pop__name">${esc(p.name)}</b>
    <span class="hg-place-pop__kind">${esc(p.kind)}</span>
    ${p.note ? `<p class="hg-place-pop__note">${esc(p.note)}</p>` : ""}
    ${p.photoCredit ? `<small class="hg-place-pop__credit">${esc(p.photoCredit)}</small>` : ""}`,
    // Com foto, o balão fica mais largo. A foto tem altura reservada no
    // CSS (aspect-ratio), então o balão não "pula" quando ela carrega.
    {
      className: "hg-place-pop",
      closeButton: true,
      autoPan: false, // quem posiciona o mapa é zoomToPlace, não o Leaflet
      offset: [0, -2],
      maxWidth: p.photo ? 280 : 240,
      minWidth: p.photo ? 280 : 0,
    });
  marker.on("popupopen", (e) => {
    const x = e.popup.getElement().querySelector(".leaflet-popup-close-button");
    x.setAttribute("aria-label", "Fechar e voltar ao mapa");
    x.title = "Fechar e voltar ao mapa";
    // O Leaflet não deixa cliques de dentro do balão "subirem" para a
    // página, então o botão de ampliar é ligado aqui, a cada abertura.
    e.popup.getElement().querySelector(".hg-photo")?.addEventListener("click", () => openPhoto(p));
    zoomToPlace(m, latLng, e.popup);
  });
  marker.on("popupclose", reset);
  return marker;
}

// Aproxima o mapa de um lugar com o balão aberto. O centro sobe metade da
// altura do balão: assim o ponto fica abaixo do meio e o balão (que abre
// para cima) cabe inteiro na janela.
//   project   = coordenada do mapa → pixel, no zoom z
//   unproject = o caminho de volta
function zoomToPlace(m, latLng, popup) {
  const z = Math.min(m.getMaxZoom(), Math.max(m.getZoom(), m.getMinZoom() + 2));
  const h = popup.getElement().offsetHeight;
  // Também desconta o espaço do cartão do fato (à direita ou embaixo),
  // para o balão não ficar escondido atrás dele.
  const pad = cardSpace(m);
  const center = clampCenter(m, m.project(latLng, z).add([pad.right / 2, pad.bottom / 2 - h / 2]), z);
  m.flyTo(center, z, { animate: !matchMedia("(prefers-reduced-motion: reduce)").matches, duration: 0.6 });
}

// Largura, em pixels, que a maior etiqueta de lugar ocupa à direita do
// ponto (20px de recuo no CSS + a própria etiqueta).
function labelSpace() {
  let w = 0;
  pinLayer.eachLayer((mk) => {
    const label = mk.getElement()?.querySelector(".hg-map-pin__label");
    if (label) w = Math.max(w, 20 + label.offsetWidth);
  });
  return w;
}

// Recebe um centro em pixels (no zoom z) e devolve o centro mais próximo
// em que a janela fica toda dentro do mapa, já como coordenada do mapa.
//   lo/hi = cantos do mapa (maxBounds) em pixels, no zoom z
//   half  = metade do tamanho da janela
// O centro precisa ficar entre lo + half e hi − half. Se o mapa for menor
// que a janela nesse eixo, fica no meio.
function clampCenter(m, c, z) {
  const b = m.options.maxBounds;
  const lo = m.project(b.getNorthWest(), z), hi = m.project(b.getSouthEast(), z);
  const half = m.getSize().divideBy(2);
  const fit = (v, a, b) => (a > b ? (a + b) / 2 : Math.min(Math.max(v, a), b));
  return m.unproject(L.point(
    fit(c.x, lo.x + half.x, hi.x - half.x),
    fit(c.y, lo.y + half.y, hi.y - half.y)), z);
}

// Quantos pixels do mapa m o cartão do fato cobre: pela direita (cartão
// no canto) ou por baixo (cartão na base, ou tela estreita).
function cardSpace(m) {
  const card = $("#hg-mapCard");
  // Recolhido (só o botão "i") ou outro mapa: não cobre nada.
  if (m !== leaflet || card.classList.contains("hg-is-min")) return { right: 0, bottom: 0 };
  const space = 12; // margem do cartão até a borda do mapa
  // Cartão mais largo que meio mapa = está deitado na base. (Antes isto
  // lia o "top" do CSS, mas o navegador devolve a posição em px, nunca
  // "auto": o cartão da base era tratado como se estivesse à direita.)
  const atBottom = card.offsetWidth > map.clientWidth / 2;
  return atBottom
    ? { right: 0, bottom: card.offsetHeight + space }
    : { right: card.offsetWidth + space, bottom: 0 };
}

// Converte x, y em % (como no lore.json) para a coordenada do Leaflet.
const toLatLng = (x, y) => L.latLng(-S * y / 100, S * x / 100);

// Zoom em que o mapa COBRE a janela inteira (sem faixas vazias).
// No zoom z o mapa mede S × 2^z pixels; queremos isso = maior lado da janela.
function coverZoom() {
  const { x: W, y: H } = leaflet.getSize();
  return Math.log2(Math.max(W, H) / S);
}

// Ajusta os limites de zoom ao tamanho atual da janela.
function updateZoomLimits() {
  leaflet.invalidateSize(); // o Leaflet mede de novo o tamanho do #leaflet
  const min = coverZoom();
  leaflet.setMinZoom(min);   // não dá para afastar a ponto de sobrar borda
  leaflet.setMaxZoom(maxNative + 1); // até 2× além da resolução original (mais que isso só borra)
}

// Marcadores do fato atual. divIcon = marcador feito de HTML, estilizado
// pelo nosso CSS (.map-pin), em vez da "gota azul" padrão do Leaflet.
function showPins(ids) {
  pinLayer.clearLayers();
  ids.forEach((id) => {
    const p = places[id];
    L.marker(toLatLng(p.x, p.y), {
      icon: L.divIcon({
        className: "",
        iconSize: [0, 0],
        html: `<span class="hg-map-pin"><span class="hg-map-pin__label">${esc(p.name)}</span></span>`,
      }),
      keyboard: false,
      interactive: false, // cliques passam para o ponto embaixo (que abre o popup)
    }).addTo(pinLayer);
  });
}

// Enquadra o mapa para o fato:
//   - sem lugar: o mapa inteiro, cobrindo a janela;
//   - com lugares: aproxima até todos caberem, com folga.
function frame(ids) {
  if (!leaflet || !map.clientWidth) return; // seção escondida: nada para medir
  updateZoomLimits();
  if (!hasView) { // primeira vez: posiciona sem animação
    leaflet.setView([-S / 2, S / 2], coverZoom(), { animate: false });
    hasView = true;
  }
  const opts = { animate: !matchMedia("(prefers-reduced-motion: reduce)").matches };
  if (!ids.length) {
    leaflet.setView([-S / 2, S / 2], coverZoom(), opts);
  } else {
    const pts = L.latLngBounds(ids.map((id) => toLatLng(places[id].x, places[id].y)));
    // O cartão do fato cobre a direita do mapa: a folga da direita
    // ganha a largura dele, para os lugares não ficarem escondidos.
    const pad = cardSpace(leaflet);
    // O nome de cada lugar (etiqueta) fica à DIREITA do ponto. Por isso a
    // folga da direita é a etiqueta mais larga, e a da esquerda é pequena:
    // assim o nome de Dashtabad não fica cortado na borda.
    const tl = L.point(32, 48), br = L.point(16 + labelSpace() + pad.right, 32 + pad.bottom);
    // Zoom em que os lugares cabem no espaço livre (janela − folgas).
    // Fazemos a conta à mão: o getBoundsZoom do Leaflet devolve "infinito"
    // quando as folgas passam do tamanho da janela, e o mapa ia para o
    // zoom máximo, longe dos lugares.
    //   no zoom 0, a distância entre os lugares mede d pixels;
    //   no zoom z, mede d × 2^z  →  z = log2(espaço livre / d)
    const free = leaflet.getSize().subtract(tl).subtract(br);
    const d = leaflet.project(pts.getSouthEast(), 0).subtract(leaflet.project(pts.getNorthWest(), 0));
    // Sem distância (um lugar só): esse eixo não limita. Sem espaço livre:
    // o menor zoom possível (o Math.max abaixo segura no mínimo).
    const fitAxis = (room, dist) => (dist <= 0 ? Infinity : room <= 0 ? -Infinity : Math.log2(room / dist));
    const zFit = Math.min(fitAxis(free.x, d.x), fitAxis(free.y, d.y));
    const z = Math.max(leaflet.getMinZoom(), Math.min(coverZoom() + 1.5, zFit));
    // Centro dos lugares, deslocado pela diferença entre as folgas.
    const c = leaflet.project(pts.getCenter(), z).add(br.subtract(tl).divideBy(2));
    // Calculamos o destino nós mesmos (em vez de flyToBounds) para poder
    // "prender" o centro dentro do mapa ANTES de voar. Se o destino
    // deixasse borda vazia, o Leaflet só corrigiria no fim, com um
    // pulo para o lado — era o tranco ao ir para 2003 e 2009.
    leaflet.flyTo(clampCenter(leaflet, c, z), z, { ...opts, duration: 0.8 });
  }
}

// ---- Mapa da região --------------------------------------------------------------
// É uma imagem só (sem tiles), então usamos imageOverlay. As coordenadas
// são os próprios pixels da imagem: x de 0 a width, y de 0 a -height.
function setupRegionMap() {
  const r = regionData;
  const bounds = L.latLngBounds([-r.height, 0], [0, r.width]);
  regionMap = newMap("hg-regionLeaflet", bounds);
  L.imageOverlay(asset(r.image), bounds, { alt: r.alt }).addTo(regionMap);

  // Cidades: pontinhos sobre os pontos pretos do próprio mapa.
  (r.places || []).forEach((p) =>
    placeDot(regionMap, [-r.height * p.y / 100, r.width * p.x / 100], p, () => frameRegion(true)).addTo(regionMap));

  // Cada ponto é um marcador com HTML próprio (divIcon):
  //   dot   → só o ponto (o nome já está escrito no mapa ao lado)
  //   info  → um "i" ao lado do nome que já está no mapa
  //   label → o nome (para o que o mapa não escreve, ex.: Takistan)
  // keyboard: true deixa o marcador focável com Tab e "clicável" com Enter.
  (r.areas || []).forEach((a) => {
    const text = a.style === "label" ? esc(a.name) : a.style === "info" ? "i" : "";
    const marker = L.marker([-r.height * a.y / 100, r.width * a.x / 100], {
      icon: L.divIcon({
        className: "",
        iconSize: [0, 0],
        html: `<span class="hg-area hg-area--${esc(a.style)}" data-area="${esc(a.id)}">${text}</span>`,
      }),
      keyboard: true,
    }).addTo(regionMap);
    const el = marker.getElement();
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", `${a.name}: o que é?`);
    marker.on("click", () => showArea(a.id));
  });
}

// Enquadra o mapa da região cobrindo a janela inteira.
// animate: true ao voltar de um lugar (fechar o balão).
function frameRegion(animate = false) {
  if (!regionMap || $("#hg-region").hidden) return;
  regionMap.invalidateSize();
  const { x: W, y: H } = regionMap.getSize();
  const cover = Math.log2(Math.max(W / regionData.width, H / regionData.height));
  regionMap.setMinZoom(cover);
  regionMap.setMaxZoom(cover + 2); // a imagem é pequena: além disso só borra
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  regionMap.setView([-regionData.height / 2, regionData.width / 2], cover, { animate: animate && !reduced });
}

// O botão dentro do mapa alterna entre Nasdara e "Takistan e vizinhos".
function showRegion(on) {
  leaflet?.closePopup();
  regionMap?.closePopup();
  $("#hg-region").hidden = !on;
  map.classList.toggle("hg-is-region", on); // janela no formato do mapa da região
  $("#hg-regionToggle").setAttribute("aria-pressed", String(on));
  $("#hg-regionToggle").textContent = on ? "← Voltar para Nasdara" : "Ver Takistan e vizinhos";
  $("#hg-regionInfo").hidden = !on;
  if (on) {
    if (!regionMap) setupRegionMap(); // só cria quando aparece (precisa de tamanho)
    frameRegion();
    showArea(null);
  }
}

// Mostra o resumo de um ponto abaixo do mapa (null = texto de ajuda).
function showArea(id) {
  const a = regionAreas[id];
  $("#hg-regionInfo").innerHTML = a
    ? `<b>${esc(a.name)}</b> ${esc(a.summary)}`
    : "Toque num ponto do mapa para saber o que é cada lugar.";
  document.querySelectorAll("#hg-regionLeaflet .hg-area").forEach((b) =>
    b.classList.toggle("hg-is-active", b.dataset.area === id));
}
$("#hg-regionToggle").addEventListener("click", () =>
  showRegion($("#hg-regionToggle").getAttribute("aria-pressed") !== "true"));

// Se a largura mudar (girar o celular, redimensionar a janela), reenquadra.
new ResizeObserver(() => {
  if (events.length) frame(events[current].places || []);
  frameRegion();
}).observe(map);

// ---- Navegação ----------------------------------------------------------------------
$("#hg-prev").addEventListener("click", () => go(current - 1));
$("#hg-next").addEventListener("click", () => go(current + 1));
$("#hg-years").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-step]");
  if (b) go(Number(b.dataset.step));
});
// Setas do teclado trocam o fato quando o foco está dentro do guia.
// Com o foco no mapa, as setas movem o mapa (padrão do Leaflet), não o fato.
// Recolher / abrir o cartão do fato.
$("#hg-cardMin").addEventListener("click", () => {
  const min = $("#hg-mapCard").classList.toggle("hg-is-min");
  // Recolhido, o cartão vira só um botão redondo de informação ("i").
  $("#hg-cardMin").setAttribute("aria-expanded", String(!min));
  $("#hg-cardMin").textContent = min ? "i" : "−";
  $("#hg-cardMin").title = min ? "Mostrar o fato do ano" : "Recolher";
  $("#hg-cardMin").setAttribute("aria-label", min ? "Mostrar o fato do ano" : "Recolher o fato");
  frame(events[current].places || []); // reenquadra com o espaço novo
});

// ---- Aba "História completa" -------------------------------------------------------
// O texto vem do servidor (api/historia.json), que lê a seção de história do
// site do Haufen. O HTML de cada bloco já chega seguro do Go (só <em> e
// <strong>), por isso pode ir direto para o innerHTML.
let storyLoaded = false;

function showStory(on) {
  $("#hg-story").hidden = !on;
  $("#hg-map").hidden = on;
  $("#hg-yearsBar").hidden = on; // a faixa de anos (e o livro) some: o "Voltar" faz o papel
  $("#hg-regionInfo").hidden = true;
  $("#hg-storyBtn").setAttribute("aria-expanded", String(on));
  $("#hg-storyBtn").classList.toggle("hg-is-on", on);
  if (on) {
    leaflet?.closePopup();
    if (!storyLoaded) loadStory();
    $("#hg-storyScroll").focus({ preventScroll: true });
  } else {
    frame(events[current].places || []); // o mapa volta: reenquadra
    $("#hg-storyBtn").focus(); // o foco volta para o botão que abriu a aba
  }
}

async function loadStory() {
  storyLoaded = true;
  try {
    const res = await fetch(asset("api/historia.json"));
    if (!res.ok) throw new Error(res.status);
    renderStory(await res.json());
  } catch (err) {
    storyLoaded = false; // tenta de novo na próxima vez
    $("#hg-storyState").innerHTML = 'Não deu para carregar a história agora. <a href="https://haufen.com.br/historia" target="_blank" rel="noopener">Ler no site ↗</a>';
  }
}

function renderStory(st) {
  $("#hg-storySite").href = st.source;
  const when = new Date(st.fetchedAt).toLocaleDateString("pt-BR");
  $("#hg-storyState").hidden = true;

  // Sumário: as partes viram grupos; os capítulos, itens numerados.
  const toc = st.chapters.map((c) => {
    const first = c.blocks[0] || {};
    const link = `href="#h-${esc(c.id)}" data-to="h-${esc(c.id)}"`;
    if (first.kind === "parte") return `<li class="hg-toc__part"><a ${link}>${first.html}</a></li>`;
    const n = first.number ? `<span class="hg-toc__n">${esc(first.number)}</span> ` : "";
    const d = first.detail ? ` <small>${esc(first.detail)}</small>` : "";
    return `<li><a ${link}>${n}${first.kind === "titulo" ? first.html : esc(c.title)}${d}</a></li>`;
  }).join("");

  const block = (b) => {
    switch (b.kind) {
      case "parte": return `<h3 class="hg-story__part">${b.html}</h3>`;
      case "titulo": return `<h4 class="hg-story__title">${b.number ? `<span class="hg-story__n">${esc(b.number)}</span> ` : ""}${b.html}${b.detail ? ` <small>${esc(b.detail)}</small>` : ""}</h4>`;
      case "destaque": return `<p class="hg-story__quote">${b.html}</p>`;
      case "marco": return `<h5 class="hg-story__mark">${b.html}</h5>`;
      case "marco-item": return `<h6 class="hg-story__mark hg-story__mark--item">${b.html}</h6>`;
      case "marco-texto": return `<p class="hg-story__mark-text">${b.html}</p>`;
      case "marco-item-texto": return `<p class="hg-story__mark-text hg-story__mark-text--item">${b.html}</p>`;
      default: return `<p>${b.html}</p>`;
    }
  };

  $("#hg-storyBody").innerHTML = `
    <p class="hg-story__kicker">História da temporada</p>
    <h2 class="hg-story__name">${esc(st.title)}</h2>
    <nav class="hg-toc" aria-label="Sumário"><p class="hg-toc__label">Sumário</p><ol>${toc}</ol></nav>
    ${st.chapters.map((c) => `<section class="hg-story__chapter" id="h-${esc(c.id)}">${c.blocks.map(block).join("")}</section>`).join("")}
    <p class="hg-story__foot">Fonte: <a href="${esc(st.source)}" target="_blank" rel="noopener">${esc(st.source.replace(/^https?:\/\//, ""))}</a> · lida em ${esc(when)}</p>`;
}

$("#hg-tourBtn").addEventListener("click", () => tour.start());
$("#hg-storyBtn").addEventListener("click", () => showStory($("#hg-story").hidden));
$("#hg-storyBack").addEventListener("click", () => showStory(false));
// Links do sumário: rolam só a caixa da história (não a página inteira).
$("#hg-storyBody").addEventListener("click", (e) => {
  const a = e.target.closest("a[data-to]");
  if (!a) return;
  e.preventDefault();
  const target = document.getElementById(a.dataset.to);
  const box = $("#hg-storyScroll");
  // offsetTop é medido a partir da caixa (ela tem position: relative).
  box.scrollTo({ top: target.offsetTop - 8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});

// ---- Tour guiado (como o do Discord) ------------------------------------------------
// Escurece a página e "acende" um elemento por vez, com um cartão
// explicando o que ele faz. O recorte aceso é um quadro com uma sombra
// gigante (box-shadow de 9999px): tudo fora dele fica escuro.
const TOUR = [
  { el: "#hg-years", title: "Linha do tempo",
    text: "Cada ponto é um ano da história de Nasdara. Toque num ano para ver o que aconteceu nele." },
  { el: "#hg-mapCard", title: "O fato do ano",
    text: "Aqui aparece o que aconteceu, com fotos dos lugares. Use ← e → para andar pelos fatos. O − recolhe o cartão num botão \"i\"." },
  { el: "#hg-leaflet", title: "O mapa de Nasdara",
    text: "Arraste para mover e use a roda, a pinça ou o + e − para aproximar. Toque num ponto para ver o nome, a foto e a história do lugar." },
  { el: "#hg-regionToggle", title: "Takistan e vizinhos",
    text: "Mostra onde Nasdara fica no mundo e o que há nos países ao redor." },
  { el: "#hg-storyBtn", title: "História completa",
    text: "Abre a história inteira da temporada, com sumário, direto do site do Haufen." },
  { el: "#hg-tourBtn", title: "Rever o tour",
    text: "Se esquecer o que algum botão faz, toque na bússola para ver este tour de novo." },
  { el: "#hg-lost", title: "Pronto!",
    text: "Para fechar o guia, toque aqui de novo. Ele é só consulta: nada do que você vê aqui entra no seu texto." },
];

const tour = (() => {
  let i = -1, ring, card, lastFocus;

  function build() {
    ring = document.createElement("div");
    ring.className = "hg-tour-ring";
    card = document.createElement("div");
    card.className = "hg-tour-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "hg-tourTitle");
    card.innerHTML = `
      <p class="hg-tour-card__step" id="hg-tourStep"></p>
      <h6 class="hg-tour-card__title" id="hg-tourTitle"></h6>
      <p class="hg-tour-card__text" id="hg-tourText"></p>
      <div class="hg-tour-card__actions">
        <button class="hg-tour-card__skip" type="button" data-tour="stop">Pular</button>
        <span class="hg-tour-card__dots" id="hg-tourDots" aria-hidden="true"></span>
        <button class="r-btn r-btn--secondary r-btn--sm" type="button" data-tour="prev">Voltar</button>
        <button class="r-btn r-btn--primary r-btn--sm" type="button" data-tour="next">Próximo</button>
      </div>`;
    card.addEventListener("click", (e) => {
      const act = e.target.closest("[data-tour]")?.dataset.tour;
      if (act === "next") show(i + 1);
      if (act === "prev") show(i - 1);
      if (act === "stop") stop();
    });
    document.body.append(ring, card);
  }

  function start() {
    if (lore.hidden) return;
    if (!ring) build();
    lastFocus = document.activeElement;
    // O tour mostra a linha do tempo, não a aba da história.
    if (!$("#hg-story").hidden) showStory(false);
    if ($("#hg-mapCard").classList.contains("hg-is-min")) $("#hg-cardMin").click();
    document.addEventListener("keydown", onKey, true); // true = antes dos outros
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    show(0);
  }

  function stop() {
    if (i < 0) return;
    i = -1;
    ring.classList.remove("hg-is-on");
    card.classList.remove("hg-is-on");
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
    try { localStorage.setItem("hg-tourSeen", "1"); } catch {}
    lastFocus?.focus?.();
  }

  // Elemento que não está na tela (ex.: sem mapa da região) é pulado,
  // seguindo na mesma direção.
  const visible = (k) => $(TOUR[k].el)?.getClientRects().length > 0;

  function show(n) {
    const dir = n < i ? -1 : 1;
    while (n >= 0 && n < TOUR.length && !visible(n)) n += dir;
    if (n >= TOUR.length) return stop();
    if (n < 0) return;
    i = n;
    const step = TOUR[i];
    $("#hg-tourStep").textContent = `${i + 1} de ${TOUR.length}`;
    $("#hg-tourTitle").textContent = step.title;
    $("#hg-tourText").textContent = step.text;
    $("#hg-tourDots").innerHTML = TOUR.map((_, j) => `<i class="${j === i ? "hg-is-on" : ""}"></i>`).join("");
    card.querySelector('[data-tour="prev"]').hidden = i === 0;
    card.querySelector('[data-tour="next"]').textContent = i === TOUR.length - 1 ? "Concluir" : "Próximo";
    const el = $(step.el);
    el.scrollIntoView({ block: "nearest", behavior: "auto" });
    ring.classList.add("hg-is-on");
    card.classList.add("hg-is-on");
    place();
    card.querySelector('[data-tour="next"]').focus();
  }

  // Posiciona o recorte em volta do elemento e o cartão abaixo dele (ou
  // acima, se não couber). position: fixed usa as medidas da tela.
  function place() {
    if (i < 0) return;
    const r = $(TOUR[i].el).getBoundingClientRect();
    const pad = 6;
    Object.assign(ring.style, {
      left: `${r.left - pad}px`, top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
    });
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
    const vw = innerWidth, vh = innerHeight;
    let top = r.bottom + pad + gap;
    if (top + ch > vh - 8) top = r.top - pad - gap - ch;       // não cabe embaixo: em cima
    if (top < 8) top = Math.min(vh - ch - 8, r.top + 16);       // nem em cima: por dentro
    const left = Math.min(Math.max(8, r.left + r.width / 2 - cw / 2), vw - cw - 8);
    Object.assign(card.style, { left: `${left}px`, top: `${top}px` });
  }

  function onKey(e) {
    if (e.key === "Escape") stop();
    else if (e.key === "ArrowRight") show(i + 1);
    else if (e.key === "ArrowLeft" && i > 0) show(i - 1);
    else return;
    e.preventDefault();
    e.stopPropagation(); // as setas não trocam o fato por baixo
  }

  return { start, stop };
})();

// ---- Visualizador de fotos ---------------------------------------------------------
const viewer = $("#hg-viewer");
function openPhoto(p) {
  $("#hg-viewerImg").src = asset(p.photo);
  $("#hg-viewerImg").alt = `Foto de ${p.name}`;
  $("#hg-viewerName").textContent = p.name;
  $("#hg-viewerCredit").textContent = p.photoCredit || "";
  viewer.showModal();
}
$("#hg-viewerClose").addEventListener("click", () => viewer.close());
// Clique fora da foto (no fundo escuro) também fecha.
viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });

// Fotos dos fatos: um ouvinte só no #fact pega o clique de qualquer foto
// ("delegação de eventos"), mesmo as criadas depois, ao trocar de fato.
$("#hg-factPhotos").addEventListener("click", (e) => {
  const fig = e.target.closest("[data-place]");
  if (fig && e.target.closest(".hg-photo")) openPhoto(places[fig.dataset.place]);
});

// Setas do teclado trocam o fato, tanto na linha do tempo quanto no balão.
const arrowKeys = (e) => {
  if (!$("#hg-story").hidden) return; // na aba da história, as setas rolam o texto
  if (e.target.closest(".leaflet-container")) return;
  if (e.key === "ArrowLeft") go(current - 1);
  if (e.key === "ArrowRight") go(current + 1);
};
lore.addEventListener("keydown", arrowKeys);
slot.addEventListener("keydown", arrowKeys);

// ---- Balão -----------------------------------------------------------------------------
// html: conteúdo JÁ escapado. chips: [[rótulo, ação], ...]
function balloon(html, chips) {
  slot.innerHTML = `<div class="r-balloon r-balloon--in" role="dialog" aria-label="Guia">
    <div class="r-balloon__who">${ICON}O Guia</div>
    <p class="r-balloon__text">${html}</p>
    <div class="r-balloon__actions">${chips.map((c, i) =>
      `<button class="r-chip ${i === 0 ? "r-chip--main" : ""}" data-act="${esc(c[1])}">${esc(c[0])}</button>`).join("")}</div>
  </div>`;
}

// ---- Abrir e fechar ------------------------------------------------------------------
function open() {
  lost.setAttribute("aria-pressed", "true");
  lore.hidden = false; // primeiro mostra, depois mede o mapa em go()
  // Sempre abre na linha do tempo, mesmo que a aba da história tenha
  // ficado aberta da última vez.
  $("#hg-story").hidden = true;
  $("#hg-map").hidden = $("#hg-yearsBar").hidden = false;
  $("#hg-storyBtn").setAttribute("aria-expanded", "false");
  $("#hg-storyBtn").classList.remove("hg-is-on");
  go(0);
  // Primeira vez: o tour começa sozinho (depois que o mapa se ajeitou).
  let seen = false;
  try { seen = localStorage.getItem("hg-tourSeen") === "1"; } catch {}
  if (!seen) setTimeout(() => tour.start(), 400);
}

function close() {
  tour.stop();
  lost.setAttribute("aria-pressed", "false");
  slot.innerHTML = "";
  lore.hidden = true;
}

lost.addEventListener("click", () =>
  lost.getAttribute("aria-pressed") === "true" ? close() : open());

// Os botões do balão são criados depois; por isso o listener fica no slot
// ("delegação de eventos") e não em cada botão.
slot.addEventListener("click", (e) => {
  const t = e.target.closest("button[data-act]");
  if (t && t.dataset.act === "close") close();
});

// ---- Seletor de tema (só no protótipo) ----------------------------------------
// Começa no tema do sistema; o botão força o outro via <html data-theme>.
// O tokens.css já tem as variáveis dos dois temas.
// Só existe na página do protótipo: num site que já tem tema próprio,
// sem o botão #hg-theme, este bloco não faz nada.
const themeBtn = $("#hg-theme");
const systemLight = window.matchMedia("(prefers-color-scheme: light)");
function currentTheme() {
  return document.documentElement.dataset.theme || (systemLight.matches ? "light" : "dark");
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeBtn.textContent = theme === "light" ? "Modo escuro" : "Modo claro";
  // localStorage pode falhar (aba anônima etc.): o tema só não é lembrado.
  try { localStorage.setItem("hg-theme", theme); } catch {}
}
if (themeBtn) {
  themeBtn.addEventListener("click", () => applyTheme(currentTheme() === "light" ? "dark" : "light"));
  let saved = null;
  try { saved = localStorage.getItem("hg-theme"); } catch {}
  applyTheme(saved || currentTheme());
}

// Se a história não carregar, o botão do guia some: o guia é opcional e
// nunca pode atrapalhar quem só quer escrever.
loadLore().catch((err) => {
  console.error("guia indisponível:", err);
  lost.hidden = true;
});
