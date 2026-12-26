# L'interface de Melvyn, sur Windows

> **Projet non officiel.** Il n'est ni affilié à T3 Tools, Inc., ni approuvé, ni maintenu par T3 Tools, Inc. C'est un fork non officiel basé sur le code source de T3 Code. L'app officielle est sur [t3.codes](https://t3.codes).

[Melvynx/t3code-custom](https://github.com/Melvynx/t3code-custom) ne s'installe que sur Mac. Ce fork ajoute l'installateur Windows et les mises à jour automatiques sur Windows. L'interface, le thème, les réglages et `/sous-chat` sont ceux de Melvyn, sans changement : voir [melvyn/README.md](../melvyn/README.md).

## Installer

Il faut Windows 10 ou 11 (x64), Git, [Node.js](https://nodejs.org) 22 ou plus récent et 6 Go libres. Dans PowerShell :

```powershell
git clone -c core.longpaths=true --depth 20 https://github.com/AkumaraDev/melvyn-interface-windows "$HOME\t3code-melvyn"
cd "$HOME\t3code-melvyn"
node melvyn/install-windows.mjs
node melvyn/auto-update-windows.mjs on
```

« T3 Code Melvyn » est ensuite dans le menu Démarrer, à côté de l'app officielle.

- L'installateur copie l'app officielle déjà présente sur le PC, ou télécharge la version officielle signée, puis modifie la copie. Il ne lance jamais l'installateur officiel.
- L'app officielle, ses données (`~/.t3`), les liens `t3code://` et le PATH ne changent pas. Seule exception : pendant que tu te connectes à ton compte T3, l'app prend ces liens (3 minutes au plus), puis les rend à l'app officielle.
- Les données sont dans `~/.t3-personal`. Les réglages existants, et un thème ou un skill que tu as modifié, sont gardés.

## Mises à jour automatiques

`node melvyn/auto-update-windows.mjs on [HH:MM] | off | status | now`

Une tâche planifiée cherche une nouvelle version de Melvyn chaque jour (12:30 par défaut) et à l'ouverture de session. Seules les versions construites et testées par le GitHub de Melvyn sont proposées. La nouvelle app est démarrée une fois sur ton PC, puis installée quand T3 Code Melvyn est fermé. L'app précédente reste dans `%LOCALAPPDATA%\t3code-melvyn\previous-app`.

Tes commits sont rejoués sur la nouvelle version. Des modifications sans commit, ou aux mêmes endroits que la nouvelle version, arrêtent la mise à jour et une notification te le dit.

Ton PC exécute donc du nouveau code du dépôt de Melvyn sans te demander à chaque fois. Coupe-les si tu préfères mettre à jour à la main.

Journal : `%LOCALAPPDATA%\t3code-melvyn\update.log`.

### Les versions de T3 sans attendre Melvyn

`node melvyn/auto-update-windows.mjs t3 on | off` (coupé par défaut)

Ton PC ajoute alors lui-même chaque nouvelle version stable de T3 Code sous l'interface de Melvyn. Il faut Claude Code, connecté à ton compte, et 10 Go libres.

- Quand T3 et l'interface ont changé les mêmes lignes, Claude les réunit. Il peut seulement lire et modifier une copie du code, pas lancer de commandes. Cela consomme ton forfait Claude.
- Les types, les tests des composants, le démarrage de l'app et l'affichage de la page dans Edge sont vérifiés avant l'installation. Au moindre échec, ton app ne change pas. Après trois échecs, cette version est laissée à Melvyn.
- Dès que Melvyn publie la même version, la sienne remplace ce travail.

## Modifier l'interface

Change le code, fais un commit, ferme T3 Code Melvyn, puis lance `node melvyn/install-windows.mjs`. L'interface est construite sur ton PC quand le code diffère de celui de Melvyn.

## Désinstaller

`node melvyn/auto-update-windows.mjs off`, puis supprime `%LOCALAPPDATA%\Programs\T3 Code Melvyn`, `%LOCALAPPDATA%\t3code-melvyn`, `~\t3code-melvyn`, le raccourci du menu Démarrer et `~\.t3-personal` (tes conversations).

## Licence

Le code source est sous [licence MIT](../LICENSE), copyright T3 Tools Inc. Les noms et logos T3 appartiennent à T3 Tools, Inc. : voir [TRADEMARK.md](../TRADEMARK.md).
