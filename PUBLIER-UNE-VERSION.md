# Publier une version de Path of All 2

## Une seule fois : la clé de signature
Chaque mise à jour est signée. L'appli de tes potes refuse toute archive qui n'est pas signée par ta clé.

1. Ouvre `_cles-signature\cle-privee-mises-a-jour.txt` (sur ton PC, jamais sur GitHub) et copie la ligne.
2. Sur GitHub : dépôt **Path-of-All-2** > **Settings** > **Secrets and variables** > **Actions** > **New repository secret**.
3. Nom : `UPDATE_SIGNING_KEY`, valeur : la ligne copiée > **Add secret**.
4. Garde une copie de `_cles-signature` en lieu sûr (clé USB, coffre de mots de passe). Sans elle, plus aucune mise à jour possible pour les installations existantes.
5. Active la double authentification sur ton compte GitHub : qui contrôle le compte peut publier.

## À chaque version
1. Change le numéro dans `backend/app/main.py` (`version="2.0.1"`) et décris les nouveautés dans `NOTES-VERSION.md`.
2. Sur GitHub : **Actions** > **Path of All 2 - release Windows** > **Run workflow**, tape `2.0.1` > **Run workflow**.
3. Environ 15 minutes plus tard, la release apparaît dans **Releases** avec :
   - `PathOfAll2-Setup.exe` : l'installateur pour les nouveaux joueurs ;
   - `PathOfAll2-update.zip` et `.sig` : la mise à jour signée que l'appli télécharge toute seule ;
   - `SHA256.txt` : l'empreinte du Setup.exe.

## Pour tes potes
- **Première installation :** le lien `https://github.com/AissuLegris/Path-of-All-2/releases/latest`, puis `PathOfAll2-Setup.exe`. Windows peut avertir (programme non signé par Microsoft) : « Informations complémentaires » > « Exécuter quand même ».
- **Ensuite :** l'appli propose la mise à jour (Paramètres > Mises à jour), la vérifie et l'installe. Réinstaller par-dessus avec un nouveau Setup.exe marche aussi et garde les réglages.
