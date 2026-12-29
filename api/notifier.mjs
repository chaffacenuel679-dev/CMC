// Envoi des notifications (fonction Vercel). Aucune clé Firebase ici : la fonction lit la base avec le jeton de
// l'administrateur connecté. Les règles Firestore décident donc seules qui a le droit d'envoyer.
// Une seule variable à régler dans Vercel : VAPID_PRIVATE_KEY (clé d'envoi, 32 octets en base64url).
import crypto from "node:crypto";

const BASE = "https://firestore.googleapis.com/v1/projects/resultats-cmc/databases/(default)/documents";
const SITE = "https://cmc-lss.vercel.app";
// Seuls les vrais services de notification sont contactés (Chrome/Android, Firefox, Apple, Windows)
const SERVICES = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

const b64 = (b) => Buffer.from(b).toString("base64url");
const unb64 = (s) => Buffer.from(String(s), "base64url");

function clesVapid(privee) {
  const d = unb64(privee || "");
  if (d.length !== 32) return null;
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  const cle = crypto.createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: b64(d), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33, 65)) } });
  return { publique: b64(pub), cle };
}

function enTeteVapid(endpoint, vapid) {
  const partie = (o) => b64(JSON.stringify(o));
  const corps = partie({ typ: "JWT", alg: "ES256" }) + "." + partie({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE });
  const signature = crypto.sign("sha256", Buffer.from(corps), { key: vapid.cle, dsaEncoding: "ieee-p1363" });
  return "vapid t=" + corps + "." + b64(signature) + ", k=" + vapid.publique;
}

// Chiffrement du message pour un appareil (RFC 8291, aes128gcm) : le service de notification ne peut pas le lire
export function chiffrer(texte, p256dh, auth) {
  const cleAppareil = unb64(p256dh), secret = unb64(auth);
  const ecdh = crypto.createECDH("prime256v1"), notre = ecdh.generateKeys(), sel = crypto.randomBytes(16);
  const derive = (ikm, salt, info, n) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, n));
  const ikm = derive(ecdh.computeSecret(cleAppareil), secret, Buffer.concat([Buffer.from("WebPush: info\0"), cleAppareil, notre]), 32);
  const cek = derive(ikm, sel, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = derive(ikm, sel, Buffer.from("Content-Encoding: nonce\0"), 12);
  const c = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const chiffre = Buffer.concat([c.update(Buffer.concat([Buffer.from(texte), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const taille = Buffer.alloc(4); taille.writeUInt32BE(4096);
  return Buffer.concat([sel, taille, Buffer.from([notre.length]), notre, chiffre]);
}

const valeur = (v) => !v ? undefined : "stringValue" in v ? v.stringValue : "arrayValue" in v ? (v.arrayValue.values || []).map(valeur) : undefined;
const champs = (d) => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, valeur(v)]));

// Texte affiché sur l'écran verrouillé : jamais de note ni de motif personnel
export function contenu(a) {
  if (a.cible === "eleve") return { titre: "✉️ Message de l'école", texte: "Un message personnel vous attend. Connectez-vous pour le lire." };
  const icone = { resultats: "📘", fete: "🎉", reunion: "👥", examen: "📝", discipline: "⚠️" }[a.type] || "📢";
  const t = String(a.texte || "").replace(/\s+/g, " ").trim();
  return { titre: icone + " " + a.titre, texte: t.length > 160 ? t.slice(0, 157) + "…" : t };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const vapid = clesVapid(process.env.VAPID_PRIVATE_KEY);
  if (req.method === "GET") return res.status(200).json({ cle: vapid ? vapid.publique : null });
  if (req.method !== "POST") return res.status(405).json({ erreur: "methode" });
  if (!vapid) return res.status(503).json({ erreur: "non-configure" });

  const jeton = String(req.headers.authorization || "");
  const { annonce, uids, complet } = req.body && typeof req.body === "object" ? req.body : {};
  if (!/^Bearer [\w.-]+$/.test(jeton) || typeof annonce !== "string" || !/^[^/]{1,150}$/.test(annonce) || !Array.isArray(uids)) return res.status(400).json({ erreur: "demande" });
  const entetes = { authorization: jeton, "content-type": "application/json" };
  if (req.headers["x-firebase-appcheck"]) entetes["x-firebase-appcheck"] = String(req.headers["x-firebase-appcheck"]);

  // Liste complète des appareils : les règles ne l'accordent qu'à un administrateur
  const [rA, rL] = await Promise.all([
    fetch(BASE + "/annonces/" + encodeURIComponent(annonce), { headers: entetes }),
    fetch(BASE + ":runQuery", { method: "POST", headers: entetes, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "abonnements" }] } }) })
  ]);
  if (!rL.ok || !rA.ok) return res.status([401, 403].includes(rL.status) ? 403 : 502).json({ erreur: "acces" });
  const a = champs(await rA.json());
  const voulus = new Set(a.cible === "eleve" ? a.eleves_uids : uids);
  // « complet » : la liste reçue contient déjà l'administration et les enseignants actifs (les comptes désactivés n'y sont pas).
  // Une page ouverte avant cette version ne l'envoie pas : l'équipe est alors ajoutée d'après ses abonnements.
  const ajouterEquipe = a.cible === "tous" && complet !== true;
  const appareils = new Map();   // un téléphone partagé par deux enfants ne sonne qu'une fois
  for (const l of await rL.json()) {
    if (!l.document) continue;
    const s = { ...champs(l.document), nom: l.document.name };
    if (!voulus.has(s.uid) && !(ajouterEquipe && (s.role === "prof" || s.role === "admin"))) continue;
    let hote = ""; try { const u = new URL(s.endpoint); hote = u.protocol === "https:" ? u.hostname : ""; } catch { /* adresse invalide */ }
    if (!SERVICES.some((r) => r.test(hote))) continue;
    if (!appareils.has(s.endpoint)) appareils.set(s.endpoint, { ...s, noms: [] });
    appareils.get(s.endpoint).noms.push(s.nom);
  }

  const message = JSON.stringify({ ...contenu(a), id: annonce });
  let envoyes = 0, echecs = 0;
  const liste = [...appareils.values()];
  for (let i = 0; i < liste.length; i += 40) await Promise.all(liste.slice(i, i + 40).map(async (s) => {
    try {
      const r = await fetch(s.endpoint, { method: "POST", signal: AbortSignal.timeout(8000), redirect: "error", body: chiffrer(message, s.p256dh, s.auth),
        headers: { authorization: enTeteVapid(s.endpoint, vapid), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "2419200" /* 4 semaines : un téléphone sans réseau reçoit le message à son retour */, urgency: "high" } });
      if (r.ok) { envoyes++; return; }
      echecs++;
      // Application désinstallée ou notifications coupées : l'abonnement ne sert plus
      if (r.status === 404 || r.status === 410) await Promise.all(s.noms.map((n) => fetch("https://firestore.googleapis.com/v1/" + n, { method: "DELETE", headers: entetes }).catch(() => {})));
    } catch { echecs++; }
  }));
  return res.status(200).json({ envoyes, echecs });
}
