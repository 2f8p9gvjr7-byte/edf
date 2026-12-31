"use strict";
const APP_VERSION = "2.9";
const CLE = "consoElec.v1";

/* ------------------------------------------------------------------
   Données (stockées sur le téléphone, localStorage)
   Valeurs par défaut reprises de la facture EDF du 10/12/2026 :
   Tarif bleu Base 6 kVA, facturation tous les 2 mois, abonnement
   facturé d'avance, arrêté au relevé du 09/12/2026 (index 8144).
------------------------------------------------------------------- */
const DEFAUT = {
  params: {
    option: "base",
    prix: 0.1361, prixHP: 0.1361, prixHC: 0.1361,
    accise: 0.03062,
    abo: 11.94, cta: 1.28,
    tva: 20,
    periode: 2,
    avance: true,
    kva: 6
  },
  reference: { date: "2026-12-09", index: 8144 },   // { date:"YYYY-MM-DD", index, indexHP, indexHC }
  releves: [],       // { id, date:"YYYY-MM-DDTHH:MM", index, indexHP, indexHC }
  appareils: [],     // { id, nom, w, qte, h, j, tranche }
  fioul: {
    params: { capacite: 1500, unite: "hauteur", mult: 10, forme: "rect", hPlein: 136.2, grad: 200, paliers: [400, 450, 500], prix: null, estime: 20, cal21: true },
    pleins: [{ id: "p3", date: "2026-12-23T09:00", litres: null, montant: null, pleine: true, hApres: null }],
    releves: []      // { id, date, h, photo }
  }
};
function fusionFioul(f) {
  const d = structuredClone(DEFAUT.fioul);
  if (!f) return d;
  // la version 1.8 supposait une jauge en cm et une cuve pleine : on reprend les nouveaux réglages
  if (f.params && !f.params.unite) {
    f.params = Object.assign({}, f.params, { unite: "litres", mult: 10, estime: 20 });
    if (Array.isArray(f.pleins)) f.pleins = f.pleins.map((x) => (x.id === "p1" ? d.pleins[0] : x));
  }
  // 2.1 : la jauge mesure une hauteur en cm ; cuve pleine le 23/12 (dit par le livreur)
  if (f.params && !f.params.cal21) {
    f.params = Object.assign({}, f.params, { unite: "hauteur", forme: "rect", hPlein: 136.2, cal21: true });
    if (Array.isArray(f.pleins)) f.pleins = f.pleins.map((x) => (["p1", "p2"].includes(x.id) ? Object.assign({}, x, { pleine: true, date: "2026-12-23T09:00" }) : x));
  }
  return {
    params: Object.assign(d.params, f.params || {}),
    pleins: Array.isArray(f.pleins) ? f.pleins : d.pleins,
    releves: Array.isArray(f.releves) ? f.releves : []
  };
}

let etat = charger();

function charger() {
  try {
    const brut = localStorage.getItem(CLE);
    if (!brut) return structuredClone(DEFAUT);
    const d = JSON.parse(brut);
    return {
      params: Object.assign({}, DEFAUT.params, d.params || {}),
      reference: d.reference || null,
      releves: Array.isArray(d.releves) ? d.releves : [],
      appareils: (Array.isArray(d.appareils) ? d.appareils : []).map((a) => Object.assign(a, { h: (a.h || 0) * (a.j || 1), j: 1 })),
      fioul: fusionFioul(d.fioul)
    };
  } catch (e) {
    return structuredClone(DEFAUT);
  }
}
function sauver() {
  try { localStorage.setItem(CLE, JSON.stringify(etat)); }
  catch (e) { toast("Impossible d'enregistrer sur ce téléphone"); }
}

/* ------------------------------------------------------------------
   Outils
------------------------------------------------------------------- */
const $ = (id) => document.getElementById(id);
const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const nb = (v, d = 0) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const nbv = (v, d = 2) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d }).format(v);
const virgule = (v) => (v === null || v === undefined || v === "" ? "" : String(v).replace(".", ","));
const num = (el) => {
  const v = parseFloat(String(el.value).replace(",", "."));
  return Number.isFinite(v) ? v : null;
};
const JOUR = 86400000;
const MOIS_MOYEN = 30.4375;

