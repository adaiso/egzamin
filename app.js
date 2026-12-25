// Czytnik zagadnień. Spis powstaje z zakładek zapisanych w egzamin.pdf,
// więc po podmianie pliku PDF nic tu nie trzeba zmieniać.
import * as pdfjsLib from "./pdfjs/pdf.min.mjs";
globalThis.pdfjsLib = pdfjsLib;
const { EventBus, PDFLinkService, PDFFindController, PDFViewer } = await import("./pdfjs/pdf_viewer.mjs");
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/pdf.worker.min.mjs", import.meta.url).href;

const $ = id => document.getElementById(id);
const pamiec = {
  czytaj(k, d) { try { return JSON.parse(localStorage.getItem("egzamin." + k)) ?? d; } catch { return d; } },
  pisz(k, v) { try { localStorage.setItem("egzamin." + k, JSON.stringify(v)); } catch { /* tryb prywatny */ } },
};
const el = (tag, wl = {}, ...dzieci) => {
  const e = Object.assign(document.createElement(tag), wl);
  e.append(...dzieci);
  return e;
};
const waski = matchMedia("(max-width: 860px)");

const kontener = $("viewerContainer");
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({ container: kontener, viewer: $("viewer"), eventBus, linkService, findController, annotationEditorMode: -1 });
linkService.setViewer(viewer);

let zagadnienia = [];   // {nr, tytul, strona, y, li, pod: [{tytul, strona, y, a}]}
let biezace = null;
let miejsce = null;     // ostatnie położenie {strona, x, y}
let gotowe = false;
const umiem = new Set(pamiec.czytaj("umiem", []));
let zakladki = [];      // {id, zag, przes, tekst, kom, pola: [[przesStrony, x1, y1, x2, y2]]}, patrz niżej

// ---------- nawigacja ----------
// Górny pasek unosi się nad kartkami, więc po skoku cofamy widok o jego wysokość.
const zapas = () => document.querySelector("header").getBoundingClientRect().bottom + 8;
const idzDokladnie = m => viewer.scrollPageIntoView({ pageNumber: m.strona, destArray: [null, { name: "XYZ" }, m.x ?? null, m.y ?? null, null] });
const idzDo = m => { idzDokladnie(m); kontener.scrollTop -= zapas(); };
// skok do nagłówka z małym zapasem u góry, żeby go nie ucinało
const idzDoNaglowka = n => idzDo({ strona: n.strona, y: Number.isFinite(n.y) ? n.y + 6 : null });
const zamknijNaWaskim = () => { if (waski.matches) document.body.classList.add("bez-panelu"); };

let powrot = null;
function zapamietajPowrot() {
  if (!miejsce) return;
  powrot = { ...miejsce };
  $("b-wroc").querySelector("span").textContent = powrot.strona;
  $("b-wroc").hidden = false;
}
$("b-wroc").onclick = () => { idzDokladnie(powrot); $("b-wroc").hidden = true; };

// odnośniki w samym PDF-ie (źródła, „zagadnienie 39”): zapamiętaj, skąd skoczono
const skokWPdf = linkService.goToDestination.bind(linkService);
linkService.goToDestination = async dest => { zapamietajPowrot(); await skokWPdf(dest); kontener.scrollTop -= zapas(); };
const pokazWynik = findController.scrollMatchIntoView.bind(findController);
findController.scrollMatchIntoView = arg => {
  const przed = kontener.scrollTop;
  pokazWynik(arg);
  if (kontener.scrollTop !== przed) kontener.scrollTop -= zapas();
};

function otworzZagadnienie(z) { if (z) { idzDoNaglowka(z); zamknijNaWaskim(); } }
const sasiad = o => biezace ? zagadnienia[zagadnienia.indexOf(biezace) + o] : (o > 0 ? zagadnienia[0] : null);
$("b-pop").onclick = () => otworzZagadnienie(sasiad(-1));
$("b-nast").onclick = () => otworzZagadnienie(sasiad(1));
$("b-losuj").onclick = () => {
  const pula = zagadnienia.filter(z => !umiem.has(z.nr) && z !== biezace);
  otworzZagadnienie(pula[Math.floor(Math.random() * pula.length)]);
};
$("strona").onchange = e => {
  const n = parseInt(e.target.value, 10);
  if (n >= 1 && n <= viewer.pagesCount) idzDo({ strona: n });
  e.target.value = viewer.currentPageNumber;
};
$("strona").onfocus = e => e.target.select();

