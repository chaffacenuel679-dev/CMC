# CMC : portail des résultats scolaires

Portail du Complexe Moderne des Collines (Savè) : bulletins, rangs, évolution, annonces et notifications.
En ligne : <https://cmc-lss.vercel.app/>

## Les fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Toute l'application : écrans, styles et code (JavaScript sans outil de construction) |
| `firestore.rules` | Règles de sécurité de la base. **À copier à la main** dans Firebase (voir plus bas) |
| `api/notifier.mjs` | Fonction Vercel qui envoie les notifications aux téléphones abonnés |
| `sw.js` | Application installée : page « Pas de connexion » et réception des notifications |
| `manifest.webmanifest`, `icones/` | Nom et icônes de l'application installée |
| `confidentialite.html`, `404.html`, `hors-ligne.html` | Pages annexes |
| `vercel.json` | En-têtes de sécurité et durée de conservation des fichiers |
| `lib/`, `polices/` | Bibliothèque Excel et polices, servies par le site lui-même |

## Mettre en ligne

Vercel publie automatiquement la branche `main`. Rien d'autre à faire, sauf dans trois cas :

- **`firestore.rules` a changé** : copier son contenu dans la console Firebase → Firestore Database → Règles → Publier.
- **`hors-ligne.html`, `manifest.webmanifest` ou l'icône 192 ont changé** : augmenter `VERSION` au début de `sw.js`.
- **Une police ou la bibliothèque Excel a changé** : lui donner un nouveau nom de fichier (les navigateurs gardent l'ancien un an).

## Réglages hors du code

- **Vercel, variable `VAPID_PRIVATE_KEY`** : clé d'envoi des notifications. Ne pas la remplacer : tous les téléphones devraient se réabonner.
- **Firebase, projet `resultats-cmc`** : Authentication (e-mail et mot de passe), Firestore, App Check (reCAPTCHA).
- La clé `apiKey` visible dans `index.html` est publique par nature : ce sont les règles Firestore qui protègent les données.

## Les données (Firestore)

Un enseignant a une seule matière, dans une ou plusieurs classes (`affectations` : classe → [matière]).

| Collection | Contenu | Identifiant |
|---|---|---|
| `utilisateurs` | Élèves, enseignants, administrateurs | identifiant du compte |
| `bulletins` | Notes et résultats d'un élève | `élève_année_S1`, `_S2`, `_ANNUEL` |
| `statistiques_classe` | Classement publié d'une classe | `classe_année_S1`, `_S2`, `_ANNUEL` |
| `annonces`, `abonnements` | Annonces ; téléphones abonnés aux notifications | |
| `corbeille` | Archives supprimées, gardées 20 jours | `classe_année` |
| `config/annee_active` | Année scolaire en cours | |

### Ce qui est effacé de la base, et quand

| Sur le site | Dans la base |
|---|---|
| Enseignant supprimé | Compte et téléphones abonnés effacés tout de suite. Les notes saisies restent |
| Élève retiré | Réintégration possible 10 jours. Ensuite : compte, notes non clôturées, messages personnels et téléphones effacés |
| Élève parti en fin d'année | La même chose, un an après son départ |
| Annonce supprimée | Effacée tout de suite |
| Annonces d'une année passée | Effacées au nettoyage qui suit le passage d'année |
| Archive mise à la corbeille | Effacée après 20 jours |

- Le nettoyage se fait seul, une fois par jour, quand un administrateur ouvre le portail (règles v6 nécessaires).
- Les bulletins clôturés restent : ce sont les archives.
- L'adresse de connexion (Firebase → Authentication) est effacée quand la personne supprimée essaie de se reconnecter. Sinon, elle s'efface à la main : Firebase interdit à un site de supprimer la connexion d'une autre personne.
- Un message retiré par une famille, ou un texte d'aide fermé, n'est caché que sur son appareil.

Moyenne annuelle = (1er semestre + 2 × 2nd semestre) / 3. Après une clôture, personne ne peut plus modifier les notes depuis le site.