function versDate(s) {
  if (!s) return null;
  return new Date(s.length <= 10 ? s + "T00:00" : s);
}
function fmtDate(s, heure = false) {
  const d = versDate(s);
  if (!d) return "";
  const o = { day: "2-digit", month: "2-digit", year: "numeric" };
  if (heure) Object.assign(o, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleString("fr-FR", o);
}
function maintenantLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
function ajouterMois(d, m) {
  const r = new Date(d);
  const jour = r.getDate();
  r.setMonth(r.getMonth() + m);
  if (r.getDate() < jour) r.setDate(0);
  return r;
}
const hphc = () => etat.params.option === "hphc";
const totalIndex = (o) => hphc() ? (Number(o.indexHP) || 0) + (Number(o.indexHC) || 0) : Number(o.index);

function msg(id, texte, type = "ok") {
  const el = $(id);
  el.textContent = texte;
  el.className = "msg " + type;
  if (type === "ok") setTimeout(() => { if (el.textContent === texte) el.textContent = ""; }, 3500);
}
let minuterieToast;
function toast(t, ms = 3000, auClic) {
  const el = $("toast");
  el.textContent = t;
  el.hidden = false;
  el.onclick = auClic || null;
  clearTimeout(minuterieToast);
  if (ms) minuterieToast = setTimeout(() => (el.hidden = true), ms);
}

/* ------------------------------------------------------------------
   Calcul
------------------------------------------------------------------- */
function cout(kwh, kwhHP, kwhHC, mois) {
  const p = etat.params;
  const tva = 1 + p.tva / 100;
  const energie = hphc() ? kwhHP * p.prixHP + kwhHC * p.prixHC : kwh * p.prix;
  const accise = kwh * p.accise;
  const abo = p.abo * mois;
  const cta = p.cta * mois;
  const ht = energie + accise + abo + cta;
  return { kwh, energie, accise, abo, cta, ht, tvaMontant: ht * (tva - 1), ttc: ht * tva };
}

function estimer() {
  const ref = etat.reference;
  if (!ref) return { erreur: "Pas encore de référence : renseigne la dernière facture (onglet Facture)." };
  const dRef = versDate(ref.date);
  const apres = etat.releves
    .filter((r) => versDate(r.date) > dRef)
    .sort((a, b) => versDate(a.date) - versDate(b.date));
  if (!apres.length) return { erreur: "Aucun relevé postérieur au " + fmtDate(ref.date) + "." };
  const dernier = apres[apres.length - 1];
  const dDer = versDate(dernier.date);

  const kwhHP = hphc() ? (dernier.indexHP - ref.indexHP) : 0;
  const kwhHC = hphc() ? (dernier.indexHC - ref.indexHC) : 0;
  const kwh = hphc() ? kwhHP + kwhHC : dernier.index - ref.index;
  if (kwh < 0) return { erreur: "Le dernier index est inférieur à celui de la facture : vérifie les valeurs." };

  const jours = (dDer - dRef) / JOUR;
  const mois = jours / MOIS_MOYEN;
  const avance = etat.params.avance;
  const actuel = cout(kwh, kwhHP, kwhHC, avance ? etat.params.periode : mois);

  const fin = ajouterMois(dRef, etat.params.periode);
  const joursPeriode = (fin - dRef) / JOUR;
  const parJour = jours > 0 ? kwh / jours : 0;
  const ratio = kwh > 0 ? kwhHP / kwh : 0;
  const kwhProj = parJour * joursPeriode;
  const proj = cout(kwhProj, kwhProj * ratio, kwhProj * (1 - ratio), avance ? etat.params.periode : joursPeriode / MOIS_MOYEN);

  return { dernier, kwh, kwhHP, kwhHC, jours, mois, actuel, fin, joursPeriode, parJour, kwhProj, proj, depasse: dDer > fin };
}

/* ------------------------------------------------------------------
   Affichage
------------------------------------------------------------------- */
function lignesDetail(c, kwh, mois) {
  const p = etat.params;
  return `
    <table class="detail">
      <tr><td>Énergie (${nb(kwh)} kWh)</td><td>${euro.format(c.energie)}</td></tr>
      <tr><td>Accise (${nb(p.accise, 5)} €/kWh)</td><td>${euro.format(c.accise)}</td></tr>
      <tr><td>Abonnement (${nb(mois, mois % 1 ? 2 : 0)} mois${p.avance ? ", d'avance" : ""})</td><td>${euro.format(c.abo)}</td></tr>
      ${p.cta ? `<tr><td>CTA</td><td>${euro.format(c.cta)}</td></tr>` : ""}
      <tr><td>Total HT</td><td>${euro.format(c.ht)}</td></tr>
      <tr><td>TVA ${nb(p.tva, 1)} %</td><td>${euro.format(c.tvaMontant)}</td></tr>
      <tr class="total"><td>Total TTC</td><td>${euro.format(c.ttc)}</td></tr>
    </table>`;
}

function tableauVF(c, titre) {
  const k = 1 + etat.params.tva / 100;
  const variable = c.energie + c.accise;
  const fixe = c.abo + c.cta;
  return `
    <table class="detail vf">
      <tr class="entete-vf"><td>${titre}</td><td>HT</td><td>TTC</td></tr>
      <tr><td>Coût variable<br><span class="d">énergie + accise</span></td><td>${euro.format(variable)}</td><td>${euro.format(variable * k)}</td></tr>
      <tr><td>Coût fixe<br><span class="d">abonnement + CTA</span></td><td>${euro.format(fixe)}</td><td>${euro.format(fixe * k)}</td></tr>
      <tr class="total"><td>Total facture</td><td>${euro.format(c.ht)}</td><td>${euro.format(c.ttc)}</td></tr>
      ${c.kwh > 0 ? `<tr><td>Coût variable unitaire<br><span class="d">par kWh</span></td><td>${nb(variable / c.kwh, 4)} €</td><td>${nb(variable * k / c.kwh, 4)} €</td></tr>` : ""}
    </table>`;
}

/* Coût d'un kWh supplémentaire (la partie fixe ne bouge pas) */
function coutUnitaire(tranche) {
  const p = etat.params;
  const prix = hphc() ? (tranche === "hc" ? p.prixHC : p.prixHP) : p.prix;
  const ht = prix + p.accise;
  return { prix, accise: p.accise, ht, ttc: ht * (1 + p.tva / 100) };
}
function coutAppareil(a) {
  const kwh = (a.w / 1000) * a.qte * a.h * a.j;
  const cu = coutUnitaire(a.tranche);
  return { kwh, ttc: kwh * cu.ttc, parHeure: (a.w / 1000) * a.qte * cu.ttc };
}

function afficherEstimation() {
  const e = estimer();
  const zone = $("estimation");
  if (e.erreur) { zone.innerHTML = `<p class="vide">${e.erreur}</p>`; return; }
  const k = 1 + etat.params.tva / 100;
  const cu = e.kwh > 0 ? (e.actuel.energie + e.actuel.accise) * k / e.kwh : coutUnitaire().ttc;
  const fixeTTC = (e.actuel.abo + e.actuel.cta) * k;
  const consoTTC = (e.actuel.energie + e.actuel.accise) * k;
  const joursRestants = Math.max(0, e.joursPeriode - e.jours);
  const kwhReste = Math.max(0, e.kwhProj - e.kwh);
  const resteTTC = Math.max(0, e.proj.ttc - e.actuel.ttc);
  const pct = Math.min(100, (e.jours / e.joursPeriode) * 100);
  const echeance = e.fin.toLocaleDateString("fr-FR");
  const nomMois = e.fin.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  zone.innerHTML = `
    <p class="sous" style="margin:0 0 6px">Facture de ${nomMois} · consommation du ${fmtDate(etat.reference.date)} au ${echeance}</p>
    <div class="avance"><span style="width:${pct}%"></span></div>
    <p class="sous" style="margin:4px 0 12px">${nb(e.jours, 1)} jours écoulés sur ${nb(e.joursPeriode)} · encore ${nb(joursRestants, 1)} jours</p>

    <div class="etape">
      <div class="sous" style="margin:0">Encours au ${fmtDate(e.dernier.date, true)}</div>
      <div class="montant">${euro.format(e.actuel.ttc)}</div>
      <table class="detail">
        <tr><td>Coût fixe${etat.params.avance ? " (déjà dû, facturé d'avance)" : ""}</td><td>${euro.format(fixeTTC)}</td></tr>
        <tr><td>Consommation : ${nb(e.kwh)} kWh × ${nb(cu, 4)} €</td><td>${euro.format(consoTTC)}</td></tr>
      </table>
    </div>

    <div class="etape">
      <div class="sous" style="margin:0">Reste à venir d'ici le ${echeance}</div>
      <div class="montant plus">+ ${euro.format(resteTTC)}</div>
      <p class="sous" style="margin:0">${nb(joursRestants, 1)} jours × ${nb(e.parJour, 1)} kWh/jour (rythme actuel) ≈ ${nb(kwhReste)} kWh</p>
    </div>

    <div class="bloc-proj">
      <div class="sous" style="margin:0">${e.depasse ? `Échéance du ${echeance} dépassée : enregistre la nouvelle facture comme référence.` : `Projection à l'échéance du ${echeance}`}</div>
      <div class="montant">${euro.format(e.proj.ttc)}</div>
      <div class="sous" style="margin:0 0 8px">≈ ${nb(e.kwhProj)} kWh sur ${nb(e.joursPeriode)} jours</div>
      ${tableauVF(e.proj, "Facture prévisionnelle")}
    </div>
    <details><summary>Détail de l'encours</summary>${lignesDetail(e.actuel, e.kwh, etat.params.avance ? etat.params.periode : e.mois)}</details>`;
}

function afficherHistorique() {
  const liste = $("listeReleves");
  const tri = [...etat.releves].sort((a, b) => versDate(b.date) - versDate(a.date));
  let html = "";
  tri.forEach((r) => {
    const val = hphc() ? `HP ${nb(r.indexHP)} · HC ${nb(r.indexHC)}` : nb(r.index) + " kWh";
    html += `<div class="releve"><div><div>${val}</div><div class="d">${fmtDate(r.date, true)}</div></div>
      <button data-suppr="${r.id}">Supprimer</button></div>`;
  });
  if (etat.reference) {
    const r = etat.reference;
    const val = hphc() ? `HP ${nb(r.indexHP)} · HC ${nb(r.indexHC)}` : nb(r.index) + " kWh";
    html += `<div class="releve ref"><div><div>${val}</div><div class="d">Facture du ${fmtDate(r.date)} (référence)</div></div></div>`;
  }
  liste.innerHTML = html || `<p class="vide">Aucun relevé pour l'instant.</p>`;
  dessinerGraphique();
}

function dessinerGraphique() {
  const pts = etat.releves.map((r) => ({ d: versDate(r.date), v: totalIndex(r) }));
  if (etat.reference) pts.push({ d: versDate(etat.reference.date), v: totalIndex(etat.reference) });
  pts.sort((a, b) => a.d - b.d);
  const barres = [];
  for (let i = 1; i < pts.length; i++) {
    const j = (pts[i].d - pts[i - 1].d) / JOUR;
    const k = pts[i].v - pts[i - 1].v;
    if (j >= 0.25 && k >= 0 && Number.isFinite(k)) barres.push({ d: pts[i].d, v: k / j });
  }
  const zone = $("graphique");
  const derniers = barres.slice(-12);
  if (!derniers.length) { zone.innerHTML = `<p class="vide">Au moins deux relevés sont nécessaires.</p>`; return; }
  const W = 340, H = 170, bas = 22, haut = 16;
  const max = Math.max(...derniers.map((b) => b.v)) || 1;
  const larg = W / derniers.length;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="kWh par jour">`;
  derniers.forEach((b, i) => {
    const h = (b.v / max) * (H - bas - haut);
    const x = i * larg + larg * 0.15;
    const w = larg * 0.7;
    const y = H - bas - h;
    svg += `<rect class="barre" x="${x}" y="${y}" width="${w}" height="${h}" rx="3"></rect>`;
    svg += `<text x="${x + w / 2}" y="${y - 4}" text-anchor="middle">${nb(b.v, b.v < 10 ? 1 : 0)}</text>`;
    svg += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${b.d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</text>`;
  });
  zone.innerHTML = svg + "</svg>";
}

function remplirFormulaires() {
  const p = etat.params;
  $("pOption").value = p.option;
  $("pPrix").value = p.prix; $("pPrixHP").value = p.prixHP; $("pPrixHC").value = p.prixHC;
  $("pAccise").value = p.accise; $("pAbo").value = p.abo; $("pCta").value = p.cta;
  $("pTva").value = p.tva; $("pPeriode").value = p.periode; $("pAvance").checked = !!p.avance; $("pKva").value = p.kva;
  const r = etat.reference;
  if (r) {
    $("refDate").value = r.date || "";
    $("refIndex").value = r.index ?? ""; $("refIndexHP").value = r.indexHP ?? ""; $("refIndexHC").value = r.indexHC ?? "";
  }
  basculerOption();
}

function basculerOption() {
  const h = $("pOption").value === "hphc";
  $("pBaseBloc").hidden = h; $("pHPHCBloc").hidden = !h;
  const enr = hphc();
  $("saisieBase").hidden = enr; $("saisieHPHC").hidden = !enr;
  $("refBase").hidden = enr; $("refHPHC").hidden = !enr;
}

/* ------------------------------------------------------------------
   Simulation d'appareils
------------------------------------------------------------------- */
function afficherCoutUnitaire() {
  const p = etat.params;
  const ligne = (t, titre) => {
    const c = coutUnitaire(t);
    return `${titre ? `<h3 style="margin:8px 0 4px;font-size:15px">${titre}</h3>` : ""}
      <div class="cu">${nb(c.ttc, 4)} € <span style="font-size:15px">TTC/kWh</span></div>
      <table class="detail">
        <tr><td>Énergie</td><td>${nb(c.prix, 4)} € HT</td></tr>
        <tr><td>Accise</td><td>${nb(c.accise, 5)} € HT</td></tr>
        <tr><td>Coût variable HT</td><td>${nb(c.ht, 5)} €</td></tr>
        <tr><td>TVA ${nb(p.tva, 1)} %</td><td>${nb(c.ttc - c.ht, 5)} €</td></tr>
        <tr class="total"><td>Coût variable TTC</td><td>${nb(c.ttc, 5)} €</td></tr>
      </table>`;
  };
  $("coutUnitaire").innerHTML = (hphc() ? ligne("hp", "Heures pleines") + ligne("hc", "Heures creuses") : ligne("base"))
    + `<p class="aide" style="margin:10px 0 0">Ce que coûte chaque kWh en plus. L'abonnement et la CTA ne changent pas, quelle que soit la consommation.</p>`;
  $("sHCBloc").hidden = !hphc();
}

