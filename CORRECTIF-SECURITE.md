# Correctif de sécurité local (18/12/2026)

Copie de `ariftahab/path-of-assistant`, commit `f52a4a0`, auditée puis modifiée (devenue Path of All 2).

## Ce qui a changé

- **Aucun agent IA n'est lancé.** `CLI_PROVIDER=none` est la valeur par défaut (`backend/app/config.py`, `backend/.env`). Le chat intégré répond qu'il est désactivé, et aucun processus d'IA n'est démarré, même si un `CLI_FALLBACK_PROVIDER` est réglé (`backend/app/agent.py`, `_plan_cli_attempts`).
- **Options d'auto-approbation retirées** pour tous les moteurs, au cas où l'un d'eux serait réactivé plus tard :
  - `--dangerously-skip-permissions` (agy, claude) ;
  - `--yolo` (gemini, qwen) ;
  - `--force` (cursor) ;
  - `--allow-all-tools` (copilot) ;
  - `--dangerously-allow-all` (amp).

  OpenCode refuse désormais tous les outils par défaut, et Goose démarre en mode `chat`, sans outils.
- **Traduction des objets français sans IA** : `translate_item_offline` essaie toutes les tables `backend/data/item_text_<langue>.json` disponibles. La table française se génère à partir des fichiers du jeu (voir plus bas).
- **Tests ajoutés** : `backend/tests/test_security_patch.py`.

## Fichiers volontairement non copiés