function zHasha() {
  const m = location.hash.match(/^#(z|str)(\d+)$/);
  if (!m) return false;
  if (m[1] === "str") { idzDo({ strona: Math.min(Math.max(+m[2], 1), viewer.pagesCount) }); return true; }
  const z = zagadnienia.find(z => z.nr === +m[2]);
  if (z) idzDoNaglowka(z);
  return !!z;
}
addEventListener("hashchange", () => gotowe && zHasha());

// ---------- spis ----------
async function zbudujSpis(pdf) {
  const [spis, cele] = await Promise.all([pdf.getOutline(), pdf.getDestinations()]);
  const cel = async p => {
    const d = typeof p.dest === "string" ? (cele instanceof Map ? cele.get(p.dest) : cele[p.dest]) ?? await pdf.getDestination(p.dest) : p.dest;
    return { strona: await pdf.getPageIndex(d[0]) + 1, y: d[3] ?? Infinity };
  };
  zagadnienia = await Promise.all((spis ?? []).map(async (p, i) => {
    const m = p.title.match(/^(\d+)\s+(.*)$/);
    return {
      nr: m ? +m[1] : i + 1, tytul: m ? m[2] : p.title, ...await cel(p),
      pod: await Promise.all(p.items.map(async q => ({ tytul: q.title.replace(/^[\d.]+\s+/, ""), ...await cel(q) }))),
    };
  }));
  for (const z of zagadnienia) {
    const a = el("a", { href: "#z" + z.nr, onclick: e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); otworzZagadnienie(z); } },
      el("span", { className: "nr", textContent: z.nr }), el("span", { textContent: z.tytul }));
    const pole = el("input", { type: "checkbox", checked: umiem.has(z.nr), title: "Umiem", onchange: () => zmienUmiem(z.nr, pole.checked) });
    z.pole = pole;
    pole.setAttribute("aria-label", `Umiem zagadnienie ${z.nr}`);
    const strzalka = el("button", { title: "Pokaż podrozdziały", onclick: () => strzalka.setAttribute("aria-expanded", z.li.classList.toggle("otwarte")) });
    strzalka.setAttribute("aria-label", `Podrozdziały zagadnienia ${z.nr}`);
    strzalka.setAttribute("aria-expanded", "false");
    z.strzalka = strzalka;
    const pod = el("ul", { className: "pod" });
    for (const p of z.pod) {
      p.a = el("a", { href: "#str" + p.strona, textContent: p.tytul, onclick: e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); idzDoNaglowka(p); zamknijNaWaskim(); } });
      pod.append(el("li", {}, p.a));
    }
    if (!z.pod.length) strzalka.style.visibility = "hidden";
    z.li = el("li", {}, el("div", { className: "zag" }, strzalka, a, pole), pod);
    $("spis").append(z.li);
  }
  postep();
}
function zmienUmiem(nr, tak) {
  tak ? umiem.add(nr) : umiem.delete(nr);
  pamiec.pisz("umiem", [...umiem]);
  postep();
}
function postep() {
  const ile = zagadnienia.filter(z => umiem.has(z.nr)).length;
  for (const z of zagadnienia) {
    const tak = umiem.has(z.nr);
    z.li.classList.toggle("umiem", tak);
    z.pole.checked = tak;
    if (z.karta) z.karta.querySelector(".p-umiem input").checked = tak;
  }
  $("pasek").max = zagadnienia.length || 1;
  $("pasek").value = ile;
  $("postep-opis").textContent = `umiem ${ile} z ${zagadnienia.length}`;
  plan();
}

// ---------- plan do egzaminu ----------
$("data-egz").value = pamiec.czytaj("data", "2027-01-26");
$("data-egz").onchange = () => { pamiec.pisz("data", $("data-egz").value); plan(); };
function plan() {
  const dzis = new Date().toLocaleDateString("sv-SE");   // RRRR-MM-DD czasu lokalnego
  const dni = Math.round((Date.parse($("data-egz").value) - Date.parse(dzis)) / 864e5);
  const zostalo = zagadnienia.filter(z => !umiem.has(z.nr)).length;
  // cel liczony raz dziennie, żeby nie malał w trakcie nauki
  let start = pamiec.czytaj("dzien", null);
  if (start?.data !== dzis) pamiec.pisz("dzien", start = { data: dzis, zostalo });
  const [a, b] = ($("plan-dni").textContent = "", $("plan-dzis").textContent = "", [$("plan-dni"), $("plan-dzis")]);
  if (Number.isNaN(dni)) { a.textContent = "Ustaw datę egzaminu"; return; }
  if (dni < 0) { a.textContent = "Egzamin już był"; return; }
  if (dni === 0) { a.textContent = "Egzamin dziś"; b.textContent = "powodzenia!"; return; }
  a.textContent = `${dni} ${dni === 1 ? "dzień" : "dni"} do egzaminu`;
  b.textContent = zostalo ? `plan na dziś: ${Math.max(0, start.zostalo - zostalo)} z ${Math.ceil(start.zostalo / dni)}` : "wszystko umiesz";
}
document.addEventListener("visibilitychange", () => { if (gotowe && !document.hidden) plan(); });
const uprosc = s => s.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "");
$("filtr").oninput = () => {
  const f = uprosc($("filtr").value.trim());
  for (const z of zagadnienia)
    z.li.hidden = !(/^\d+$/.test(f) ? String(z.nr).startsWith(f) : uprosc([z.tytul, ...z.pod.map(p => p.tytul)].join(" ")).includes(f));
};