function ajouterAppareil() {
  const w = num($("sW"));
  if (!w || w <= 0) return msg("msgSimu", "Saisis la puissance de l'appareil.", "erreur");
  const a = {
    id: Date.now().toString(36),
    nom: $("sNom").value.trim() || `Appareil ${nbv(w)} W`,
    w, qte: Math.max(1, Math.round(num($("sQte")) || 1)), h: 0, j: 1,
    tranche: hphc() ? $("sTranche").value : "base",
    actif: true
  };
  etat.appareils.push(a);
  sauver();
  $("sNom").value = ""; $("sW").value = ""; $("sQte").value = 1;
  afficherAppareils();
  msg("msgSimu", "Ajouté : saisis sa durée dans la liste.");
  const champ = document.querySelector(`.appareil[data-id="${a.id}"] input[data-champ="h"]`);
  if (champ) { champ.scrollIntoView({ behavior: "smooth", block: "center" }); }
}
function afficherAppareils() {
  const zone = $("listeAppareils");
  if (!etat.appareils.length) {
    zone.innerHTML = `<p class="vide">Aucun appareil. Ajoute-les une fois avec le formulaire ci-dessus, puis change simplement les heures ici.</p>`;
    $("blocTotal").hidden = true; $("blocCommun").hidden = true;
    return;
  }
  let html = "";
  for (const a of etat.appareils) {
    if (a.actif === undefined) a.actif = true;
    html += `<div class="appareil${a.actif ? "" : " inactif"}" data-id="${a.id}">
      <input type="checkbox" class="chk" data-champ="actif" ${a.actif ? "checked" : ""} aria-label="Inclure">
      <div class="infos">
        <div class="nom">${a.nom.replace(/</g, "&lt;")}</div>
        <div class="saisies">
          <input type="text" inputmode="decimal" step="any" data-champ="w" value="${a.w}"> W${a.qte > 1 ? " × " + a.qte : ""}
          <input type="text" inputmode="decimal" step="any" data-champ="h" value="${a.h || ""}" placeholder="0"> h
        </div>
        <div class="d"><span class="kwh"></span>${a.tranche && a.tranche !== "base" ? " · " + a.tranche.toUpperCase() : ""}</div>
      </div>
      <div class="droite"><span class="prix"></span><button data-suppr-app="${a.id}" aria-label="Supprimer">✕</button></div>
    </div>`;
  }
  zone.innerHTML = html;
  $("blocTotal").hidden = false; $("blocCommun").hidden = false;
  etat.appareils.forEach((a) => majLigneAppareil(a.id));
  majTotalAppareils();
}
function majLigneAppareil(id) {
  const a = etat.appareils.find((x) => x.id === id);
  const ligne = document.querySelector(`.appareil[data-id="${id}"]`);
  if (!a || !ligne) return;
  const c = coutAppareil(a);
  ligne.querySelector(".kwh").textContent = nbv(c.kwh) + " kWh";
  ligne.querySelector(".prix").textContent = euro.format(c.ttc);
  ligne.classList.toggle("inactif", !a.actif);
}
function majTotalAppareils() {
  const actifs = etat.appareils.filter((a) => a.actif !== false);
  let ttc = 0, kwh = 0, w = 0;
  for (const a of actifs) { const c = coutAppareil(a); ttc += c.ttc; kwh += c.kwh; w += a.w * a.qte; }
  const parHeure = actifs.reduce((t, a) => t + coutAppareil(a).parHeure, 0);
  const kva = etat.params.kva || 0;
  $("blocTotal").innerHTML = `
    <div class="sous" style="margin:0">Montant total · ${actifs.length} appareil${actifs.length > 1 ? "s" : ""} coché${actifs.length > 1 ? "s" : ""} · ${nbv(kwh)} kWh</div>
    <div class="montant">${euro.format(ttc)} <span style="font-size:15px">TTC</span></div>
    <div class="sous" style="margin:0">Tous ensemble : ${nbv(w / 1000, 2)} kW, soit ${euro.format(parHeure)} par heure</div>
    ${kva && w > kva * 1000 ? `<p class="msg erreur" style="margin:6px 0 0">⚠️ ${nbv(w / 1000, 2)} kW dépasse ta puissance souscrite de ${nbv(kva)} kVA : risque de disjonction si tout fonctionne en même temps (sans compter le reste de la maison).</p>` : ""}`;
}

function toutAfficher() { afficherEstimation(); afficherHistorique(); afficherCoutUnitaire(); afficherAppareils(); }

/* ------------------------------------------------------------------
   Actions
------------------------------------------------------------------- */
function enregistrerReleve() {
  const date = $("rDate").value || maintenantLocal();
  const r = { id: Date.now().toString(36), date };
  if (hphc()) {
    r.indexHP = num($("rIndexHP")); r.indexHC = num($("rIndexHC"));
    if (r.indexHP === null || r.indexHC === null) return msg("msgReleve", "Saisis les deux index.", "erreur");
  } else {
    r.index = num($("rIndex"));
    if (r.index === null) return msg("msgReleve", "Saisis l'index du compteur.", "erreur");
  }
  const ref = etat.reference;
  if (ref && versDate(date) > versDate(ref.date) && totalIndex(r) < totalIndex(ref)) {
    return msg("msgReleve", "Index plus petit que celui de la facture : vérifie la saisie.", "erreur");
  }
  etat.releves.push(r);
  sauver();
  $("rIndex").value = ""; $("rIndexHP").value = ""; $("rIndexHC").value = "";
  $("rDate").value = maintenantLocal();
  msg("msgReleve", "Relevé enregistré.");
  toutAfficher();
  $("carteEstimation").scrollIntoView({ behavior: "smooth", block: "start" });
}

function enregistrerReference() {
  const date = $("refDate").value;
  if (!date) return msg("msgRef", "Indique la date du relevé facturé.", "erreur");
  const r = { date };
  if (hphc()) {
    r.indexHP = num($("refIndexHP")); r.indexHC = num($("refIndexHC"));
    if (r.indexHP === null || r.indexHC === null) return msg("msgRef", "Indique les deux index.", "erreur");
  } else {
    r.index = num($("refIndex"));
    if (r.index === null) return msg("msgRef", "Indique l'index facturé.", "erreur");
  }
  etat.reference = r;
  sauver();
  msg("msgRef", "Référence enregistrée.");
  toutAfficher();
}

function enregistrerParams() {
  const champs = { kva: "pKva", prix: "pPrix", prixHP: "pPrixHP", prixHC: "pPrixHC", accise: "pAccise", abo: "pAbo", cta: "pCta", tva: "pTva", periode: "pPeriode" };
  const p = { option: $("pOption").value, avance: $("pAvance").checked };
  for (const [k, id] of Object.entries(champs)) {
    const v = num($(id));
    if (v === null || v < 0) return msg("msgParams", "Valeur invalide : " + $(id).parentElement.firstChild.textContent.trim(), "erreur");
    p[k] = v;
  }
  p.periode = Math.min(12, Math.max(1, Math.round(p.periode)));
  etat.params = p;
  sauver();
  basculerOption();
  msg("msgParams", "Tarifs enregistrés.");
  toutAfficher();
}

function caler() {
  const total = num($("cTotal")), kwh = num($("cKwh")), mois = num($("cMois"));
  if (!total || !kwh || !mois) return msg("msgCaler", "Renseigne les trois champs.", "erreur");
  const p = etat.params;
  const prix = num($("pOption").value === "hphc" ? $("pPrixHP") : $("pPrix")) ?? p.prix;
  const accise = num($("pAccise")) ?? p.accise;
  const tva = num($("pTva")) ?? p.tva;
  const fixeHT = (total / (1 + tva / 100) - kwh * (prix + accise)) / mois;
  if (fixeHT < 0) return msg("msgCaler", "Résultat négatif : les prix au kWh semblent trop élevés pour cette facture.", "erreur");
  $("pAbo").value = fixeHT.toFixed(2);
  $("pCta").value = 0;
  $("pPeriode").value = Math.round(mois);
  $("pAvance").checked = false;
  msg("msgCaler", `Part fixe : ${nb(fixeHT, 2)} € HT/mois (abonnement + CTA). Touche « Enregistrer les tarifs » pour valider.`, "ok");
  $("pAbo").scrollIntoView({ behavior: "smooth", block: "center" });
}

