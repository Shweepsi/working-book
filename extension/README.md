# Working Book — extension d'import Operator Mashup

Envoie le rapport PMS230 vers Working Book **sans copier-coller et sans clic**,
depuis Mingle.

## Pourquoi une extension

Dans Mingle, la grille M3 est servie par un **autre domaine** que
`mingle-portal`. La politique d'origine unique interdit à toute page ordinaire
de lire le contenu d'un cadre d'un autre domaine. C'est une protection du
navigateur, pas un défaut de programmation : aucune astuce écrite dans la page
ne la contourne.

Une extension a une capacité que rien d'autre n'a : `all_frames`. Le navigateur
exécute une copie du script **à l'intérieur** du cadre de la grille, où la
lecture est légitime. D'où : aucune copie manuelle du rapport, un déclenchement
en un clic ou automatique, et un envoi qui part du service worker, hors de
portée de la CSP du portail.

Là où les extensions sont interdites, il reste le copier-coller dans Working
Book → Schedule → **Importer**.

## Installation

1. Récupérer le dossier `extension/` sur le poste (copie locale ou dézippage).
2. Dans Edge : `edge://extensions` — dans Chrome : `chrome://extensions`.
3. Activer **Mode développeur**.
4. **Charger l'extension non empaquetée**, puis désigner le dossier `extension/`.
5. C'est prêt : les **deux adresses de serveur** — production et dev — les
   critères et les autorisations d'accès sont livrés avec l'extension.

Pour les changer — ou simplement vérifier — clic droit sur l'icône →
**Options**, puis **Tester la connexion**. Chaque adresse est testée à part et
répond pour elle-même ; `connexion correcte` sur les deux lignes confirme que
tout est en place. Une adresse *différente* de celles livrées demande une
autorisation au navigateur, à accepter au moment d'enregistrer.

## Les deux serveurs

Le même rapport part vers **production et dev**, en parallèle, à chaque page.
C'est le réglage d'usine et il n'y a rien à faire pour l'obtenir.

La raison est simple : les deux Workers font tourner le même code sur leur
propre base D1, et un import qui n'atteignait que la production laissait la
base dev vieillir. Toute vérification faite là-bas commençait alors par
recopier à la main une journée de schedules — un travail entier pour retrouver
un état que l'import venait de produire à côté. Le second envoi coûte une
requête par page, faite en même temps que la première : l'exécution n'attend
pas plus longtemps.

La **première** adresse de la liste est la référence. C'est son décompte que la
pastille affiche et c'est elle seule qui décide si l'exécution a réussi : ce
pour quoi on importe, c'est la production. Une adresse suivante en échec est
**nommée** dans le récapitulatif — « Serveur secondaire en échec :
working-book-api-dev… » — et l'exécution passe en orange sans être déclarée
manquée. Nommée plutôt que comptée, parce qu'un miroir qui décroche ne se voit
nulle part ailleurs : à l'écran, la production paraît parfaitement importée.

Les options acceptent une adresse par ligne : en retirer une, en ajouter une
troisième, ou inverser l'ordre pour importer d'abord vers dev le temps d'un
essai.

## Le panneau

Cliquer l'icône ouvre un panneau qui affiche, avant tout lancement, **la fenêtre de
dates** calculée pour aujourd'hui. L'installation et le centre de charge ne
changent jamais : ils se lisent dans les options. Plus la version chargée — utile pour savoir d'un
coup d'œil si le poste tourne bien sur la dernière build. Les adresses des
serveurs, elles, ne sont pas répétées ici : elles se lisent dans les options,
qui en sont la source.

Deux boutons, selon ce qu'on veut :

- **Lancer la recherche** s'arrête après avoir préparé la grille — critères
  remplis, Search pressé, pagination élargie — et **n'envoie rien** ;
- **Rapport auto**, en dessous, enchaîne tout, jusqu'à l'envoi.

Le second n'est pas une exécution amputée : le chemin est le même, seul l'envoi
est retenu. C'est aussi le seul des deux qui reste disponible sans adresse de
serveur configurée, puisqu'il ne touche que l'écran Mingle.

Une précaution y est attachée : préparer une grille sans l'envoyer devrait être
défait par l'envoi automatique, qui verrait la grille changer une seconde plus
tard et posterait ce qu'on venait justement de retenir. L'exécution enregistre
donc l'empreinte du rapport **sans l'envoyer**, ce qui le fait passer pour déjà
vu.

Pendant l'exécution les deux boutons se verrouillent, seul celui qui a été
pressé change de libellé et tourne, et le panneau compte les pages et les
lignes ; à la fin il affiche
un **verdict**, pas le récapitulatif :