// ---------- własne zakładki, zaznaczenia i komentarze ----------
// Miejsce zapisane jest jako zagadnienie + przesunięcie strony, więc przetrwa dołożenie stron
// we wcześniejszych zagadnieniach. Pola podświetlenia to ułamki szerokości i wysokości strony.
const zagadnienieStrony = s => zagadnienia.findLast(z => z.strona <= s);
const stronaZakladki = n => (zagadnienia.find(z => z.nr === n.zag)?.strona ?? 1) + n.przes;
const nowaZakladka = (strona, reszta = {}) => {
  const z = zagadnienieStrony(strona);
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), zag: z?.nr ?? 0, przes: strona - (z?.strona ?? 1), tekst: "", kom: "", pola: [], czas: Date.now(), ...reszta };
};
const zakladkaStrony = s => zakladki.find(n => !n.pola.length && stronaZakladki(n) === s);
function wczytajZakladki() {
  // starsza wersja zapisywała same numery stron
  zakladki = pamiec.czytaj("notatki", null) ?? pamiec.czytaj("zakladki", []).map(s => nowaZakladka(s));
  pokazZakladki();
}
function zapiszZakladki() { pamiec.pisz("notatki", zakladki); pokazZakladki(); }
addEventListener("storage", e => { if (gotowe && e.key === "egzamin.notatki") wczytajZakladki(); });

function usunZakladke(n) {
  if (n.kom && !confirm("Usunąć zakładkę razem z komentarzem?")) return false;
  zakladki = zakladki.filter(x => x.id !== n.id);
  zapiszZakladki();
  return true;
}
function idzDoZakladki(n) {
  const strona = stronaZakladki(n);
  if (strona > viewer.pagesCount) return;
  const y = n.pola.length ? viewer.getPageView(strona - 1).viewport.viewBox[3] * (1 - n.pola[0][2]) + 40 : null;
  idzDo({ strona, y });
  zamknijNaWaskim();
}
function pokazZakladki() {
  const ul = $("zakladki");
  ul.replaceChildren();
  if (!zakladki.length) ul.append(el("li", { className: "pusto", textContent: "Nie masz jeszcze zakładek. Zaznacz tekst na stronie, żeby go zapisać lub skomentować, albo użyj ikony zakładki u góry, żeby zaznaczyć całą stronę." }));
  const gora = n => n.pola[0]?.[2] ?? 0;
  zakladki.sort((a, b) => stronaZakladki(a) - stronaZakladki(b) || gora(a) - gora(b));
  for (const n of zakladki) {
    const s = stronaZakladki(n), z = zagadnienieStrony(s), nazwa = z ? `${z.nr}. ${z.tytul}` : "Spis treści";
    const a = el("a", { href: "#str" + s, onclick: e => { e.preventDefault(); idzDoZakladki(n); } });
    if (n.tekst) a.append(el("q", { textContent: n.tekst })); else a.append(nazwa);
    if (n.kom) a.append(el("span", { className: "kom", textContent: n.kom }));
    a.append(el("small", { textContent: n.tekst ? `${nazwa}, str. ${s}` : `strona ${s}` }));
    const edytuj = el("button", { textContent: "✎", title: n.kom ? "Edytuj komentarz" : "Dodaj komentarz", onclick: () => otworzEdytor(n) });
    const usun = el("button", { textContent: "×", title: "Usuń zakładkę", onclick: () => usunZakladke(n) });
    edytuj.setAttribute("aria-label", edytuj.title);
    usun.setAttribute("aria-label", usun.title);
    ul.append(el("li", {}, a, edytuj, usun));
  }
  stanIkony();
  for (const strona of document.querySelectorAll(".page:has(.canvasWrapper)")) rysujPola(strona);
}
const stanIkony = () => $("b-zakladka").setAttribute("aria-pressed", !!zakladkaStrony(viewer.currentPageNumber));
$("b-zakladka").onclick = () => {
  if (!gotowe) return;
  const s = viewer.currentPageNumber, jest = zakladkaStrony(s);
  if (jest) usunZakladke(jest);
  else { zakladki.push(nowaZakladka(s)); zapiszZakladki(); }
};