function exporter() {
  const blob = new Blob([JSON.stringify(etat, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "conso-elec-" + new Date().toISOString().slice(0, 10) + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importer(f) {
  const lecteur = new FileReader();
  lecteur.onload = () => {
    try {
      const d = JSON.parse(lecteur.result);
      if (!d.params || !Array.isArray(d.releves)) throw new Error();
      etat = { params: Object.assign({}, DEFAUT.params, d.params), reference: d.reference || null, releves: d.releves, appareils: Array.isArray(d.appareils) ? d.appareils : [], fioul: fusionFioul(d.fioul) };
      sauver(); remplirFormulaires(); toutAfficher(); fRemplir(); fToutAfficher();
      toast("Données importées");
    } catch (e) { toast("Fichier non reconnu"); }
  };
  lecteur.readAsText(f);
}

/* ------------------------------------------------------------------
   Scan de facture : OCR (photo) ou lecture du texte (PDF)
------------------------------------------------------------------- */
const URL_TESSERACT = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const URL_PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const URL_PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const scriptsCharges = {};
function chargerScript(src) {
  if (!scriptsCharges[src]) {
    scriptsCharges[src] = new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.src = src; s.onload = ok;
      s.onerror = () => { delete scriptsCharges[src]; ko(new Error("Téléchargement impossible (connexion ?)")); };
      document.head.appendChild(s);
    });
  }
  return scriptsCharges[src];
}

function progression(p, texte) {
  $("progressionScan").hidden = false;
  $("barreScan").style.width = Math.round(p * 100) + "%";
  $("txtScan").textContent = texte;
}

async function imageVersCanvas(source) {
  const img = await createImageBitmap(source);
  const max = 2400;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const ctx = c.getContext("2d");
  ctx.filter = "grayscale(1) contrast(1.35)";
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

async function ocr(canvas) {
  progression(0.05, "Chargement de la reconnaissance de texte…");
  await chargerScript(URL_TESSERACT);
  const res = await Tesseract.recognize(canvas, "fra", {
    logger: (m) => {
      if (m.status === "recognizing text") progression(0.2 + m.progress * 0.8, "Lecture de la facture… " + Math.round(m.progress * 100) + " %");
      else progression(0.1, "Préparation (" + m.status + ")…");
    }
  });
  return res.data.text;
}

async function lirePdf(fichier) {
  progression(0.05, "Ouverture du PDF…");
  await chargerScript(URL_PDFJS);
  pdfjsLib.GlobalWorkerOptions.workerSrc = URL_PDFJS_WORKER;
  const doc = await pdfjsLib.getDocument({ data: await fichier.arrayBuffer() }).promise;
  let texte = "";
  const nPages = Math.min(doc.numPages, 4);
  for (let i = 1; i <= nPages; i++) {
    progression(0.1 + 0.6 * i / nPages, `Lecture de la page ${i}/${nPages}…`);
    const page = await doc.getPage(i);
    const contenu = await page.getTextContent();
    const items = contenu.items.filter((it) => it.str.trim()).map((it) => ({ s: it.str, x: it.transform[4], y: it.transform[5] }));
    items.sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
    let ligneY = null, ligne = [];
    for (const it of items) {
      if (ligneY !== null && Math.abs(it.y - ligneY) > 3) { texte += ligne.join(" ") + "\n"; ligne = []; }
      ligneY = it.y; ligne.push(it.s);
    }
    if (ligne.length) texte += ligne.join(" ") + "\n";
  }
  if (texte.replace(/\s/g, "").length < 80) {
    // PDF scanné : on passe la 1re page en OCR
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 2.5 });
    const c = document.createElement("canvas");
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
    texte = await ocr(c);
  }
  return texte;
}

async function scanner(fichier) {
  $("resultatScan").innerHTML = "";
  try {
    const texte = fichier.type === "application/pdf" || /\.pdf$/i.test(fichier.name)
      ? await lirePdf(fichier)
      : await ocr(await imageVersCanvas(fichier));
    progression(1, "Analyse terminée.");
    afficherResultatScan(analyserTexte(texte), texte);
  } catch (e) {
    progression(0, "");
    $("resultatScan").innerHTML = `<p class="msg erreur">Échec du scan : ${e.message || e}. Tu peux saisir les valeurs à la main.</p>`;
  } finally {
    setTimeout(() => ($("progressionScan").hidden = true), 1200);
  }
}

/* Repérage des valeurs dans le texte de la facture */
function analyserTexte(texteBrut) {
  const lignes = texteBrut.split(/\n+/).map((l) => ({
    brut: l,
    n: l.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  }));
  const reDate = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/g;
  const nombres = (s) => {
    const sansDates = s.replace(reDate, " ");
    return [...sansDates.matchAll(/(?<![\d.,])\d+(?:[.,]\d+)?/g)].map((m) => {
      const t = m[0];
      const dec = (t.split(/[.,]/)[1] || "").length;
      return { v: parseFloat(t.replace(",", ".")), dec };
    });
  };
  const dates = (s) => [...s.matchAll(reDate)].map((m) => {
    let a = +m[3]; if (a < 100) a += 2000;
    const d = new Date(a, +m[2] - 1, +m[1]);
    return d.getMonth() === +m[2] - 1 ? d : null;
  }).filter(Boolean);
  const a = (n, ...mots) => mots.some((m) => n.includes(m));
  const r = {};
  const garder = (cle, v) => { if (v !== undefined && v !== null && r[cle] === undefined) r[cle] = v; };

  const indexBase = [], indexHP = [], indexHC = [], datesIndex = [], toutesDates = [];
  let section = "";
  for (const { n } of lignes) {
    const ns = nombres(n);
    const ds = dates(n);
    toutesDates.push(...ds);
    const hc = /\bhc\b|heures? creuses?/.test(n);
    const hp = /\bhp\b|heures? pleines?/.test(n);

    // Sections du détail de facture (EDF : Abonnement / Consommation / Taxes)
    if (/^\s*abonnement/.test(n)) section = "abo";
    else if (/^\s*consommation/.test(n)) section = "conso";
    else if (/taxes et contributions|^\s*total/.test(n)) section = "";
    const periodeLigne = /\bdu\b.*\bau\b/.test(n) && ds.length >= 2;

    if (section === "abo" && periodeLigne) {
      const c = ns.filter((x) => x.v >= 3 && x.v <= 80 && x.dec === 2).sort((p, q) => p.v - q.v);
      if (c.length) garder("abo", c[0].v);
      const mois = Math.round((ds[1] - ds[0]) / JOUR / MOIS_MOYEN);
      if (mois >= 1 && mois <= 12) garder("periode", mois);
    }
    if (section === "conso" && periodeLigne) {
      const ent = ns.filter((x) => x.dec === 0 && x.v >= 100 && x.v <= 999999).map((x) => x.v);
      const prixC = ns.filter((x) => x.v >= 0.05 && x.v <= 0.6 && x.dec >= 4);
      if (ent.length >= 2) {
        const fin = Math.max(...ent);
        (hc ? indexHC : hp ? indexHP : indexBase).unshift(fin);
        garder(hc ? "dateHC" : hp ? "dateHP" : "dateConso", ds[ds.length - 1]);
        const debut = ent.find((v) => ent.includes(fin - v) && v !== fin);
        if (debut !== undefined && !hc && !hp) garder("kwh", fin - debut);
      }
      if (prixC.length) garder(hc ? "prixHC" : hp ? "prixHP" : "prix", prixC[0].v);
    }

    if (a(n, "accise", "cspe", "ticfe", "taxe interieure")) {
      const c = ns.filter((x) => x.v >= 0.005 && x.v <= 0.08 && x.dec >= 4);
      if (c.length) garder("accise", c[0].v);
    } else if (a(n, "kwh") && !a(n, "taxe", "contribution", "tva")) {
      const c = ns.filter((x) => x.v >= 0.05 && x.v <= 0.6 && x.dec >= 4);
      if (c.length) {
        if (hc) garder("prixHC", c[0].v);
        else if (hp) garder("prixHP", c[0].v);
        else garder("prix", c[0].v);
      }
    }
    if (a(n, "abonnement") && !a(n, "total", "acheminement")) {
      const c = ns.filter((x) => x.v >= 3 && x.v <= 80 && x.dec === 2).sort((p, q) => p.v - q.v);
      if (c.length) garder("abo", c[0].v);
    }
    if (/\bcta\b|contribution tarifaire/.test(n)) {
      const c = ns.filter((x) => x.v >= 0.2 && x.v <= 20 && x.dec === 2).sort((p, q) => p.v - q.v);
      if (c.length) garder("cta", c[0].v);
    }
    if (/\btva\b/.test(n)) {
      if (ns.some((x) => x.v === 20)) garder("tva", 20);
    }
    if (a(n, "index", "releve")) {
      const ent = ns.filter((x) => x.dec === 0 && x.v >= 100 && x.v <= 999999).map((x) => x.v);
      if (ent.length) {
        (hc ? indexHC : hp ? indexHP : indexBase).push(...ent);
        datesIndex.push(...dates(n));
      }
    }
    if (a(n, "total", "montant", "a payer") && a(n, "ttc", "a payer", "total")) {
      const c = ns.filter((x) => x.dec === 2 && x.v >= 5 && x.v <= 5000).sort((p, q) => q.v - p.v);
      if (c.length && a(n, "ttc", "a payer")) garder("total", c[0].v);
    }
    if (a(n, "consommation") && a(n, "kwh")) {
      const c = ns.filter((x) => x.dec === 0 && x.v >= 1 && x.v <= 30000).sort((p, q) => q.v - p.v);
      if (c.length) garder("kwh", c[0].v);
    }
  }
  const versIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dateArrete = r.dateConso || r.dateHP || r.dateHC;
  delete r.dateConso; delete r.dateHP; delete r.dateHC;
  if (indexBase.length) r.refIndex = r.refIndex ?? (dateArrete ? indexBase[0] : Math.max(...indexBase));
  if (indexHP.length) r.refIndexHP = dateArrete ? indexHP[0] : Math.max(...indexHP);
  if (indexHC.length) r.refIndexHC = dateArrete ? indexHC[0] : Math.max(...indexHC);
  // La CTA porte sur la période d'abonnement facturée : on la ramène au mois
  if (r.cta !== undefined && r.periode > 1) r.cta = Math.round((r.cta / r.periode) * 100) / 100;
  const aujourdhui = new Date();
  const choixDates = (datesIndex.length ? datesIndex : toutesDates).filter((d) => d <= aujourdhui);
  if (dateArrete) r.refDate = versIso(dateArrete);
  else if (choixDates.length) {
    const d = new Date(Math.max(...choixDates));
    r.refDate = versIso(d);
  }
  return r;
}

const CHAMPS_SCAN = [
  ["prix", "Prix énergie (€ HT/kWh)", "number", "pPrix"],
  ["prixHP", "Prix heures pleines (€ HT/kWh)", "number", "pPrixHP"],
  ["prixHC", "Prix heures creuses (€ HT/kWh)", "number", "pPrixHC"],
  ["accise", "Accise (€ HT/kWh)", "number", "pAccise"],
  ["abo", "Abonnement (€ HT/mois)", "number", "pAbo"],
  ["cta", "CTA (€ HT/mois)", "number", "pCta"],
  ["tva", "TVA (%)", "number", "pTva"],
  ["periode", "Période de facturation (mois)", "number", "pPeriode"],
  ["refDate", "Date d'arrêté (relevé fin)", "date", "refDate"],
  ["refIndex", "Index facturé (kWh)", "number", "refIndex"],
  ["refIndexHP", "Index HP facturé", "number", "refIndexHP"],
  ["refIndexHC", "Index HC facturé", "number", "refIndexHC"],
  ["total", "Total facture (€ TTC)", "number", "cTotal"],
  ["kwh", "Consommation facturée (kWh)", "number", "cKwh"]
];

function afficherResultatScan(r, texte) {
  const trouves = CHAMPS_SCAN.filter(([k]) => r[k] !== undefined);
  const manquants = CHAMPS_SCAN.filter(([k]) => r[k] === undefined && !(hphc() ? ["prix", "refIndex"] : ["prixHP", "prixHC", "refIndexHP", "refIndexHC"]).includes(k));
  let html = "";
  if (!trouves.length) {
    html = `<p class="msg erreur">Aucune valeur reconnue. Essaie une photo plus nette, bien à plat, ou le PDF.</p>`;
  } else {
    html = `<h2 style="margin-top:16px">Valeurs trouvées</h2>`;
    for (const [k, lib, type] of trouves) {
      html += `<div class="champ-scan"><input type="checkbox" checked data-cle="${k}">
        <label>${lib}<input type="${type}" inputmode="decimal" step="any" id="scan_${k}" value="${r[k]}"></label></div>`;
    }
    html += `<button id="btnAppliquer" class="principal">Appliquer les valeurs cochées</button>`;
  }
  if (manquants.length) html += `<p class="aide" style="margin-top:12px">Non trouvé : ${manquants.map((c) => c[1]).join(", ")}.</p>`;
  html += `<details class="texte-brut"><summary>Texte lu sur la facture</summary><pre></pre></details>`;
  $("resultatScan").innerHTML = html;
  $("resultatScan").querySelector("pre").textContent = texte;
  const b = $("btnAppliquer");
  if (b) b.onclick = appliquerScan;
}

function appliquerScan() {
  let nParams = 0, nRef = 0;
  for (const [k, , , cible] of CHAMPS_SCAN) {
    const coche = document.querySelector(`#resultatScan input[data-cle="${k}"]`);
    if (!coche || !coche.checked) continue;
    $(cible).value = $("scan_" + k).value;
    if (cible.startsWith("ref")) nRef++; else if (cible.startsWith("p")) nParams++;
  }
  if (nParams) enregistrerParams();
  if (nRef && $("refDate").value) enregistrerReference();
  toast(nRef && !$("refDate").value ? "Indique la date du relevé puis enregistre la référence" : "Valeurs appliquées", 3500);
}

/* ------------------------------------------------------------------
   Navigation et événements
------------------------------------------------------------------- */
document.querySelectorAll(".onglet").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".onglet").forEach((x) => x.classList.toggle("actif", x === b));
  document.querySelectorAll(".panneau").forEach((p) => p.classList.toggle("actif", p.id === "tab-" + b.dataset.tab));
  window.scrollTo(0, 0);
}));

