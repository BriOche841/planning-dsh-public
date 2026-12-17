# Planning DSH

Copie publique du Planning DSH v0.38. Cette application web statique prépare des rotations, calcule les affectations et permet de gérer les absences. Les personnes préremplies sont des exemples.

## Démarrer en local

```sh
python3 -m http.server 8876 --bind 127.0.0.1
```

Ouvrir http://127.0.0.1:8876/. Rien à compiler. Le navigateur stocke les données localement ; aucun compte ni stockage serveur n’est nécessaire. Les exports JSON versionnés permettent de transférer un planning. Cette version accepte les exports créés à partir de la v0.38 au format v1, pas les anciens exports non versionnés.

## Lire ou tester le code

- `index.html` et `assets/planning.css` : interface.
- `assets/rotation.mjs` : calcul des rotations et statistiques.
- `assets/configuration.mjs` : validation des exports et sauvegardes.
- `assets/planning.mjs` : interaction avec l’interface.
- `node --test tests/planning.test.mjs` : tests sans dépendance.
- Pour le test navigateur, lancer le serveur local puis `node tests/browser-smoke.mjs` avec Playwright disponible.

Les absences masquent les cellules mais ne changent pas les affectations prévues dans les statistiques. Garder le témoin d’export v1 compatible. Utiliser uniquement des données fictives pour les exemples, rapports et tests.

La dépendance html2canvas est fournie avec sa [licence MIT](assets/vendor/html2canvas-license.txt). Aucune licence de réutilisation n’est ajoutée au code du projet.
