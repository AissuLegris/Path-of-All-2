## Path of All 2 — v2.0.1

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