$("btnEnregistrer").addEventListener("click", enregistrerReleve);
$("btnRef").addEventListener("click", enregistrerReference);
$("btnParams").addEventListener("click", enregistrerParams);
$("btnCaler").addEventListener("click", caler);
$("pOption").addEventListener("change", () => {
  $("pBaseBloc").hidden = $("pOption").value === "hphc";
  $("pHPHCBloc").hidden = $("pOption").value !== "hphc";
});
$("btnExport").addEventListener("click", exporter);
$("btnAjoutAppareil").addEventListener("click", ajouterAppareil);
$("listeAppareils").addEventListener("click", (e) => {
  const id = e.target.dataset.supprApp;
  if (!id) return;
  const a = etat.appareils.find((x) => x.id === id);
  const pos = etat.appareils.indexOf(a);
  etat.appareils = etat.appareils.filter((x) => x.id !== id);
  sauver(); afficherAppareils();
  toast("Appareil supprimé — toucher pour annuler", 5000, () => {
    etat.appareils.splice(pos, 0, a); sauver(); afficherAppareils(); $("toast").hidden = true;
  });
});
$("listeAppareils").addEventListener("input", (e) => {
  const champ = e.target.dataset.champ;
  const ligne = e.target.closest(".appareil");
  if (!champ || !ligne) return;
  const a = etat.appareils.find((x) => x.id === ligne.dataset.id);
  if (champ === "actif") a.actif = e.target.checked;
  else {
    const v = num(e.target);
    if (v === null || v < 0) return;
    a[champ] = v;
  }
  sauver(); majLigneAppareil(a.id); majTotalAppareils();
});
$("btnCommun").addEventListener("click", () => {
  const h = num($("hCommun"));
  if (h === null || h < 0) return toast("Saisis un nombre d'heures");
  etat.appareils.forEach((a) => { if (a.actif !== false) { a.h = h; a.j = 1; } });
  sauver(); afficherAppareils();
});
$("btnRaz").addEventListener("click", () => {
  const avant = etat.appareils.map((a) => a.h);
  etat.appareils.forEach((a) => (a.h = 0));
  sauver(); afficherAppareils();
  toast("Durées remises à zéro — toucher pour annuler", 5000, () => {
    etat.appareils.forEach((a, i) => (a.h = avant[i])); sauver(); afficherAppareils(); $("toast").hidden = true;
  });
});
$("btnToutCocher").addEventListener("click", () => {
  const tous = etat.appareils.every((a) => a.actif !== false);
  etat.appareils.forEach((a) => (a.actif = !tous));
  sauver(); afficherAppareils();
});
$("fichierImport").addEventListener("change", (e) => { if (e.target.files[0]) importer(e.target.files[0]); e.target.value = ""; });
["fichierPhoto", "fichierDoc"].forEach((id) => $(id).addEventListener("change", (e) => {
  if (e.target.files[0]) scanner(e.target.files[0]);
  e.target.value = "";
}));
$("listeReleves").addEventListener("click", (e) => {
  const id = e.target.dataset.suppr;
  if (!id) return;
  const r = etat.releves.find((x) => x.id === id);
  etat.releves = etat.releves.filter((x) => x.id !== id);
  sauver(); toutAfficher();
  toast("Relevé supprimé — toucher pour annuler", 5000, () => {
    etat.releves.push(r); sauver(); toutAfficher(); $("toast").hidden = true;
  });
});

$("version").textContent = "v" + APP_VERSION;
$("rDate").value = maintenantLocal();
remplirFormulaires();
toutAfficher();

/* ------------------------------------------------------------------
   FIOUL : cuve, lectures de jauge, consommation, réapprovisionnement
------------------------------------------------------------------- */
const F = () => etat.fioul;

// Part du volume selon la hauteur relative x (0 à 1)
function fractionVolume(x, forme) {
  x = Math.min(1, Math.max(0, x));
  if (forme === "cyl") {             // cylindre couché : segment de cercle
    const u = 1 - 2 * x;
    return (Math.acos(u) - u * Math.sqrt(1 - u * u)) / Math.PI;
  }
  return x;                          // parois droites (rectangulaire ou cylindre debout)
}
function fVolume(h) {
  const p = F().params;
  if (p.unite === "litres") return h * (p.mult || 1);
  if (p.forme === "cyl") return p.capacite * fractionVolume(h / p.hPlein, p.forme);
  // parois droites : volume ancré sur la cuve pleine, pente = litres par cm (étalonnée aux livraisons)
  return Math.max(0, p.capacite - fLpc() * (p.hPlein - h));
}
function fLpc() {
  const p = F().params;
  return p.lpc > 0 ? p.lpc : p.capacite / p.hPlein;
}
// Étalonnage : litres livrés ÷ hausse de la jauge, cumulé sur toutes les livraisons mesurées
function fEtalonner(litres, hAvant, hApres, date) {
  const p = F().params;
  if (p.unite === "litres" || p.forme === "cyl") return { ok: false, raison: "forme" };
  const dh = hApres - hAvant;
  if (!(litres > 0) || !(dh >= 5)) return { ok: false, raison: "ecart" };
  const lpc = litres / dh;
  if (lpc < 3 || lpc > 40) return { ok: false, raison: "incoherent", lpc };
  const avant = fLpc();
  p.etalonnages = (p.etalonnages || []).concat([{ date, litres, hAvant, hApres, lpc }]);
  const L = p.etalonnages.reduce((t, e) => t + e.litres, 0), H = p.etalonnages.reduce((t, e) => t + (e.hApres - e.hAvant), 0);
  p.lpc = L / H;
  return { ok: true, lpc, moyenne: p.lpc, avant };
}
function fPrixLitre() {
  const plein = fDernierPlein();
  if (plein && plein.litres && plein.montant) return plein.montant / plein.litres;
  return F().params.prix || null;
}
function fDernierPlein() {
  return [...F().pleins].sort((a, b) => versDate(b.date) - versDate(a.date))[0] || null;
}
function fEstimer() {
  const p = F().params;
  const plein = fDernierPlein();
  if (!plein) return { erreur: "Enregistre ta dernière livraison (onglet Cuve & plein)." };
  const dPlein = versDate(plein.date);
  const apres = F().releves.filter((r) => versDate(r.date) > dPlein).sort((a, b) => versDate(a.date) - versDate(b.date));
  if (!apres.length) return { plein, sansLecture: true };
  const der = apres[apres.length - 1];
  const vNow = fVolume(der.h);
  // Niveau juste après la livraison : lu, cuve pleine, ou reconstitué depuis la 1re lecture
  let vRef, refEstimee = false;
  if (plein.hApres != null) vRef = fVolume(plein.hApres);
  else if (plein.pleine) vRef = p.capacite;
  else {
    const prem = apres[0];
    const jAvant = (versDate(prem.date) - dPlein) / JOUR;
    const premieres = apres.length >= 2 ? (fVolume(apres[0].h) - vNow) / ((versDate(der.date) - versDate(prem.date)) / JOUR || 1) : 0;
    const rythme = apres.length >= 2 && premieres > 0 && (versDate(der.date) - versDate(prem.date)) / JOUR >= 1.5 ? premieres : (p.estime || 0);
    vRef = fVolume(prem.h) + rythme * jAvant;
    refEstimee = true;
  }
  const conso = Math.max(0, vRef - vNow);
  const jours = (versDate(der.date) - dPlein) / JOUR;
  const jMesure = apres.length >= 2 ? (versDate(der.date) - versDate(apres[0].date)) / JOUR : 0;
  const mesure = !refEstimee ? jours >= 1.5 && conso > 0 : jMesure >= 1.5 && fVolume(apres[0].h) > vNow;
  const parJour = mesure ? (refEstimee ? (fVolume(apres[0].h) - vNow) / jMesure : conso / jours) : (p.estime || 0);
  const prix = fPrixLitre();
  const paliers = (p.paliers || []).filter((x) => x > 0).sort((a, b) => a - b).map((litres) => {
    const reste = litres - conso;
    const date = reste <= 0 ? null : (parJour > 0 ? new Date(versDate(der.date).getTime() + (reste / parJour) * JOUR) : undefined);
    return { litres, date, montant: prix ? litres * prix : null, depasse: reste <= 0 };
  });
  return { plein, der, vRef, refEstimee, vNow, conso, jours, parJour, mesure, prix, paliers };
}