`.git/`, `.github/`, `docs/` (le site web du projet), `backend/evals/` (scripts d'évaluation de l'auteur, inutiles à l'usage), ainsi que `CLAUDE.md`, `AGENTS.md`, `.claude/` et `.agents/`. Ces quatre derniers sont des consignes pour agents de code : elles ne servent pas à l'utilisation et se chargeraient automatiquement si un agent était ouvert dans ce dossier.

## Générer la table française (nécessite Node.js)

Dans un dossier vide, crée un `config.json` comme décrit dans `backend/scripts/update_item_translations.py`, avec `"translations": ["English", "French"]`. Lance ensuite `npx pathofexile-dat`, puis :

    backend\.venv\Scripts\python.exe backend\scripts\update_item_translations.py --export-dir <ce dossier> --language French

## Ajouts du 18/12/2026 (après installation)

- `backend/tests/test_screenshot_uploads.py` : un test supposait l'agent `agy` par défaut ; il configure maintenant `agy` lui-même (152/152 tests passent).
- `backend/app/item_text_table.py` : la lettre de châsse `S` est acceptée telle quelle (« Châsses: S » devient « Sockets: S »). Sans ce correctif, tout objet avec châsses échouait à la traduction hors ligne.
- `backend/data/item_text_french.json` : générée depuis les fichiers du jeu (Steam). Pour la régénérer après une mise à jour de PoE 2, relancer `toutes-les-langues.ps1`.
- `backend/mcp_server.py` (outil `poe2_parse_items`) : traduit d'abord l'objet copié avec la table du jeu (français, turc), puis l'analyse. Sans IA.
- `backend/app/main.py` (`/api/overlay/compare-item`) : l'overlay compare le texte traduit en anglais, pour qu'un objet français trouve son emplacement (plus de « Unmatched »).
- Ajout « Valeur marché » : `backend/app/item_value.py` + route `/api/overlay/price-item` (`backend/app/main.py`) + bouton dans `frontend/src/components/OverlayHUD.tsx` (remplace le bouton « Ask AI Strategist »). Interroge le site de trade officiel via le module existant `trade_price.py` (limite de requêtes respectée, cache 5 min). Tests : `backend/tests/test_item_value.py`.
- Actualisation automatique : l'overlay vérifie toutes les 5 secondes la date du build PoB2 le plus récent et se recharge tout seul après un Ctrl+S dans PoB2 (`OverlayHUD.tsx`, `api.ts`).
- Talismans : la table française garde les noms identiques dans les deux langues (« Talismans »), et la comparaison range les talismans en arme (`backend/scripts/update_item_translations.py`, `backend/app/item_compare.py`, table régénérée).
- Sets d'armes : la lecture du build PoB2 suit le set d'armes actif (« Weapon 1 Swap » = set 2) et, s'il est vide, prend l'autre set qui contient une arme (`backend/app/pob_parser.py`).
- Toutes les langues du jeu : détection d'un objet copié quelle que soit la langue (deux-points pleine largeur des clients asiatiques compris), virgules décimales acceptées, langue choisie d'après la première ligne de l'objet, tables chargées une seule fois (`item_parser.py`, `item_text_table.py`, `item_translate.py`). Les tables se génèrent avec `toutes-les-langues.ps1`. Tests : `backend/tests/test_multilang.py`.
- Tables générées pour 10 langues (français, allemand, espagnol, portugais, russe, thaï, japonais, coréen, chinois traditionnel, turc) ; le chinois simplifié n'existe pas dans le client Steam. Générateur : les libellés « Classe d'objet » et « Rareté » du jeu priment sur les textes voisins (cas du coréen).
- Taille réglable : largeur et hauteur du volet et du panneau de comparaison, réglables dans l'onglet Build & HUD et mémorisées dans `overlay_settings.json` (`overlay_app.py`, `OverlayHUD.tsx`).
- Poignées de redimensionnement sur les bords libres du volet et de la comparaison (le bord ancré ne bouge pas) ; verrou du mini HUD : maintenir Ctrl rend le HUD cliquable pour cliquer sur le cadenas et déverrouiller (`overlay_app.py`, `OverlayHUD.tsx`).
- Uniques : le texte d'ambiance (sans chiffre) est ignoré, et les prérequis sans niveau (« Prérequis : 10 Dextérité ») sont traduits, dans toutes les langues (`item_text_table.py`, `item_translate.py`).

## Onglet « Ventes » (file de vente) — LOCAL PATCH: sale queue

- `backend/app/sell_queue.py` (nouveau) : file en mémoire, 60 objets max, estimation un par un via `price_item` (même limite de requêtes que « Valeur marché », attente automatique si le site de trade limite).
- `backend/app/main.py` : routes `/api/overlay/sell-queue*` ; dans `/api/overlay/compare-item`, seule une copie `source == "clipboard"` **avec le mode vente activé** part dans la file. Mode désactivé à chaque démarrage : la comparaison reste inchangée par défaut ; le raccourci de comparaison (`source == "hotkey"`) et le collage manuel comparent toujours.
- `backend/overlay_app.py` : une copie mise en file n'ouvre pas la fenêtre de comparaison.
- `backend/app/item_value.py` : un prix en chaos (≥ 1) compte comme « À mettre en vente ».
- `frontend` : onglet « Ventes », interrupteur « Mode vente », Actualiser, Vider, badge dans le mini HUD.
- Aucune lecture automatique de l'inventaire ni envoi de touches au jeu : le joueur fait lui-même Ctrl+C sur chaque objet.
- Tests : `backend/tests/test_sell_queue.py`. Sauvegarde des fichiers d'origine : `_install/sauvegarde-ventes/`.

## Lignes « not in the game text table » — LOCAL PATCH: unknown lines / any space

- `backend/scripts/update_item_translations.py` : exporte aussi les lignes de propriétés de ClientStrings (récupération des flacons, charges, « Clic droit pour boire… », etc.) → `display_templates` / `display_lines` ; tables des 10 langues régénérées depuis `_export_textes_jeu/`.
- `backend/app/item_text_table.py` : utilise ces lignes ; « Octroie l'Aptitude : Niveau N <compétence> » garde le nom de la compétence ; n'importe quel espace (normal, insécable) correspond à n'importe quel espace.
- `backend/app/item_translate.py` : une ligne encore inconnue **hors de l'en-tête** est ignorée et signalée (`dropped`) au lieu de bloquer tout l'objet ; un en-tête inconnu (classe, rareté, type de base) bloque toujours.
- `backend/app/main.py` : la fiche de comparaison affiche les lignes ignorées en avertissement. `item_value.py` les renvoie (`dropped_lines`).
- Tests : `backend/tests/test_unknown_lines.py`, `test_item_translate.py` mis à jour.

## Mise à jour

- `mise-a-jour.vbs` (double-clic) lance `mise-a-jour.ps1` : arrêt du serveur, tests, reconstruction de l'interface seulement si `frontend/src` a changé, relance de l'overlay, bilan affiché dans une fenêtre et dans `mise-a-jour-log.txt`. Il remplace les anciens scripts `maj-*.ps1` et `etape3.ps1`.

## Chat IA sans abonnement : Gemini ou IA locale (21/12/2026) — LOCAL PATCH: native AI

- `backend/app/native_ai.py` (nouveau) : l'appli appelle elle-même une API de chat compatible OpenAI, avec appel de fonctions :
  - `gemini_api` : `https://generativelanguage.googleapis.com/v1beta/openai`, clé gratuite Google AI Studio (`GEMINI_API_KEY`) ; modèle par défaut = le « flash » le plus récent (pas « lite ») ;
  - `local_api` : serveur local (llama.cpp `:8080/v1`, Ollama `:11434/v1`, LM Studio `:1234/v1`), `LOCAL_AI_URL`.
- **Liste blanche de fonctions** exécutées par l'appli elle-même : `tree_search`, `tree_path`, `tree_nearby`, `wiki_search`, `wiki_page`, `wiki_items`, `wiki_skills`, `gems`, `pob_build`, `trade_link`, `trade_price`. Tout autre nom est refusé. Pas de terminal, pas de fichiers, pas de recherche web libre. 8 tours d'appels max par réponse.
- **Les agents en ligne de commande ne sont jamais lancés** (agy, codex, claude, opencode, cursor, copilot, qwen, amp, goose) : `native_ai.AGENT_CLIS_ALLOWED = False` ; `_plan_cli_attempts` ne les planifie pas, `_run_cli_turn` refuse de démarrer un programme, `cli_models` n'exécute aucun programme pour lister les modèles. Seuls `none`, `gemini_api`, `local_api` peuvent être choisis (`app_settings.py`, refus 403 sinon). Les tests de l'auteur lèvent ce verrou uniquement dans `tests/conftest.py` pour tester sa logique avec de faux programmes.
- Paramètres de l'appli : champ « Clé API Gemini » (jamais renvoyée à la page, enregistrée dans `backend/data/app_settings.json`), « Adresse de l'IA locale » (http/https seulement).
- Traduction d'objet : si l'IA ne répond pas (quota, réseau), retour à la table du jeu (lignes inconnues ignorées).
- Le prompt système remplace la section « outils shell » par la liste des fonctions.
- `backend/.env` : `CLI_PROVIDER=none` reste la valeur par défaut ; le choix fait dans les Paramètres prime.
- Tests : `backend/tests/test_native_ai.py`, `test_app_settings.py`, `test_models.py`, `test_security_patch.py`.

## Version française (21/12/2026) — LOCAL PATCH: French version

- Langue de l'interface : français par défaut (`app_settings.py`, `lib/i18n.tsx`), modifiable dans les Paramètres.
- Overlay et fiche de comparaison traduits (`useTr()` dans `lib/i18n.tsx`, `OverlayHUD.tsx`, `ComparisonCard.tsx`) ; l'anglais reste affiché si une autre langue est choisie.
- Liens « Support me » retirés (`ChatInterface.tsx`, `SettingsModal.tsx`, `OverlayHUD.tsx`, `overlay_app.py`, `settings.ts`, `README.md`).

## Path of All 2 : installateur tout-en-un et mises à jour signées (27/12/2026) — LOCAL PATCH: signed updates

- **Mises à jour réactivées, mais signées.** Le programme de mise à jour (`backend/app/updater.py`) ne télécharge que les versions publiées sur `AissuLegris/Path-of-All-2`, puis l'archive `PathOfAll2-update.zip` et sa signature `.sig`. Il vérifie la signature Ed25519 avec la clé publique écrite dans le code (`UPDATE_PUBLIC_KEY_B64`) **avant d'écrire le moindre fichier**. Archive modifiée, non signée ou signée par une autre clé : refusée. Une ancienne archive signée ne peut pas passer pour une nouvelle version (le numéro de l'archive doit être celui annoncé). L'archive source non signée de GitHub (zipball) n'est plus jamais installée.
- **La clé privée** reste chez le propriétaire du projet (`_cles-signature/`, exclu de git et des paquets) et dans le secret GitHub `UPDATE_SIGNING_KEY` qui signe les versions (`installer/sign_update.py`, qui vérifie aussi que la clé correspond à celle de l'appli).
- **Installateur tout-en-un** (`installer/PathOfAll2.iss`, `installer/stage_release.py`, `.github/workflows/release.yml`) : Python 3.12, les paquets Python (installés hors ligne par `installer/premier-lancement.ps1`), l'interface déjà construite et Path of Building 2 (dernière version officielle, licence MIT) sont inclus. Installation par utilisateur, sans droits administrateur. Le PoB2 du joueur passe en premier s'il en a un (`pob_engine.find_pob2_install`).
- Les dossiers `python/`, `pob2/`, `wheels/` et `_cles-signature/` ne sont jamais touchés par une mise à jour.
- Tests : `backend/tests/test_updater.py` (archive signée installée ; archive modifiée, non signée ou d'une autre clé refusée ; ancienne archive refusée).

## Nouvelles fonctions (27/12/2026)

- **Meilleurs nœuds** (`app/best_nodes.py`, `poa_best_nodes` dans `headless.lua`) : PoB2 ajoute chaque nœud atteignable puis tout le chemin, comme son infobulle ; classement par gain par point.
- **Apport de chaque ligne** (`app/mod_impact.py`, `poa_mod_impact`) : l'objet comparé recalculé sans chacune de ses lignes ; ordre de reforge.
- **Classement des objets comparés** (overlay, `CompareHistory.tsx`).
- **Assistant de craft** (`app/craft.py`, `poa_mod_pool`) : modificateurs possibles d'une base selon PoB2 ; chances exactes sur un modèle des règles du jeu (1+1 affixes en magique, 3+3 en rare, une seule famille à la fois) ; cours des monnaies depuis poe.ninja (cache 1 h). PoE 2 ne publie pas les vraies chances d'apparition : sans `backend/data/craft_weights.json`, chaque palier compte autant, et l'interface le signale.

