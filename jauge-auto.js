"use strict";
/* Lecture automatique de la jauge fioul sur photo, sans repère manuel.
   Principe, calé sur la jauge Self-Climat 0-200 d'Ahmed et testé sur ses
   photos du 24/12/2026 (lectures auto 130,7 à 132,0 pour 132,5 en manuel) :
   1. le fond blanc du cadran est la composante claire, peu saturée, quasi
      carrée, dont le remplissage vaut environ 0,53 (chiffres et graduations
      y font des trous) ;
   2. l'aiguille est le rayon noir continu entre 0,30R et 0,65R du centre ;
      on prend le centroïde du pic angulaire, plus stable que le maximum ;
   3. (v2.5) les 5 grands carrés noirs du cadran (0, 50, 100, 150, 200) sont
      repérés sur chaque photo, sur l'anneau des graduations vers 0,60R ; la
      lecture est interpolée entre les deux carrés qui encadrent l'aiguille.
      Le téléphone n'a donc plus besoin d'être tenu droit, et un léger angle
      de vue est compensé. Testé sur les photos du 24/12/2026 : 132,6 à
      133,8 sur les cadrages normaux (132,5 en manuel), 132,7 à 132,8 avec
      la photo tournée de ±5° et ±10°, 132,7 et 133,2 à ±20° (v2.6).
   Tout se fait sur l'appareil, aucune photo n'est envoyée nulle part.
   En cas de doute (cadran trop près/loin, aiguille peu nette), on renvoie
   une erreur et l'appli retombe sur les 4 points manuels. */
const JAUGE_ANGLE_0 = -132.5;    // degrés, 0 = vers la droite, sens horaire
const JAUGE_ANGLE_MAX = 90.5;    // dernière graduation (200)
// (la correction fixe de 0,9 cm de la v2.4 n'est plus utile : les graduations sont mesurées)