function fAfficherResume() {
  const p = F().params;
  const e = fEstimer();
  const z = $("fResume");
  if (e.erreur) { z.innerHTML = `<p class="vide">${e.erreur}</p>`; return; }
  if (e.sansLecture) { z.innerHTML = `<p class="vide">Livraison du ${fmtDate(e.plein.date)} enregistrée. Fais une lecture de la jauge pour voir le niveau.</p>`; return; }
  const pct = (e.vNow / p.capacite) * 100;
  const prix = e.prix;
  const d = (x) => x.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  let html = `
    <div class="cuve-visu">
      <div class="cuve"><span style="height:${Math.min(100, pct)}%"></span><b>${nb(pct)} %</b></div>
      <div style="flex:1">
        <div class="sous" style="margin:0">Consommé depuis la livraison du ${fmtDate(e.plein.date)}</div>
        <div class="montant" style="margin:0 0 6px">${nb(e.conso)} L${e.refEstimee ? "<small style='font-size:14px'> ≈</small>" : ""}</div>
        <div class="sous" style="margin:0">Reste dans la cuve</div>
        <div style="font-size:22px;font-weight:700">${nb(e.vNow)} L</div>
      </div>
    </div>
    <table class="detail">
      <tr><td>Rythme ${e.mesure ? "mesuré" : "estimé (réglage)"}</td><td>${nbv(e.parJour, 1)} L/jour</td></tr>
      <tr><td>Prix du litre</td><td>${prix ? nbv(prix, 3) + " € TTC" : `<a href="#" id="lienPrix">à renseigner ›</a>`}</td></tr>
      ${prix ? `<tr><td>Fioul consommé depuis la livraison</td><td>${euro.format(e.conso * prix)}</td></tr>
      <tr><td>Coût du chauffage</td><td>${euro.format(e.parJour * prix)}/j · ${euro.format(e.parJour * prix * 30)}/mois</td></tr>` : ""}
      <tr><td>Dernière lecture</td><td>jauge ${nbv(e.der.h, 1)} · ${fmtDate(e.der.date, true)}</td></tr>
    </table>
    <div class="bloc-proj" style="margin-top:12px">
      <div class="sous" style="margin:0">Si tu fais livrer maintenant</div>
      <div class="montant">${prix ? euro.format(e.conso * prix) : nb(e.conso) + " L"}</div>
      <div class="sous" style="margin:0">${prix ? nb(e.conso) + " L " : ""}pour revenir au niveau de la dernière livraison</div>
    </div>`;
  if (e.paliers.length) {
    html += `<table class="detail vf" style="margin-top:4px">
      <tr class="entete-vf"><td>Prochaine livraison</td><td>Date</td><td>Montant</td></tr>
      ${e.paliers.map((q) => `<tr><td>après ${nb(q.litres)} L consommés</td>
        <td>${q.depasse ? "atteint" : q.date ? d(q.date) : "—"}</td>
        <td>${q.montant != null ? euro.format(q.montant) : "—"}</td></tr>`).join("")}
    </table>`;
  }
  const notes = [];
  if (e.refEstimee) notes.push(`Niveau juste après la livraison reconstitué (≈ ${nb(e.vRef)} L) : note la jauge juste après la prochaine livraison pour un consommé exact.`);
  if (!e.mesure) notes.push(`Dates calculées avec ta consommation estimée (${nbv(p.estime, 1)} L/jour) en attendant 2 jours de lectures.`);
  if (!prix) notes.push("Ajoute le montant et les litres de la livraison (onglet Cuve & plein), ou un prix du litre, pour voir les montants.");
  html += notes.map((t) => `<p class="aide" style="margin:8px 0 0">${t}</p>`).join("");
  z.innerHTML = html;
  const lien = $("lienPrix");
  if (lien) lien.onclick = (ev) => {
    ev.preventDefault();
    document.querySelector('.onglet[data-tab="fcuve"]').click();
    setTimeout(() => { $("cPrix").scrollIntoView({ behavior: "smooth", block: "center" }); $("cPrix").focus(); }, 150);
  };
}

function fAfficherSuivi() {
  const p = F().params;
  const evts = [
    ...F().pleins.map((x) => ({ t: "plein", d: versDate(x.date), x })),
    ...F().releves.map((x) => ({ t: "lect", d: versDate(x.date), x }))
  ].sort((a, b) => b.d - a.d);
  // --- Consommation entre relevés successifs (chronologique) ---
  const chrono = evts.slice().reverse();
  const lignes = new Map();           // id -> { conso, jours, parJour }
  let prevV = null, prevD = null;
  const intervalles = [];             // pour les moyennes
  for (const ev of chrono) {
    if (ev.t === "plein") {
      const x = ev.x;
      prevV = x.pleine ? p.capacite : (x.hApres != null ? fVolume(x.hApres) : null);
      prevD = ev.d;
      continue;
    }
    const v = fVolume(ev.x.h);
    if (prevV != null) {
      const jours = (ev.d - prevD) / JOUR;
      const conso = prevV - v;
      lignes.set(ev.x.id, { conso, jours, parJour: jours >= 0.5 ? conso / jours : null });
      intervalles.push({ d0: prevD, d1: ev.d, conso, jours });
    }
    prevV = v; prevD = ev.d;
  }
  const prix = fPrixLitre();
  const moyenne = (liste) => {
    const c = liste.reduce((t, q) => t + q.conso, 0), j = liste.reduce((t, q) => t + q.jours, 0);
    return j >= 0.5 ? { parJour: c / j, conso: c, jours: j } : null;
  };
  const dernierPlein = fDernierPlein();
  const depuisPlein = dernierPlein ? intervalles.filter((q) => q.d0 >= versDate(dernierPlein.date)) : [];
  const maintenant = chrono.length ? chrono[chrono.length - 1].d : new Date();
  const sept = intervalles.filter((q) => q.d0 >= new Date(maintenant.getTime() - 7.5 * JOUR));
  // consommation réelle d'après le bon de livraison (deux livraisons « cuve pleine » consécutives)
  const livs = F().pleins.slice().sort((a, b) => versDate(a.date) - versDate(b.date));
  let reelle = null;
  for (let k = livs.length - 1; k >= 1; k--) {
    if (livs[k].pleine && livs[k - 1].pleine && livs[k].litres) {
      const j = (versDate(livs[k].date) - versDate(livs[k - 1].date)) / JOUR;
      if (j > 0.5) { reelle = { parJour: livs[k].litres / j, conso: livs[k].litres, jours: j }; break; }
    }
  }
  const moy = [
    ...(reelle ? [["Entre les 2 dernières livraisons (bon de livraison, exact)", reelle]] : []),
    ["Depuis la dernière livraison", moyenne(depuisPlein)],
    ["7 derniers jours", moyenne(sept)],
    ["Depuis le début du suivi", moyenne(intervalles)]
  ];
  $("fMoyennes").innerHTML = intervalles.length
    ? `<table class="detail">${moy.map(([lib, m]) => `<tr><td>${lib}${m ? `<br><span class="d">${nb(m.conso)} L en ${nbv(m.jours, 1)} j</span>` : ""}</td>
        <td>${m ? `<b>${nbv(m.parJour, 1)} L/jour</b>${prix ? `<br><span class="d">${euro.format(m.parJour * prix)}/j · ${euro.format(m.parJour * prix * 30)}/mois</span>` : ""}` : "—"}</td></tr>`).join("")}</table>
      <p class="aide" style="margin:8px 0 0">Les écarts d'un relevé à l'autre sont normaux (±1 à 2 cm de lecture, soit ±10 à 20 L) : fie-toi surtout aux moyennes sur plusieurs jours.</p>`
    : `<p class="vide">Les moyennes apparaîtront dès le 2ᵉ relevé.</p>`;

  // --- Historique, du plus récent au plus ancien ---
  let html = "";
  for (const ev of evts) {
    const x = ev.x;
    if (ev.t === "plein") {
      html += `<div class="releve ref"><div><div>⛽ Livraison${x.litres ? ` · ${nb(x.litres)} L` : ""}${x.montant ? ` · ${euro.format(x.montant)}` : ""}</div>
        <div class="d">${fmtDate(x.date, true)}${x.pleine ? " · cuve pleine" : x.hApres != null ? ` · jauge ${nbv(x.hApres, 1)}` : ""}</div></div>
        <button data-fsuppr-plein="${x.id}">Supprimer</button></div>`;
    } else {
      const l = lignes.get(x.id);
      let conso = `<span class="d">1er relevé de la période</span>`;
      if (l) {
        conso = l.conso >= 0
          ? `<span class="conso">−${nb(l.conso)} L</span> <span class="d">en ${nbv(l.jours, 1)} j${l.parJour != null ? ` · ${nbv(l.parJour, 1)} L/j` : ""}${prix ? ` · ${euro.format(l.conso * prix)}` : ""}</span>`
          : `<span class="d">+${nb(-l.conso)} L : écart de lecture</span>`;
      }
      html += `<div class="releve"><div style="display:flex;gap:10px;align-items:center">
        ${x.photo ? `<img class="vignette" src="${x.photo}" alt="">` : ""}
        <div><div>${fmtDate(x.date, true)}</div>
        <div class="d">jauge ${nbv(x.h, 1)} · reste ${nb(fVolume(x.h))} L</div>
        <div>${conso}</div></div></div>
        <button data-fsuppr-lect="${x.id}" aria-label="Supprimer">✕</button></div>`;
    }
  }
  $("fListe").innerHTML = html || `<p class="vide">Rien pour l'instant.</p>`;

  // Graphique du volume dans le temps
  const pts = evts.slice().reverse().map((ev) => ({
    d: ev.d,
    v: ev.t === "plein" ? (ev.x.pleine ? p.capacite : (ev.x.hApres != null ? fVolume(ev.x.hApres) : null)) : fVolume(ev.x.h)
  })).filter((q) => q.v != null);
  const zone = $("fGraphique");
  if (pts.length < 2) { zone.innerHTML = `<p class="vide">Le graphique apparaîtra après quelques lectures.</p>`; return; }
  const W = 340, H = 170, g = 30, b = 20, h0 = 10;
  const t0 = pts[0].d, t1 = pts[pts.length - 1].d, dt = Math.max(1, t1 - t0);
  const X = (d) => g + ((d - t0) / dt) * (W - g - 8);
  const vMin = Math.max(0, Math.floor((Math.min(...pts.map((q) => q.v)) - 60) / 100) * 100);
  const Y = (v) => h0 + (1 - (v - vMin) / (p.capacite - vMin)) * (H - b - h0);
  const ligne = pts.map((q, i) => `${i ? "L" : "M"}${X(q.d).toFixed(1)},${Y(q.v).toFixed(1)}`).join(" ");
  zone.innerHTML = `<svg viewBox="0 0 ${W} ${H}">
    <text x="2" y="${Y(p.capacite) + 4}">${nb(p.capacite)}</text><text x="2" y="${Y(vMin)}">${nb(vMin)}</text>
    <path d="${ligne}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>
    ${pts.map((q) => `<circle cx="${X(q.d)}" cy="${Y(q.v)}" r="3" fill="var(--accent)"/>`).join("")}
    <text x="${g}" y="${H - 4}">${t0.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</text>
    <text x="${W - 8}" y="${H - 4}" text-anchor="end">${t1.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}</text>
  </svg>`;
}