- **Terminé OK** — suivi du résultat, « 651 lignes importées », puis du nombre
  de pages, sur la même ligne ;
- **Terminé — avertissement** — l'import a eu lieu, mais quelque chose mérite
  un regard : lignes ignorées (le serveur n'a pas pu les lire), pages refusées
  par le serveur, serveur secondaire en échec, terminés non inclus. Les raisons suivent, en quelques mots ;
- **NOK** — rien n'a atteint le rapport : écran PMS230 absent, recherche non
  lancée, toutes les pages refusées, exécution interrompue.

Le détail (critères écrits, pager, attentes page par page) n'a rien à faire
dans un coup d'œil : il reste dans l'infobulle et dans les options. Fermer le panneau **n'interrompt rien** : le rouvrir reprend
la progression là où elle en est.

Fermer le **navigateur**, en revanche, interrompt tout — et la progression
enregistrée, elle, survit sur le disque. Longtemps, le panneau la relisait au
lancement suivant et s'ouvrait sur « Import en cours… », boutons verrouillés,
sans issue : seule une exécution terminée efface cette trace, et un bouton
verrouillé n'en lance aucune. Deux verrous s'en chargent désormais : au
démarrage du navigateur toute progression trouvée est effacée — aucune
exécution ne peut lui avoir survécu — et le panneau ignore de lui-même une
progression restée muette plus de dix minutes, au cas où le worker serait mort
seul, sans redémarrage pour balayer derrière lui.

Déclarer ce panneau a un prix, assumé : le navigateur cesse alors d'émettre
l'événement de clic sur l'icône, donc le clic ouvre le panneau au lieu de
lancer directement. Le lancement passe par le bouton.

L'enchaînement complet, lui, est inchangé :

1. **la recherche** — les quatre critères sont remplis puis Search est pressé ;
2. **l'agrandissement de la page** — la pagination est poussée à son maximum,
   ce qui décide de ce qui sera lu ;
3. **l'envoi** du rapport affiché ;
4. **la boucle** — page suivante, envoi, jusqu'à la dernière page ;
5. **le retour en page 1**, pour laisser l'écran comme il a été trouvé ;
6. **le récapitulatif**.

La pastille sur l'icône suit la même exécution : elle compte les pages, puis
affiche le nombre de lignes importées. Le récapitulatif se conserve à deux
endroits — le survol de l'icône et les options sous **Dernière exécution**.
Le panneau, lui, n'en montre que le verdict à la fin de l'exécution et ne
garde pas trace des précédentes.

Le décompte est celui que le **serveur** a effectivement enregistré, pas le
nombre de lignes que la grille affichait : les deux diffèrent dès qu'une ligne
ne se décode pas, et annoncer le second reviendrait à revendiquer un import qui
n'a pas eu lieu.

Pendant tout ce temps l'envoi automatique est suspendu — c'est l'exécution qui
possède les envois, sans quoi l'observateur reposterait chaque page une seconde
fois, et une fois le rapport précédent avant même que la recherche n'aboutisse.

Sur une page sans formulaire de recherche, le lancement retombe sur l'ancien
comportement : envoyer la grille affichée, telle quelle.

## Utilisation

Ouvrir l'Operator Mashup, cliquer l'icône, puis **Rapport auto**. C'est tout.

Rien ne part jamais tout seul d'une grille qu'on regarde : consulter le rapport
dans Mingle n'envoie rien. L'import est toujours demandé — par le bouton, ou
par la recherche automatique si elle est activée.

La pastille sur l'icône indique le résultat :

| Pastille | Sens |
| --- | --- |
| vert, un nombre | lignes importées |
| orange, un nombre | importées côté référence, mais un serveur secondaire a refusé |
| orange `0` | rapport lu mais aucune ligne décodée — le rapport stocké n'est pas touché |
| orange `vide` | aucune grille trouvée dans l'onglet |
| rouge `config` | aucune adresse de serveur renseignée |
| rouge `rés.` | serveur injoignable |
| vert `…` puis un chiffre | exécution en cours, le chiffre est la page atteinte |
| orange `form` | aucun écran PMS230 ouvert |
| orange `crit.` | un critère est resté vide — rien n'a été lancé |

Le panneau et le survol de l'icône donnent tous deux le détail de la dernière
exécution. Les réglages ne sont pas dans le panneau : clic droit sur l'icône →
**Options**. On y va une fois, ou jamais.

## Recherche automatique

L'extension peut aussi **remplir les critères et appuyer sur Search** elle-même,
pour que le rapport se rafraîchisse sans personne devant l'écran.

Dans les options, cocher **Relancer la recherche périodiquement** et régler :

| Réglage | Valeur d'usine | Sens |
| --- | --- | --- |
| Toutes les | `15` | minutes entre deux recherches |
| Facility | `221` | installation |
| Work Center | `COATER` | centre de charge |
La pagination n'est pas réglable, et c'est délibéré : il n'y avait qu'une seule
bonne réponse — le maximum proposé, puis toutes les pages — et l'exposer n'a
jamais produit qu'une valeur oubliée qui cassait un import plus tard.

La grille est réglée sur **5 lignes par page** par défaut, et le rapport est lu
sur ce que la grille a réellement affiché. Cette pagination décide donc de ce
qui est importé, pas seulement du confort de lecture. Après chaque recherche,
l'extension pousse le sélecteur de pagination à la plus grande valeur proposée
par l'écran — 50 dans la liste actuelle.

Ce sélecteur est un contrôle Soho comme les autres : le `<select>` est masqué
et le texte « 5 Records per page » est peint dans un bloc voisin, pas à
l'intérieur. L'extension part donc de ce texte et remonte jusqu'au premier
`<select>` entièrement numérique.

Sur la grille PMS230, ce contrôle n'est **pas un `<select>` du tout** : c'est un
bouton qui ouvre un `ul.popupmenu`. Il n'y a donc rien où écrire — l'extension
l'ouvre et clique l'entrée, comme le ferait un opérateur. Si la valeur demandée
n'est pas au menu, elle prend la plus grande et le dit.

Deux garde-fous, appris à la dure. L'écran conserve **d'autres grilles
masquées** — une recherche PMS060 entre autres — chacune avec son propre
« Records per page » : seuls les pagers réellement affichés sont considérés.
Et un menu de taille de page **offre un choix**, donc un `<select>` à option
unique est écarté. Sans ces deux règles, `50` partait dans le pager d'une
grille invisible et vide, était rapporté comme accepté, pendant que la grille
visible restait à 5 lignes. Elle attend la pagination jusqu'à 20 s après
le clic sur Search, puisqu'elle n'est dessinée qu'au retour des lignes.

### Dépasser le maximum du menu

Le menu s'arrête à 50. Sur un `<select>`, une valeur supérieure peut être
ajoutée au contrôle et relue après coup — si l'écran la refuse, les options le
disent, car un plafond silencieux est un import tronqué sans avertissement.
Sur PMS230 le contrôle est un menu, où seule une entrée existante se clique :
50 y est le maximum réel.

Le **parcours des pages**, lui, n'a aucun plafond. L'extension envoie une page,
demande la suivante, et **attend que la grille ait réellement changé** avant de
lire — attendre qu'elle se stabilise ne suffit pas, puisqu'elle est déjà immobile
pendant l'aller-retour serveur : le parcours s'arrêtait alors au bout de deux
pages sur trente, croyant être arrivé au bout. Il s'arrête pour de bon quand un
clic ne change plus rien. Chaque envoi s'ajoute et une ligne revue est mise à
jour, jamais dupliquée, donc un recouvrement est sans conséquence. Réglé sur 20
pages, `1` pour désactiver.

Les dates **ne sont pas réglables** : `-14` / `+60` jours depuis aujourd'hui,
fixés dans `config.js` (`WB_WINDOW`). Tous les postes demandent ainsi la même
fenêtre, et une valeur enregistrée par une ancienne version des options n'est
plus lue. Ce sont des **décalages**, pas des dates fixes : les deux semaines écoulées
et les deux mois à venir, recalculés chaque jour. Une date en dur
serait juste le premier jour et fausse tous les suivants, sans que personne s'en
aperçoive. Un critère laissé vide n'est pas écrit : l'écran garde sa valeur.

**« Incl. Completed » est coché avant chaque recherche** : le rapport couvre
toute la fenêtre, schedules terminés compris, quel que soit l'état dans lequel
le dernier opérateur a laissé la case. Le compte-rendu le dit à chaque
exécution (« Terminés inclus », ou en avertissement si la case n'a pas été
trouvée ou n'a pas pu être cochée).

**Chaque exécution est notée sur le serveur** (2.9.0) : le compte-rendu
complet, tel que l'infobulle et les options le montrent, avec les attentes page
par page et la chronologie de la grille, part avec la version de l'extension et
ce qui l'a lancée (alarme, bouton). Avec les pages brutes que le serveur garde
déjà, une lecture qui s'est mal passée se diagnostique sans capture d'écran.

**Les lignes que M3 ne rapporte plus sont retirées** à la fin d'un parcours
complet. Un import ajoute ou met à jour les lignes. Sans ce retrait, un MO que M3 a
remplacé, découpé ou annulé (1000229251, 232 lites, découpé en 1000230291
pour 116) restait dans le Schedule à 0 produit, indéfiniment. Une ligne enregistrée est
retirée quand ces quatre conditions sont réunies :

- le parcours a lu toutes les pages annoncées par le pager, sans page refusée
  ni ligne ignorée, et avec « Incl. Completed » coché ;
- il a vu le schedule de la ligne, dans le même Work Center ;
- il n'a pas vu son MO ;
- la date de début de la ligne est entre From et To (dates saisies par l'extension), ou elle n'a jamais été lue.

Garde-fou : si plus de 30 lignes, ou plus de la moitié d'un schedule (au-delà
de 2), manquent en une fois, rien n'est retiré. Une telle perte en une fois
ressemble plus à une grille mal lue qu'à des MO annulés. Un MO que le parcours a
revu dans un autre schedule ne compte pas : M3 l'a déplacé, il est retiré de
l'ancien schedule quel que soit leur nombre (2213000922, novembre 2026 : 7 MO
sur 10 passés dans 2213000930 et 2213000932). Le verdict passe alors
en orange (« N lignes absentes de PMS230, non retirées »). Quand le nettoyage
n'a pas pu se faire (lecture incomplète, case non cochée…), le compte-rendu
dit pourquoi.

Un MO replanifié au-delà de la date To sort donc du Schedule. Il revient au
premier import où il est de nouveau dans la fenêtre. Le compte-rendu
nomme les MO retirés.

L'onglet Mingle doit rester ouvert et la session Infor valide — l'extension
pilote la page de l'opérateur, elle ne se connecte pas à Infor.

### Comment les champs sont retrouvés

Par **le libellé affiché** (« Facility », « Work Center », « From Start Date »,
« To Start Date », « Search »), jamais par un identifiant : Infor les génère et
les change d'une version à l'autre, les libellés non.

La recherche part **du texte** de l'écran et remonte au contrôle qui le porte,
plutôt que de demander son texte à chaque élément de la page. La différence ne
se voit pas — les mêmes champs sont trouvés — mais elle se sent : le formulaire
est re-résolu à chaque écriture et, pendant qu'Angular reconstruit une liste,
toutes les 150 ms. Fait dans l'autre sens, ce travail occupait plus du tiers du
fil d'exécution de l'onglet et figeait la grille que l'extension attendait.
Le détail et les mesures sont dans `docs/audits/audit-performance-extension.md`.

### Ce que l'extension ne réécrit pas

Un champ qui affiche déjà la bonne valeur est **laissé tel quel**. Ce n'est pas
une optimisation : écrire Facility fait recharger la liste des Work Centers, qui
reste vide le temps de l'aller-retour. Ne pas toucher un champ déjà juste évite
la cascade entière.

Quand une écriture est nécessaire, l'ordre est Facility d'abord, puis Work
Center — et l'extension **attend** que la liste se soit repeuplée avant d'y
écrire, jusqu'à 8 secondes.

Les contrôles sont **re-résolus entre chaque écriture**. Angular reconstruit la
liste des Work Centers quand Facility change : l'ancien élément est détaché du
document, et une référence gardée du début de l'exécution ne pointe plus sur
rien. C'est ce qui obligeait à lancer la recherche deux fois — le premier
passage s'arrêtait après Facility, le second réussissait parce que Facility
était déjà bon et que rien n'était reconstruit.

Enfin, Search n'est cliqué que si les quatre critères sont effectivement
renseignés au moment du clic. Un formulaire incomplet ferait répondre à l'écran
*Facility, Work Center and Start Dates must be entered* et viderait la grille ;
mieux vaut ne rien lancer et dire quel champ manque.

### Si un critère reste vide

Le message des options nomme le champ fautif. Le plus souvent c'est une valeur
absente de la liste : la choisir **une fois à la main** dans Mingle suffit —
l'extension la reconnaîtra ensuite comme déjà correcte et cessera d'y toucher.

Chaque critère est cherché **entre son propre libellé et le suivant**, et un
élément déjà attribué à un critère ne peut pas l'être à un second. Sans cette
double borne, un contrôle non standard — Work Center en est un — était sauté et
le critère héritait de l'input du voisin : deux critères sur un même champ,
`5/5 reconnus` affiché, et rien d'écrit dans le bon.

Dans sa zone, l'extension prend le champ de formulaire s'il y en a un ; sinon
elle **descend dans le conteneur** jusqu'au contrôle qu'il enveloppe, y compris
à travers un shadow DOM.

L'écran est bâti sur l'Infor Design System (Soho), qui **masque le `<select>`
natif** et dessine par-dessus un `div[role=combobox]`. Le select masqué reste le
contrôle : c'est lui qui porte les options et la valeur lue au moment du Search.
Un `<select>` pourvu d'options est donc retenu même invisible — l'exiger visible
faisait retomber Work Center sur le `div` décoratif, qui n'a aucune valeur.

Les libellés `for` ne sont suivis que s'ils pointent dans la zone du critère :
sur cet écran les deux libellés de date portent le même `for="endDate"`.

Un contrôle introuvable est rapporté **manquant** plutôt que remplacé par son
voisin, et le récapitulatif nomme le critère fautif : « Recherche non lancée —
workCenter vide ». C'est le seul diagnostic qui reste, et le seul dont on ait
besoin une fois l'écran compris.

## Garde-fous

- **Attente de la page** (depuis 2.4) : plus de minuterie, une page est lue
  sur des signaux, avec un seul plafond de 20 s. Mesuré sur PMS230 : 4 pages
  en ~7 s, contre ~13 s avec l'ancienne attente fixe de 2 s par page.
  - *La recherche d'abord.* Relancer Search laisse l'ancienne grille à l'écran,
    complète en apparence, jusqu'à la réponse — et une recherche aux critères
    inchangés redessine le même texte. Un observateur est donc posé **avant**
    le clic : la page 1 n'est lue qu'une fois des lignes (`<tr>`) redessinées
    depuis ce clic, **après la réponse de la requête** que la frame a envoyée
    (les entrées `resource` se lisent depuis le content script). Pour que rien
    d'autre ne repeigne la grille entre-temps, la taille de page est réglée
    **avant** Search quand un pager est déjà là, et jamais re-cliquée si elle
    est déjà bonne.
  - *Sans requête visible* (canal de données invisible depuis la frame), le
    redessin seul est cru, sous l'ancienne règle des 2 s de calme ; et le
    parcours n'est déclaré fini que 6 s après le clic : un redessin ou une
    page 1 qui ne se lit plus comme celle importée d'ici là, c'est la réponse
    arrivée en retard, et le parcours est refait.
  - *Chaque page* : lignes redessinées depuis le clic « suivant », numéro de
    page attendu affiché, pas d'indicateur d'occupation, autant de lignes que
    le pager en annonce (sur la dernière page, dont le pager ne dit pas le
    nombre de lignes, le numéro atteint tient lieu de compte), 300 ms sans
    mutation structurelle (le survol de la souris ne compte pas).
  - *Le numéro de page fait foi* : le parcours s'arrête avant de cliquer sur
    la dernière page (sur PMS230, « suivant » reste cliquable et repart en
    page 1), ne relit jamais un numéro déjà lu, et si le numéro **régresse**
    en cours de route — la grille remise en page 1 par une réponse tardive —
    il repart de la page 1 une fois.
  - *Pager illisible* : 2 s sans modification, comme avant.
  - Le panneau ne dit que l'essentiel : pages parcourues, lignes importées,
    durée — et une ligne de plus seulement quand une page a été lue sans le
    signal attendu (plafond, repli, réponse non observée, parcours repris).
    La page d'options garde, sous **Diagnostic**, l'attente signal par
    signal, le détail par page et la **chronologie** complète (clics,
    redessins, requêtes, lectures).
- **Anti-répétition** : au cours d'un parcours, une page dont le contenu répète
  la précédente arrête la boucle — c'est ainsi que la dernière page est
  reconnue.
- Le serveur refuse (`422`) un contenu dont aucune ligne ne se décode, **sans
  toucher** au rapport déjà stocké.
- **Tout envoi s'ajoute** au rapport, jamais ne le remplace. Réenvoyer une même
  page met ses lignes à jour au lieu de les dupliquer (clé `schedule|MO`), donc
  un envoi automatique de trop est sans conséquence. Retirer un schedule se fait
  depuis l'onglet Schedule de l'app.

## Ce qui sort du poste

Uniquement le texte du rapport, vers les adresses renseignées dans les options
— les deux Workers Working Book à la livraison.
L'extension ne détient aucun identifiant Infor et ne parle jamais à Infor : elle
lit une page déjà ouverte dans la session de l'opérateur.