function detecterJauge(image, gradMax) {
  const W = image.width, H = image.height, data = image.data;
  const grad = gradMax > 0 ? gradMax : 200;
  // Masque "clair et peu saturé" + niveau de gris
  const mask = new Uint8Array(W * H);
  const gray = new Float32Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    gray[i] = (r + g + b) / 3;
    if (mx > 175 && mx - mn < 55) mask[i] = 1;
  }
  // Composantes connexes (parcours itératif)
  const lab = new Int32Array(W * H);
  const pile = new Int32Array(W * H);
  let best = null, etiquette = 0;
  for (let depart = 0; depart < W * H; depart++) {
    if (!mask[depart] || lab[depart]) continue;
    etiquette++;
    let sp = 0, area = 0;
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    pile[sp++] = depart; lab[depart] = etiquette;
    while (sp > 0) {
      const i = pile[--sp], x = i % W, y = (i / W) | 0;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[i - 1] && !lab[i - 1]) { lab[i - 1] = etiquette; pile[sp++] = i - 1; }
      if (x < W - 1 && mask[i + 1] && !lab[i + 1]) { lab[i + 1] = etiquette; pile[sp++] = i + 1; }
      if (y > 0 && mask[i - W] && !lab[i - W]) { lab[i - W] = etiquette; pile[sp++] = i - W; }
      if (y < H - 1 && mask[i + W] && !lab[i + W]) { lab[i + W] = etiquette; pile[sp++] = i + W; }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 80 || h < 80) continue;
    const fill = area / (w * h), ratio = w / h;
    if (!(ratio > 0.75 && ratio < 1.33 && fill > 0.38 && fill < 0.72)) continue;
    const score = area * (1 - Math.abs(Math.log(ratio))) * (1 - Math.abs(fill - 0.53));
    if (!best || score > best.score) best = { score, cx: x0 + w / 2, cy: y0 + h / 2, rx: w / 2, ry: h / 2 };
  }
  if (!best) return { erreur: "cadran-introuvable" };
  const R = (best.rx + best.ry) / 2;
  if (R / W > 0.32) return { erreur: "trop-pres", centre: best, R };
  if (R / W < 0.10) return { erreur: "trop-loin", centre: best, R };

  // Échantillonnage polaire de la "noirceur" (1 = noir franc, ombre grise ~0,2)
  const echantillon = (angDeg, rFrac) => {
    const a = angDeg * Math.PI / 180;
    const x = best.cx + Math.cos(a) * R * rFrac;
    const y = best.cy + Math.sin(a) * R * rFrac;
    const xi = Math.floor(x), yi = Math.floor(y), dx = x - xi, dy = y - yi;
    if (xi < 0 || yi < 0 || xi + 1 >= W || yi + 1 >= H) return 0;
    const v = gray[yi * W + xi] * (1 - dx) * (1 - dy) + gray[yi * W + xi + 1] * dx * (1 - dy)
            + gray[(yi + 1) * W + xi] * (1 - dx) * dy + gray[(yi + 1) * W + xi + 1] * dx * dy;
    return Math.max(0, Math.min(1, (150 - v) / 90));
  };
  const angles = [], scores = [];
  for (let ang = -175; ang <= 130; ang += 0.25) {
    let s = 0, n = 0;
    for (let r = 0.30; r <= 0.651; r += 0.02) { s += echantillon(ang, r); n++; }
    angles.push(ang); scores.push(s / n);
  }
  let iPic = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[iPic]) iPic = i;
  const pic = scores[iPic];
  if (pic < 0.55) return { erreur: "aiguille-peu-nette", centre: best, R, score: pic };
  // Ambiguïté : un autre pic presque aussi fort, loin du premier
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(angles[i] - angles[iPic]) > 10 && scores[i] > 0.94 * pic)
      return { erreur: "aiguille-ambigue", centre: best, R, score: pic };
  }
  // Centroïde du pic (l'aiguille a une largeur angulaire, le maximum seul bouge)
  let somme = 0, poids = 0;
  for (let i = 0; i < scores.length; i++) {
    if (Math.abs(angles[i] - angles[iPic]) > 7) continue;
    const w = Math.max(0, scores[i] - 0.45 * pic);
    somme += angles[i] * w; poids += w;
  }
  const angleAiguille = poids ? somme / poids : angles[iPic];
  // --- Repérage des 5 grands carrés (0, 1/4, 1/2, 3/4, fin d'échelle) ---
  const ecart = (a, b) => { let d = (a - b) % 360; if (d > 180) d -= 360; if (d < -180) d += 360; return d; };
  const anneau = (ang, r0, r1) => { let t = 0, n = 0; for (let r = r0; r <= r1 + 1e-9; r += 0.015) { t += echantillon(ang, r); n++; } return t / n; };
  let meilleur = null;
  for (const rf of [0.54, 0.57, 0.60, 0.63, 0.66]) {
    const pas = 0.5, prof = [];
    for (let a = -180; a < 180; a += pas) prof.push([a, anneau(a, rf - 0.03, rf + 0.03) > 0.5]);
    // plages sombres (le profil est circulaire : on démarre sur une case claire)
    let debut = prof.findIndex((q) => !q[1]); if (debut < 0) continue;
    const plages = []; let enCours = null;
    for (let k = 1; k <= prof.length; k++) {
      const [a, sombre] = prof[(debut + k) % prof.length];
      if (sombre && !enCours) enCours = { a0: a, n: 1 };
      else if (sombre) enCours.n++;
      else if (enCours) { plages.push({ c: enCours.a0 + (enCours.n - 1) * pas / 2, l: enCours.n * pas }); enCours = null; }
    }
    // grands carrés : plus larges qu'un trait (4,5 à 14°), hors aiguille
    const cand = plages.filter((q) => q.l >= 4.5 && q.l <= 14 && Math.abs(ecart(q.c, angleAiguille)) > 6).map((q) => q.c);
    for (const a0 of cand) {
      if (Math.abs(ecart(a0, JAUGE_ANGLE_0)) > 25) continue;          // le 0 reste en haut à gauche ; à 35°, le logo était pris pour le 0 sur une photo tournée de -20°
      for (let st = 48; st <= 64; st += 0.5) {
        const trouves = []; let residu = 0;
        for (let k = 0; k < 5; k++) {
          const cible = a0 + k * st;
          let dmin = 99, cmin = null;
          for (const c of cand) { const d = Math.abs(ecart(c, cible)); if (d < dmin) { dmin = d; cmin = c; } }
          if (dmin < 3) { trouves.push([k, cible + ecart(cmin, cible)]); residu += dmin; }
        }
        if (!meilleur || trouves.length > meilleur.trouves.length || (trouves.length === meilleur.trouves.length && residu < meilleur.residu))
          meilleur = { trouves, residu, rf };
      }
    }
  }
  if (!meilleur || meilleur.trouves.length < 4) return { erreur: "graduations-introuvables", centre: best, R, score: pic };
  // droite des moindres carrés k -> angle, puis angles réels quand ils sont vus
  const t = meilleur.trouves, n = t.length;
  const mk = t.reduce((q, p) => q + p[0], 0) / n, ma = t.reduce((q, p) => q + p[1], 0) / n;
  let num = 0, den = 0; for (const [k, a] of t) { num += (k - mk) * (a - ma); den += (k - mk) ** 2; }
  const pente = num / den, origine = ma - pente * mk;
  const reperes = [0, 1, 2, 3, 4].map((k) => { const vu = t.find((p) => p[0] === k); return vu ? vu[1] : origine + pente * k; });
  for (let k = 1; k < 5; k++) if (!(reperes[k] - reperes[k - 1] > 40 && reperes[k] - reperes[k - 1] < 70)) return { erreur: "graduations-introuvables", centre: best, R, score: pic };
  const th = reperes[0] + ecart(angleAiguille, reperes[0]);
  const seg = Math.min(3, Math.max(0, Math.floor((th - reperes[0]) / pente)));
  const lecture = (grad / 4) * (seg + (th - reperes[seg]) / (reperes[seg + 1] - reperes[seg]));
  if (!(lecture >= -2 && lecture <= grad + 2)) return { erreur: "lecture-hors-echelle", centre: best, R, score: pic };
  return {
    centre: best, R, angleAiguille, score: pic, reperes,
    angle0: reperes[0], angleMax: reperes[4],
    lecture: Math.max(0, Math.min(grad, lecture))
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { detecterJauge };