function fRemplir() {
  const p = F().params;
  $("cCap").value = p.capacite; $("cForme").value = p.forme; $("cHPlein").value = virgule(p.hPlein);
  $("cLpc").value = p.lpc > 0 ? virgule(Math.round(p.lpc * 100) / 100) : "";
  $("cLpc").placeholder = "auto : " + nbv(p.capacite / p.hPlein, 2);
  const et = p.etalonnages || [];
  $("cEtalonnages").innerHTML = et.length
    ? "Étalonnages : " + et.map((e) => `${fmtDate(e.date)} : ${nb(e.litres)} L pour ${nbv(e.hApres - e.hAvant, 1)} cm = ${nbv(e.lpc, 2)} L/cm`).join(" · ")
    : "Pas encore d'étalonnage : il se fera à la prochaine livraison.";
  $("cGrad").value = p.grad; $("cPaliers").value = (p.paliers || []).join(", "); $("cPrix").value = virgule(p.prix);
  $("cUnite").value = p.unite; $("cMult").value = p.mult; $("cEstime").value = p.estime ?? "";
  fBasculerUnite();
  $("fDate").value = maintenantLocal(); $("lDate").value = maintenantLocal();
}
function fToutAfficher() { fAfficherResume(); fAfficherSuivi(); }

function fEnregistrerLecture() {
  const h = num($("fH"));
  if (h === null || h < 0) return msg("fMsg", "Saisis la lecture de la jauge (ou prends une photo).", "erreur");
  const grad = F().params.grad;
  if (h > grad) {
    const dixieme = h / 10;
    return msg("fMsg", `Lecture impossible : ${nbv(h, 1)} dépasse la dernière graduation (${nbv(grad)}).`
      + (dixieme <= grad ? ` Tu voulais dire ${nbv(dixieme, 1)} ?` : ""), "erreur");
  }
  const r = { id: Date.now().toString(36), date: $("fDate").value || maintenantLocal(), h, photo: fPhotoEtat.vignette || null };
  F().releves.push(r);
  // ne garder les photos que pour les 30 dernières lectures (place limitée sur le téléphone)
  const tri = [...F().releves].sort((a, b) => versDate(b.date) - versDate(a.date));
  tri.slice(30).forEach((x) => { x.photo = null; });
  sauver();
  $("fH").value = ""; $("fDate").value = maintenantLocal();
  fFermerPhoto();
  msg("fMsg", `Lecture enregistrée : ${nb(fVolume(h))} L dans la cuve.`);
  fToutAfficher();
  $("fResume").scrollIntoView({ behavior: "smooth", block: "start" });
}

function fEnregistrerPlein() {
  const litres = num($("lLitres")), montant = num($("lMontant")), hApres = num($("lH"));
  let hAvant = num($("lHAvant"));
  const pleine = $("lPleine").checked;
  const date = $("lDate").value || maintenantLocal();
  if (!pleine && hApres === null) return msg("lMsg", "Si la cuve n'est pas pleine, indique la lecture de la jauge juste après.", "erreur");
  // lecture « avant » : sinon le dernier relevé des 24 h précédentes
  if (hAvant === null) {
    const dL = versDate(date);
    const avant = F().releves.filter((r) => versDate(r.date) <= dL && dL - versDate(r.date) <= JOUR).sort((a, b) => versDate(b.date) - versDate(a.date))[0];
    if (avant) hAvant = avant.h;
  }
  const p = F().params;
  let info = "Livraison enregistrée.";
  if (pleine && hApres !== null && hApres > 0 && p.unite !== "litres") { p.hPlein = hApres; $("cHPlein").value = virgule(hApres); }
  if (litres && hAvant !== null && hApres !== null) {
    const e = fEtalonner(litres, hAvant, hApres, date);
    if (e.ok) info += ` Jauge étalonnée : ${nbv(e.lpc, 2)} L/cm sur cette livraison${p.etalonnages.length > 1 ? `, ${nbv(e.moyenne, 2)} L/cm en moyenne` : ""} (avant : ${nbv(e.avant, 2)}). Historique recalculé.`;
    else if (e.raison === "ecart") info += " Pas d'étalonnage : la jauge doit monter d'au moins 5 cm.";
    else if (e.raison === "incoherent") info += ` Pas d'étalonnage : ${nbv(e.lpc, 1)} L/cm paraît incohérent, vérifie les lectures et les litres.`;
  } else if (litres && hApres !== null) info += " Ajoute la lecture « avant » la prochaine fois pour étalonner la jauge.";
  F().pleins.push({ id: Date.now().toString(36), date, litres, montant, pleine, hApres, hAvant });
  sauver();
  ["lLitres", "lMontant", "lH", "lHAvant"].forEach((id) => ($(id).value = ""));
  fRemplir();
  msg("lMsg", info);
  fToutAfficher();
}

function fEnregistrerParams() {
  const p = F().params;
  const v = (id) => num($(id));
  const unite = $("cUnite").value;
  if (!(v("cCap") > 0) || !(v("cGrad") > 0) || (unite === "litres" ? !(v("cMult") > 0) : !(v("cHPlein") > 0))) return msg("cMsg", "Certains champs obligatoires sont vides.", "erreur");
  Object.assign(p, { capacite: v("cCap"), unite, mult: v("cMult") || p.mult, forme: $("cForme").value, hPlein: v("cHPlein") || p.hPlein, lpc: v("cLpc") > 0 ? v("cLpc") : null, grad: v("cGrad"), paliers: $("cPaliers").value.split(/[;, ]+/).map((x) => parseFloat(x.replace(",", "."))).filter((x) => x > 0), prix: v("cPrix"), estime: v("cEstime") ?? 0 });
  sauver();
  msg("cMsg", "Paramètres enregistrés.");
  fToutAfficher();
}

/* Lecture de la jauge sur photo : automatique d'abord (jauge-auto.js),
   sinon 4 touches (pivot, 0, dernière graduation, pointe) */
const fPhotoEtat = { img: null, pts: [], vignette: null, zoom: null, phaseZoom: true, auto: null, echecAuto: null };
const ETAPES = [
  ["Touche le centre de l'aiguille (le pivot)", "#2f7de1"],
  ["Touche la graduation 0", "#1d9a52"],
  [null, "#e08a1a"],
  ["Touche la pointe de l'aiguille", "#d93a2b"]
];
async function fOuvrirPhoto(fichier) {
  try {
    fPhotoEtat.img = await createImageBitmap(fichier, { imageOrientation: "from-image" });
  } catch (e) {
    fPhotoEtat.img = await createImageBitmap(fichier);
  }
  Object.assign(fPhotoEtat, { pts: [], vignette: null, zoom: null, phaseZoom: true, auto: null, echecAuto: null });
  fEssayerAuto();
  fTaillerCanvas();
  $("fPhotoZone").hidden = false;
  fDessiner();
  const y = $("fPhotoZone").getBoundingClientRect().top + window.scrollY - 70;
  window.scrollTo({ top: y, behavior: "smooth" });
}
/* Tente la lecture automatique ; en cas d'échec, on reste en mode manuel
   avec l'explication affichée à la place de la consigne de zoom. */
function fEssayerAuto() {
  const img = fPhotoEtat.img;
  fPhotoEtat.auto = null; fPhotoEtat.echecAuto = null;
  try {
    const c = document.createElement("canvas");
    const k = 640 / img.width;
    c.width = 640; c.height = Math.round(img.height * k);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const res = detecterJauge(ctx.getImageData(0, 0, c.width, c.height), F().params.grad);
    if (res.erreur) {
      fPhotoEtat.echecAuto = {
        "trop-pres": "Cadran trop près pour la lecture automatique : recule un peu, ou touche le cadran pour les 4 points.",
        "trop-loin": "Cadran trop petit pour la lecture automatique : approche-toi, ou touche le cadran pour les 4 points.",
        "cadran-introuvable": "Cadran non reconnu : touche-le pour l'agrandir et placer les 4 points.",
        "aiguille-peu-nette": "Aiguille peu nette : touche le cadran pour placer les 4 points.",
        "aiguille-ambigue": "Aiguille ambiguë : touche le cadran pour placer les 4 points.",
        "lecture-hors-echelle": "Lecture hors échelle : touche le cadran pour placer les 4 points.",
        "graduations-introuvables": "Graduations mal visibles : recule un peu ou éclaire mieux, ou touche le cadran pour les 4 points."
      }[res.erreur] || "Lecture automatique impossible : touche le cadran pour les 4 points.";
      return;
    }
    // Coordonnées ramenées à l'image d'origine, cadrage serré sur le cadran
    const f = img.width / 640;
    const cx = res.centre.cx * f, cy = res.centre.cy * f, R = res.R * f;
    const s = Math.min(img.width, img.height, Math.round(R * 2.6));
    fPhotoEtat.zoom = {
      s,
      x: Math.min(img.width - s, Math.max(0, Math.round(cx - s / 2))),
      y: Math.min(img.height - s, Math.max(0, Math.round(cy - s / 2)))
    };
    fPhotoEtat.auto = { cx, cy, R, rx: res.centre.rx * f, ry: res.centre.ry * f,
      angleAiguille: res.angleAiguille, angle0: res.angle0, angleMax: res.angleMax, reperes: res.reperes, lecture: res.lecture };
    fPhotoEtat.phaseZoom = false;
  } catch (e) {
    fPhotoEtat.echecAuto = "Lecture automatique impossible : touche le cadran pour les 4 points.";
  }
}
function fPasserManuel() {
  Object.assign(fPhotoEtat, { pts: [], vignette: null, zoom: null, phaseZoom: true, auto: null });
  fTaillerCanvas(); fDessiner();
}
function fTaillerCanvas() {
  const c = $("fCanvas"), img = fPhotoEtat.img, z = fPhotoEtat.zoom;
  if (z) { c.width = c.height = Math.round(Math.min(1200, Math.max(600, z.s))); return; }
  const k = Math.min(1, 1400 / Math.max(img.width, img.height));
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
}
function fFermerPhoto() { $("fPhotoZone").hidden = true; Object.assign(fPhotoEtat, { img: null, pts: [], vignette: null, zoom: null, phaseZoom: true, auto: null, echecAuto: null }); }

