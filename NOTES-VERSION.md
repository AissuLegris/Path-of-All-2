## Path of All 2 — v2.0.5

- **« Importer » ouvre un sélecteur de build** :
  - la liste de tes builds enregistrés dans Path of Building 2, du plus récent au plus ancien ; un clic charge celui que tu veux ;
  - « Choisir un fichier .xml… » pour un build rangé ailleurs ;
  - une case pour coller un code PoB2, un lien pobb.in ou un guide Mobalytics (coller un lien dans la barre du haut marche toujours).
- **« Ouvrir Path of Building 2 »** dans ce sélecteur : il lance le PoB2 fourni avec l'appli (ou le tien). Mets ton build à jour, Ctrl+S, et il apparaît dans la liste, qui se rafraîchit toute seule.
- Textes de la barre d'import en français.

---

## v2.0.4

- **« Incorrect padding » en cliquant sur Importer** : avec un build chargé par Synchro PoB2, la barre affiche `pob2-local://<nom du build>`. Importer relit maintenant ce build enregistré au lieu d'échouer.
- Un texte qui n'est pas un code PoB2 donne un message clair : quoi coller (code d'export, lien pobb.in, guide Mobalytics) ou utiliser Synchro PoB2.

---

## v2.0.3

- **Les nouvelles versions s'annoncent à l'accueil** : un message en haut de l'appli, avec « Mettre à jour maintenant » (vérification de la signature, installation, redémarrage), « Voir les nouveautés » et « Plus tard ». La croix le masque jusqu'à la version suivante.
- Mise à jour plus fiable : l'ancien serveur est toujours arrêté et le nouveau revient à la même adresse, la fenêtre se recharge toute seule.
- Bouton GitHub et lien des nouveautés : ils mènent à Path of All 2 (et plus au projet d'origine).
- Paramètres > Mises à jour en français.

---

## v2.0.2

**Corrections**
- **« Failed to fetch » partout dans l'appli** : fermer l'overlay arrêtait le serveur que l'appli utilisait aussi. Le serveur reste maintenant actif ; pour libérer la mémoire, utilise « Arrêter Path of All 2 » dans le menu Démarrer.
- **Deux copies de l'appli** (une installée, une autre ailleurs) ne se mélangent plus : chacune utilise son propre serveur.
- **Le PoB2 fourni enregistre tes builds dans Documents**, comme le PoB2 officiel : l'appli les trouve avec **Synchro PoB2**. Il a aussi son raccourci dans le menu Démarrer (nouvelles installations).
- **Meilleurs nœuds** : les bonus de campagne (« Sisters of Garukhan », « Head of the Winter Wolf »…) ne sont plus proposés, ils ne coûtent pas de point.
- **Chat sans clé Gemini** : un message clair avec un bouton vers les Paramètres, au lieu d'une fausse erreur de surcharge.
- Nom « Path of All 2 » dans la fenêtre et l'en-tête du chat.
- Journal du serveur dans `backend\data\server.log`, pour diagnostiquer les problèmes.

---

## v2.0.1

**Correctif d'installation** : sur certains PC, le Setup.exe s'arrêtait à « Préparation de Python » avec le message `error: subprocess-exited-with-error`. Un des paquets Python n'était fourni que sous forme de source à compiler, impossible sans connexion ni outils de compilation. Tous les paquets sont maintenant fournis prêts à installer, et la fabrication vérifie une installation hors ligne complète avant de publier.

Si l'installation de la v2.0.0 a échoué chez toi : lance simplement ce nouveau Setup.exe, au même endroit. Il répare l'installation existante.

Accents corrigés dans les messages de l'installateur.

---

## v2.0.0

Première version tout-en-un : un seul `PathOfAll2-Setup.exe`, rien d'autre à installer (Python, Path of Building 2 et l'interface sont inclus).

**Nouveautés**
- **Meilleurs nœuds** (onglet Arbre passif) : ton PoB2 teste chaque nœud atteignable et classe le gain par point, avec le chemin en vert sur l'arbre.
- **Apport de chaque ligne** (overlay, sous la comparaison) : ce que rapporte chaque modificateur de l'objet, et la ligne à reforger en premier.
- **Classement des objets comparés** (overlay) : les objets regardés au marché, du meilleur au moins bon, par emplacement.
- **Assistant de craft** (onglet Craft) : choisis les modificateurs voulus, l'outil donne les étapes, les chances et le coût estimé de chaque méthode.
- **Chat IA gratuit** : Gemini (clé gratuite) ou IA locale, avec les seules fonctions de l'appli.
- **Interface en français**.
- **Mises à jour signées** : l'appli propose les nouvelles versions et vérifie leur signature avant d'installer quoi que ce soit.

Basé sur [Path of Assistant](https://github.com/ariftahab/path-of-assistant) 1.8.8 d'Arif Taha (licence MIT), avec le correctif de sécurité décrit dans `CORRECTIF-SECURITE.md`.