// eksport i import
$("b-eksport").onclick = () => {
  const dane = { format: "egzamin-notatki", wersja: 1, notatki: zakladki, umiem: [...umiem], data: $("data-egz").value };
  const url = URL.createObjectURL(new Blob([JSON.stringify(dane, null, 1)], { type: "application/json" }));
  el("a", { href: url, download: `egzamin-notatki-${new Date().toLocaleDateString("sv-SE")}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  $("kopia-opis").textContent = `Zapisano plik (zakładek: ${zakladki.length}).`;
};
const napis = v => typeof v === "string" ? v : "";
function sprawdzZakladke(n) {
  if (!n || !napis(n.id) || !Number.isInteger(n.zag) || !Number.isInteger(n.przes) || n.przes < 0) return null;
  const pola = (Array.isArray(n.pola) ? n.pola : []).filter(p => Array.isArray(p) && p.length === 5 && p.every(Number.isFinite));
  return { id: n.id, zag: n.zag, przes: n.przes, tekst: napis(n.tekst), kom: napis(n.kom), pola, czas: Number.isFinite(n.czas) ? n.czas : 0 };
}
$("b-import").onclick = () => $("plik").click();
$("plik").onchange = async () => {
  const plik = $("plik").files[0];
  $("plik").value = "";
  if (!plik) return;
  try {
    const dane = JSON.parse(await plik.text());
    if (dane?.format !== "egzamin-notatki" || !Array.isArray(dane.notatki)) throw new Error("inny format");
    // scalamy: nic nie znika, a przy tej samej zakładce wygrywa nowsza wersja
    let nowe = 0, zmienione = 0;
    for (const n of dane.notatki.map(sprawdzZakladke).filter(Boolean)) {
      const i = zakladki.findIndex(x => x.id === n.id);
      if (i < 0) { zakladki.push(n); nowe++; }
      else if (n.czas > (zakladki[i].czas ?? 0)) { zakladki[i] = n; zmienione++; }
    }
    for (const nr of Array.isArray(dane.umiem) ? dane.umiem : []) if (zagadnienia.some(z => z.nr === nr)) umiem.add(nr);
    pamiec.pisz("umiem", [...umiem]);
    if (/^\d{4}-\d\d-\d\d$/.test(dane.data)) { $("data-egz").value = dane.data; pamiec.pisz("data", dane.data); }
    zapiszZakladki();
    postep();
    $("kopia-opis").textContent = `Wczytano. Nowe: ${nowe}, zaktualizowane: ${zmienione}.`;
  } catch (blad) {
    console.info(blad);
    $("kopia-opis").textContent = "To nie jest plik z notatkami z tej strony.";
  }
};

// podświetlenia na kartkach
const polaStrony = s => zakladki.flatMap(n => n.pola.filter(p => stronaZakladki(n) + p[0] === s).map(p => [n, p]));
function rysujPola(strona) {
  strona.querySelector(".moje")?.remove();
  const pola = polaStrony(+strona.dataset.pageNumber);
  if (!pola.length) return;
  const warstwa = el("div", { className: "moje" });
  for (const [n, p] of pola) {
    const d = el("div", { className: n.kom ? "pole z-kom" : "pole" });
    d.style.cssText = `left:${p[1] * 100}%;top:${p[2] * 100}%;width:${(p[3] - p[1]) * 100}%;height:${(p[4] - p[2]) * 100}%`;
    warstwa.append(d);
    if (n.kom && p === n.pola[0]) {
      const b = el("button", { className: "dymek", title: n.kom, onclick: () => otworzEdytor(n) });
      b.setAttribute("aria-label", "Pokaż komentarz");
      b.style.top = p[2] * 100 + "%";
      warstwa.append(b);
    }
  }
  strona.append(warstwa);
}
eventBus.on("pagerendered", ({ source }) => gotowe && rysujPola(source.div));
kontener.addEventListener("click", e => {
  const strona = e.target.closest(".page");
  if (!strona || e.target.closest("a, button") || !getSelection().isCollapsed) return;
  const o = strona.getBoundingClientRect(), x = (e.clientX - o.left) / o.width, y = (e.clientY - o.top) / o.height;
  const traf = polaStrony(+strona.dataset.pageNumber).find(([, p]) => x >= p[1] && x <= p[3] && y >= p[2] && y <= p[4]);
  if (traf) otworzEdytor(traf[0]);
});

// menu przy zaznaczonym tekście
function czytajZaznaczenie() {
  const sel = getSelection();
  if (sel.isCollapsed || !sel.rangeCount) return null;
  const zakres = sel.getRangeAt(0), wspolny = zakres.commonAncestorContainer;
  const korzen = wspolny.nodeType === Node.TEXT_NODE ? wspolny.parentNode : wspolny;
  if (!kontener.contains(korzen)) return null;
  const chodzik = document.createTreeWalker(korzen, NodeFilter.SHOW_TEXT);
  const pola = [];
  let dol = null;
  while (chodzik.nextNode()) {
    const w = chodzik.currentNode;
    if (!zakres.intersectsNode(w) || !w.data.trim() || !w.parentElement.closest(".textLayer")) continue;
    const r = document.createRange();
    r.setStart(w, w === zakres.startContainer ? zakres.startOffset : 0);
    r.setEnd(w, w === zakres.endContainer ? zakres.endOffset : w.length);
    const strona = w.parentElement.closest(".page"), nr = +strona.dataset.pageNumber, o = strona.getBoundingClientRect();
    for (const q of r.getClientRects()) {
      if (q.width < 1 || q.height < 1) continue;
      dol = q;
      const p = [nr, (q.left - o.left) / o.width, (q.top - o.top) / o.height, (q.right - o.left) / o.width, (q.bottom - o.top) / o.height];
      const u = pola.at(-1), h = u && Math.min(u[4] - u[2], p[4] - p[2]);
      // kawałki tej samej linii łączymy w jedno pole
      if (u && u[0] === nr && Math.min(u[4], p[4]) - Math.max(u[2], p[2]) > h / 2 && p[1] - u[3] < .05 && p[1] >= u[1])
        pola[pola.length - 1] = [nr, u[1], Math.min(u[2], p[2]), Math.max(u[3], p[3]), Math.max(u[4], p[4])];
      else pola.push(p);
    }
  }
  if (!pola.length) return null;
  const strona = pola[0][0];
  const tekst = sel.toString().replace(/\s+/g, " ").replace(/^[\s•]+/, "").trim();
  return { dol, szkic: nowaZakladka(strona, {
    tekst: tekst.length > 300 ? tekst.slice(0, 300) + "…" : tekst,
    pola: pola.map(([s, ...p]) => [s - strona, ...p.map(v => +v.toFixed(5))]),
  }) };
}
let szkic = null, mysz = false, zwlokaMenu;
function pokazMenu() {
  const z = gotowe && !mysz && !$("edytor").open ? czytajZaznaczenie() : null;
  szkic = z?.szkic ?? null;
  const m = $("menu-zazn");
  m.hidden = !z;
  if (!z) return;
  // pod zaznaczeniem, bo nad nim telefony pokazują własne menu
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, (z.dol.left + z.dol.right - w) / 2)) + "px";
  m.style.top = Math.max(zapas(), Math.min(innerHeight - h - 8, z.dol.bottom + 12)) + "px";
}
const menuZaChwile = () => { clearTimeout(zwlokaMenu); zwlokaMenu = setTimeout(pokazMenu, 250); };
document.addEventListener("selectionchange", menuZaChwile);
addEventListener("pointerdown", e => { if (e.pointerType === "mouse" && !e.target.closest("#menu-zazn")) { mysz = true; $("menu-zazn").hidden = true; } });
addEventListener("pointerup", () => { mysz = false; menuZaChwile(); });
addEventListener("pointercancel", () => { mysz = false; });
kontener.addEventListener("scroll", () => { if (!$("menu-zazn").hidden) menuZaChwile(); });
$("menu-zazn").onpointerdown = e => e.preventDefault();   // nie gub zaznaczenia
const zamknijMenu = () => { getSelection().removeAllRanges(); $("menu-zazn").hidden = true; szkic = null; };
$("m-zakladka").onclick = () => { if (szkic) { zakladki.push(szkic); zapiszZakladki(); } zamknijMenu(); };
$("m-komentarz").onclick = () => { const n = szkic; zamknijMenu(); if (n) otworzEdytor(n); };

// okno komentarza
let edytowana = null;
function otworzEdytor(n) {
  edytowana = n;
  const s = stronaZakladki(n);
  $("e-cytat").textContent = n.tekst || `Strona ${s}`;
  $("e-kom").value = n.kom;
  $("e-usun").hidden = !zakladki.some(x => x.id === n.id);
  $("edytor").showModal();
  $("e-kom").focus();
}
$("e-forma").onsubmit = e => {
  e.preventDefault();
  const zmieniona = { ...edytowana, kom: $("e-kom").value.trim(), czas: Date.now() };
  zakladki = [...zakladki.filter(x => x.id !== zmieniona.id), zmieniona];
  zapiszZakladki();
  $("edytor").close();
};
$("e-kom").onkeydown = e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $("e-forma").requestSubmit(); } };
$("e-anuluj").onclick = () => $("edytor").close();
$("e-usun").onclick = () => { if (usunZakladke(edytowana)) $("edytor").close(); };

function karta(wlasne) {
  $("k-spis").setAttribute("aria-selected", !wlasne);
  $("k-zakladki").setAttribute("aria-selected", wlasne);
  $("spis").hidden = $("filtr").hidden = $("postep").hidden = $("plan").hidden = $("b-pigulki").hidden = wlasne;
  $("kopia").hidden = !wlasne;
  $("zakladki").hidden = !wlasne;
}
$("k-spis").onclick = () => karta(false);
$("k-zakladki").onclick = () => karta(true);

// ---------- śledzenie położenia ----------
eventBus.on("updateviewarea", ({ location: l }) => {
  if (!gotowe || !l) return;
  miejsce = { strona: l.pageNumber, x: l.left, y: l.top };
  pamiec.pisz("miejsce", miejsce);
  // nagłówek „minięty”, gdy jest powyżej ok. 1/7 strony od górnej krawędzi widoku
  // liczy się to, co widać pod paskiem, a nie to, co jest za nim
  const linia = kontener.getBoundingClientRect().top + zapas() + 20;
  const gorna = n => viewer.getPageView(n - 1).div.getBoundingClientRect().top;
  let strona = l.pageNumber;
  while (strona < viewer.pagesCount && gorna(strona + 1) <= linia) strona++;
  const gora = viewer.getPageView(strona - 1).viewport.viewBox[3] - (linia - gorna(strona)) / (viewer.currentScale * 96 / 72);
  const miniety = p => p.strona < strona || (p.strona === strona && p.y >= gora - 120);
  const z = zagadnienia.findLast(miniety) ?? null;
  const pod = z?.pod.findLast(miniety);
  document.querySelector(".pod a.tu")?.classList.remove("tu");
  pod?.a.classList.add("tu");
  if (z !== biezace) {
    if (biezace) { biezace.li.classList.remove("biezace", "otwarte"); biezace.strzalka.setAttribute("aria-expanded", "false"); }
    biezace = z;
    pamiec.pisz("zagadnienie", z?.nr ?? 0);
    if (z) {
      z.li.classList.add("biezace", "otwarte");
      z.strzalka.setAttribute("aria-expanded", "true");
      // przewijamy sam spis; scrollIntoView ruszyłoby też czytnik
      const s = $("spis"), r = z.li.getBoundingClientRect(), o = s.getBoundingClientRect();
      if (r.top < o.top || r.bottom > o.bottom) s.scrollTop += r.top - o.top - 60;
    }
    $("tytul").textContent = z ? `${z.nr}. ${z.tytul}` : "Zagadnienia do egzaminu";
    history.replaceState(null, "", z ? "#z" + z.nr : location.pathname + location.search);
  }
  $("b-pop").disabled = !sasiad(-1);
  $("b-nast").disabled = !sasiad(1);
});
eventBus.on("pagechanging", ({ pageNumber }) => {
  $("strona").value = pageNumber;
  stanIkony();
});

// ---------- powiększenie ----------
// Na wąskim ekranie kartka wystaje poza ekran o białe marginesy (po 2,15 z 2,5 cm), więc tekst jest większy.
const MARGINES = 61;
const dopasuj = () => {
  if (!waski.matches) { viewer.currentScaleValue = "auto"; return; }
  const szer = viewer.getPageView(0).viewport.viewBox[2] - 2 * MARGINES;
  viewer.currentScale = kontener.clientWidth / (szer * 96 / 72);
};
const ustawSkale = () => {
  const s = waski.matches ? "auto" : pamiec.czytaj("skala", "auto");
  if (s === "auto") dopasuj(); else viewer.currentScaleValue = s;
};
waski.addEventListener("change", () => gotowe && ustawSkale());
eventBus.on("scalechanging", ({ scale, presetValue }) => {
  $("b-dopasuj").textContent = Math.round(scale * 100) + "%";
  if (gotowe && !waski.matches) pamiec.pisz("skala", presetValue || scale);
});
$("b-mniej").onclick = () => viewer.decreaseScale();
$("b-wiecej").onclick = () => viewer.increaseScale();
$("b-dopasuj").onclick = dopasuj;
kontener.addEventListener("wheel", e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  viewer.updateScale({ drawingDelay: 300, scaleFactor: Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 400), origin: [e.clientX, e.clientY] });
}, { passive: false });
let czekaj;
new ResizeObserver(() => {
  clearTimeout(czekaj);
  czekaj = setTimeout(() => {
    if (!gotowe) return;
    if (waski.matches || viewer.currentScaleValue === "auto") dopasuj();
    viewer.update();
  }, 120);
}).observe(kontener);

// ---------- szukanie ----------
const szukaj = (type, wstecz = false) => {
  $("wyniki").textContent = "";
  eventBus.dispatch("find", { source: window, type, query: $("fraza").value.trim(), caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: wstecz, matchDiacritics: false });
};
let zwloka;
$("fraza").oninput = () => { clearTimeout(zwloka); zwloka = setTimeout(() => szukaj(""), 250); };
$("szukaj").onsubmit = e => { e.preventDefault(); szukaj("again"); };
$("b-wynik-pop").onclick = () => szukaj("again", true);
const liczba = ({ matchesCount: { current, total } }) => {
  $("wyniki").textContent = !$("fraza").value.trim() ? "" : total ? `${current} z ${total}` : "brak";
};
eventBus.on("updatefindmatchescount", liczba);
eventBus.on("updatefindcontrolstate", liczba);

// ---------- panel, motyw, klawisze ----------
document.body.classList.toggle("bez-panelu", waski.matches || pamiec.czytaj("panel", true) === false);
if (waski.matches) $("fraza").placeholder = "Szukaj w treści";
$("b-menu").onclick = () => {
  const ukryty = document.body.classList.toggle("bez-panelu");
  if (!waski.matches) pamiec.pisz("panel", !ukryty);
};
$("b-szukaj").onclick = () => {
  if (document.body.classList.toggle("szukanie")) $("fraza").focus();
  else { $("fraza").value = ""; szukaj(""); }
};
$("zaslona").onclick = zamknijNaWaskim;
const wyglad = $("wyglad");
const pokazWyglad = tak => { wyglad.hidden = !tak; $("b-motyw").setAttribute("aria-expanded", tak); };
$("b-motyw").onclick = () => pokazWyglad(wyglad.hidden);
addEventListener("pointerdown", e => { if (!e.target.closest("#wyglad, #b-motyw")) pokazWyglad(false); });
wyglad.onsubmit = e => e.preventDefault();
wyglad.elements.motyw.value = document.documentElement.dataset.motyw;
$("ziarno").value = pamiec.czytaj("ziarno", 0);
const opisZiarna = () => { const v = +$("ziarno").value; $("ziarno-opis").textContent = v ? v + "%" : "wył."; };
opisZiarna();
wyglad.oninput = () => {
  const m = wyglad.elements.motyw.value, z = +$("ziarno").value;
  document.documentElement.dataset.motyw = m;
  document.documentElement.style.setProperty("--ziarno", z / 400);
  opisZiarna();
  pamiec.pisz("ziarno", z);
  try { localStorage.setItem("egzamin.motyw", m); } catch { /* tryb prywatny */ }
};
addEventListener("keydown", e => {
  if (document.querySelector("dialog[open]")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); $("fraza").focus(); $("fraza").select(); return; }
  if (e.key === "Escape") {
    if (!wyglad.hidden) { pokazWyglad(false); $("b-motyw").focus(); return; }
    if (document.activeElement === $("fraza")) { $("fraza").value = ""; szukaj(""); }
    zamknijNaWaskim();
    kontener.focus();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.target.matches("input")) return;
  if (e.key === "ArrowRight") { e.preventDefault(); $("b-nast").click(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); $("b-pop").click(); }
});

// ---------- powtórka w pigułce ----------
// Ramki są wycinane wprost z kartek PDF-a: szukamy granatowego paska tytułu i jasnego tła pod nim.
let dokument = null;
const blisko = (d, i, [r, g, b]) => Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14;
const GRANAT = [31, 58, 95], TLO_RAMKI = [233, 239, 247];
function znajdzRamke(cv) {
  const { width: w, height: h } = cv, d = cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  for (let y = 0; y < h; y++) {
    let x0 = -1, x1 = -1, ile = 0;
    for (let x = 0; x < w; x++) if (blisko(d, (y * w + x) * 4, GRANAT)) { if (x0 < 0) x0 = x; x1 = x; ile++; }
    if (ile < w * .6) continue;
    const x = x0 + Math.round(w * .006);
    const kolor = (k, c) => blisko(d, (k * w + x) * 4, c);
    let k = y;
    while (k < h && kolor(k, GRANAT)) k++;
    while (k < h && !kolor(k, TLO_RAMKI) && k < y + h * .05) k++;
    const poczatek = k;
    while (k < h && kolor(k, TLO_RAMKI)) k++;
    if (k - poczatek < h * .03) continue;
    const zapas = Math.ceil(w * .002);
    return { x: x0 - zapas, y: y - zapas, w: x1 - x0 + 1 + 2 * zapas, h: k - y + 2 * zapas };
  }
  return null;
}
async function rysujPigulke(z) {
  if (z.narysowana) return;
  z.narysowana = true;
  const ramka = z.karta.querySelector(".p-obraz");
  try {
    const strona = await dokument.getPage(z.strona), baza = strona.getViewport({ scale: 1 });
    const szer = ramka.clientWidth * Math.min(Math.max(devicePixelRatio, 1.5), 2.5);
    const viewport = strona.getViewport({ scale: szer / (baza.width * 16 / 21) });
    const cala = el("canvas", { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
    await strona.render({ canvas: cala, viewport }).promise;
    const r = znajdzRamke(cala);
    if (!r) { ramka.replaceChildren(el("p", { textContent: "To zagadnienie nie ma jeszcze opracowania." })); ramka.classList.add("brak"); return; }
    const cv = el("canvas", { width: r.w, height: r.h });
    cv.getContext("2d").drawImage(cala, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    cala.width = cala.height = 0;   // od razu zwalnia pamięć
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", `W pigułce: ${z.tytul}`);
    ramka.style.aspectRatio = `${r.w} / ${r.h}`;
    ramka.replaceChildren(cv);
    ramka.classList.add("gotowa");
  } catch (blad) { console.error(blad); z.narysowana = false; }
}
const patrzy = new IntersectionObserver(wpisy => {
  for (const w of wpisy) if (w.isIntersecting) rysujPigulke(zagadnienia.find(z => z.karta === w.target));
}, { root: $("pigulki"), rootMargin: "700px 0px" });
function filtrPigulek() {
  const tylko = $("p-nieumiane").checked;
  let widac = 0;
  for (const z of zagadnienia) { z.karta.hidden = tylko && umiem.has(z.nr); widac += !z.karta.hidden; }
  $("p-lista").classList.toggle("pusta", !widac);
}
$("b-pigulki").onclick = () => {
  if (!gotowe) return;
  if (!zagadnienia[0].karta) for (const z of zagadnienia) {
    const pole = el("input", { type: "checkbox", checked: umiem.has(z.nr), onchange: () => zmienUmiem(z.nr, pole.checked) });
    z.karta = el("article", {},
      el("h2", { textContent: `${z.nr}. ${z.tytul}` }), el("div", { className: "p-obraz" }),
      el("footer", {}, el("label", { className: "p-umiem" }, pole, " umiem"),
        el("button", { className: "wyrozniony", textContent: "Całe zagadnienie", onclick: () => { $("pigulki").close(); otworzZagadnienie(z); } })));
    $("p-lista").append(z.karta);
  }
  filtrPigulek();
  $("pigulki").showModal();
  for (const z of zagadnienia) patrzy.observe(z.karta);
  zamknijNaWaskim();
};
$("p-nieumiane").onchange = filtrPigulek;
$("p-zamknij").onclick = () => $("pigulki").close();
$("pigulki").onclose = () => patrzy.disconnect();

// ---------- start ----------
try {
  const zadanie = pdfjsLib.getDocument({ url: "egzamin.pdf" });
  zadanie.onProgress = ({ loaded, total }) => { if (total) $("lad-pasek").value = Math.min(loaded / total, 1); };
  const pdf = dokument = await zadanie.promise;
  const strony = new Promise(ok => eventBus.on("pagesinit", ok, { once: true }));
  linkService.setDocument(pdf);
  viewer.setDocument(pdf);
  findController.setDocument(pdf);
  await Promise.all([strony, zbudujSpis(pdf)]);
  $("stron").textContent = pdf.numPages;
  ustawSkale();
  const m = pamiec.czytaj("miejsce", null);
  gotowe = true;
  const hash = location.hash;
  // zwykłe odświeżenie: wróć dokładnie tam, gdzie było; link do innego zagadnienia: idź do niego
  const zapisane = m && m.strona <= pdf.numPages ? m : null;
  const toSamo = zapisane && hash === "#z" + pamiec.czytaj("zagadnienie", 0);
  if (zapisane && (!hash || toSamo)) idzDokladnie(zapisane); else zHasha();
  wczytajZakladki();
  $("ladowanie").hidden = true;
  kontener.focus({ preventScroll: true });
  viewer.update();
} catch (blad) {
  console.error(blad);
  $("ladowanie").replaceChildren("Nie udało się wczytać dokumentu w przeglądarce.", el("a", { href: "egzamin.pdf", textContent: "Otwórz PDF bezpośrednio" }));
}