function fConsigne(texte, couleur) {
  $("fEtape").textContent = texte; $("fEtape").style.color = couleur;
  $("fConsigne").textContent = texte; $("fConsigne").style.background = couleur;
}
function fDessiner() {
  const c = $("fCanvas"), ctx = c.getContext("2d"), pts = fPhotoEtat.pts, img = fPhotoEtat.img, z = fPhotoEtat.zoom;
  if (z) ctx.drawImage(img, z.x, z.y, z.s, z.s, 0, 0, c.width, c.height);
  else ctx.drawImage(img, 0, 0, c.width, c.height);
  const btn = $("fSansZoom");
  if (fPhotoEtat.auto) {
    btn.hidden = false;
    btn.textContent = "Ce n'est pas ça : placer les 4 points";
    const a = fPhotoEtat.auto, k = c.width / z.s;
    const px = (a.cx - z.x) * k, py = (a.cy - z.y) * k, R = a.R * k;
    ctx.lineWidth = Math.max(2, c.width / 300);
    ctx.strokeStyle = "#1d9a52";
    ctx.beginPath(); ctx.ellipse(px, py, a.rx * k, a.ry * k, 0, 0, 2 * Math.PI); ctx.stroke();
    [[a.angle0, "#1d9a52", 2], [a.angleMax, "#e08a1a", 2], [a.angleAiguille, "#d93a2b", 4]].forEach(([ang, col, ep]) => {
      const r = ang * Math.PI / 180;
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(ep, c.width / 220);
      ctx.beginPath(); ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(r) * R * 0.85, py + Math.sin(r) * R * 0.85); ctx.stroke();
    });
    (a.reperes || []).forEach((ang) => {
      const r = ang * Math.PI / 180;
      ctx.fillStyle = "#f2c230"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(px + Math.cos(r) * R * 0.6, py + Math.sin(r) * R * 0.6, Math.max(4, c.width / 110), 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    });
    ctx.fillStyle = "#2f7de1"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px, py, Math.max(5, c.width / 90), 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    $("fH").value = Math.round(a.lecture * 10) / 10;
    fConsigne(`✓ Lecture automatique : ${nbv(a.lecture, 1)} → ≈ ${nb(fVolume(a.lecture))} L. Vérifie le trait rouge et les points jaunes sur les grands carrés, puis enregistre.`, "#0f6b5c");
    $("fConsigne").textContent = `✓ ${nbv(a.lecture, 1)} → ≈ ${nb(fVolume(a.lecture))} L`;
    const v = document.createElement("canvas");
    v.width = v.height = 220;
    v.getContext("2d").drawImage(c, px - R * 1.15, py - R * 1.15, R * 2.3, R * 2.3, 0, 0, 220, 220);
    fPhotoEtat.vignette = v.toDataURL("image/jpeg", 0.6);
    return;
  }
  btn.hidden = !fPhotoEtat.phaseZoom;
  btn.textContent = "Le cadran est déjà assez grand";
  if (fPhotoEtat.phaseZoom) {
    fConsigne(fPhotoEtat.echecAuto || "Touche le cadran pour l'agrandir", fPhotoEtat.echecAuto ? "#b3541e" : "#0f6b5c");
    return;
  }
  const r = Math.max(6, c.width / 70);
  if (pts[0]) {
    ctx.lineWidth = Math.max(2, c.width / 300);
    pts.slice(1).forEach((q, i) => {
      ctx.strokeStyle = ETAPES[i + 1][1];
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(q.x, q.y); ctx.stroke();
    });
  }
  pts.forEach((q, i) => {
    ctx.fillStyle = ETAPES[i][1]; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  });
  const n = pts.length;
  const grad = F().params.grad;
  if (n < 4) {
    fConsigne(`${n + 1}/4 · ` + (n === 2 ? `Touche la dernière graduation (${nbv(grad)})` : ETAPES[n][0]), ETAPES[n][1]);
    fPhotoEtat.vignette = null;
  } else {
    const val = fCalculerLecture();
    $("fH").value = Math.round(val * 10) / 10;
    fConsigne(`✓ Lecture : ${nbv(val, 1)} → ≈ ${nb(fVolume(val))} L. Vérifie puis enregistre.`, "#0f6b5c");
    const v = document.createElement("canvas");
    const cote = 220;
    const rayon = Math.max(...pts.slice(1).map((q) => Math.hypot(q.x - pts[0].x, q.y - pts[0].y))) * 1.35;
    v.width = v.height = cote;
    v.getContext("2d").drawImage(c, pts[0].x - rayon, pts[0].y - rayon, 2 * rayon, 2 * rayon, 0, 0, cote, cote);
    fPhotoEtat.vignette = v.toDataURL("image/jpeg", 0.6);
    setTimeout(() => $("fH").scrollIntoView({ behavior: "smooth", block: "center" }), 400);
  }
}
function fCalculerLecture() {
  const [c, p0, pMax, pA] = fPhotoEtat.pts;
  const ang = (q) => Math.atan2(q.y - c.y, q.x - c.x);
  const horaire = (a, b) => { let d = b - a; while (d < 0) d += 2 * Math.PI; while (d >= 2 * Math.PI) d -= 2 * Math.PI; return d; };
  const balayage = horaire(ang(p0), ang(pMax));
  const aig = horaire(ang(p0), ang(pA));
  const grad = F().params.grad;
  if (aig > balayage) return aig > balayage + (2 * Math.PI - balayage) / 2 ? 0 : grad;
  return (grad * aig) / balayage;
}
$("fCanvas").addEventListener("click", (e) => {
  if (!fPhotoEtat.img || fPhotoEtat.auto || fPhotoEtat.pts.length >= 4) return;
  const c = $("fCanvas"), r = c.getBoundingClientRect();
  const x = (e.clientX - r.left) * (c.width / r.width), y = (e.clientY - r.top) * (c.height / r.height);
  if (fPhotoEtat.phaseZoom) {
    const img = fPhotoEtat.img, k = img.width / c.width;
    const s = Math.round(0.6 * Math.min(img.width, img.height));
    const cx = x * k, cy = y * k;
    fPhotoEtat.zoom = { s, x: Math.min(img.width - s, Math.max(0, cx - s / 2)), y: Math.min(img.height - s, Math.max(0, cy - s / 2)) };
    fPhotoEtat.phaseZoom = false;
    fTaillerCanvas(); fDessiner();
    return;
  }
  fPhotoEtat.pts.push({ x, y });
  fDessiner();
});
$("fSansZoom").addEventListener("click", () => {
  if (fPhotoEtat.auto) return fPasserManuel();
  fPhotoEtat.phaseZoom = false; fPhotoEtat.zoom = null; fTaillerCanvas(); fDessiner();
});
$("fAnnulerPoint").addEventListener("click", () => {
  if (!fPhotoEtat.img) return;
  if (fPhotoEtat.auto) return fPasserManuel();
  if (fPhotoEtat.pts.length) fPhotoEtat.pts.pop();
  else { fPhotoEtat.zoom = null; fPhotoEtat.phaseZoom = true; fTaillerCanvas(); }
  fDessiner();
});
$("fRecommencer").addEventListener("click", () => {
  if (!fPhotoEtat.img) return;
  Object.assign(fPhotoEtat, { pts: [], vignette: null, zoom: null, phaseZoom: true, auto: null, echecAuto: null });
  fEssayerAuto();
  fTaillerCanvas(); fDessiner();
});
["fPhotoCam", "fPhotoGal"].forEach((id) => $(id).addEventListener("change", (e) => {
  if (e.target.files[0]) fOuvrirPhoto(e.target.files[0]).catch(() => toast("Impossible d'ouvrir la photo"));
  e.target.value = "";
}));
$("fEnregistrer").addEventListener("click", fEnregistrerLecture);
$("lEnregistrer").addEventListener("click", fEnregistrerPlein);
$("cEnregistrer").addEventListener("click", fEnregistrerParams);
$("fListe").addEventListener("click", (e) => {
  const idL = e.target.dataset.fsupprLect, idP = e.target.dataset.fsupprPlein;
  if (!idL && !idP) return;
  const liste = idL ? "releves" : "pleins", id = idL || idP;
  const obj = F()[liste].find((x) => x.id === id);
  F()[liste] = F()[liste].filter((x) => x.id !== id);
  sauver(); fToutAfficher();
  toast("Supprimé — toucher pour annuler", 5000, () => { F()[liste].push(obj); sauver(); fToutAfficher(); $("toast").hidden = true; });
});

function fBasculerUnite() {
  const litres = $("cUnite").value === "litres";
  $("blocLitres").hidden = !litres; $("blocHauteur").hidden = litres;
}
$("cUnite").addEventListener("change", fBasculerUnite);

/* Bascule Électricité / Fioul */
function choisirGroupe(g) {
  document.querySelectorAll(".bascule button").forEach((b) => b.classList.toggle("actif", b.dataset.groupe === g));
  document.querySelectorAll(".onglet").forEach((b) => (b.hidden = b.dataset.groupe !== g));
  document.querySelector(`.onglet[data-groupe="${g}"]`).click();
  $("titre").textContent = g === "fioul" ? "🛢️ Conso Fioul" : "⚡ Conso Élec";
  try { localStorage.setItem(CLE + ".groupe", g); } catch (e) {}
}
document.querySelectorAll(".bascule button").forEach((b) => b.addEventListener("click", () => choisirGroupe(b.dataset.groupe)));
fRemplir();
fToutAfficher();
try { if (localStorage.getItem(CLE + ".groupe") === "fioul") choisirGroupe("fioul"); } catch (e) {}

/* ------------------------------------------------------------------
   PWA : hors ligne + mise à jour automatique
------------------------------------------------------------------- */
if ("serviceWorker" in navigator) {
  const dejaControle = !!navigator.serviceWorker.controller;
  let recharge = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!dejaControle || recharge) return;
    recharge = true;
    const saisie = document.activeElement && ["INPUT", "SELECT"].includes(document.activeElement.tagName) && document.activeElement.value;
    if (saisie) toast("Nouvelle version disponible — toucher pour recharger", 0, () => location.reload());
    else location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then((reg) => {
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}
