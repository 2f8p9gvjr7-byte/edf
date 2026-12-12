"use strict";
const APP_VERSION = "1.7";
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
  appareils: []      // { id, nom, w, qte, h, j, tranche }
};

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
      appareils: (Array.isArray(d.appareils) ? d.appareils : []).map((a) => Object.assign(a, { h: (a.h || 0) * (a.j || 1), j: 1 }))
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
          <input type="number" inputmode="decimal" step="any" data-champ="w" value="${a.w}"> W${a.qte > 1 ? " × " + a.qte : ""}
          <input type="number" inputmode="decimal" step="any" data-champ="h" value="${a.h || ""}" placeholder="0"> h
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
      etat = { params: Object.assign({}, DEFAUT.params, d.params), reference: d.reference || null, releves: d.releves, appareils: Array.isArray(d.appareils) ? d.appareils : [] };
      sauver(); remplirFormulaires(); toutAfficher();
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
