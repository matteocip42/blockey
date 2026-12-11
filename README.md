# Blockey

Jeu de stratégie de pions et de murs, pour 2 ou 4 joueurs, sur un seul téléphone ou en ligne entre amis.

Modes : Face à face, Course, Cœur, Cœur à 4.

## Jouer en local

```
python3 serve.py
```

puis ouvrir http://localhost:5175

Aucune installation : HTML, CSS et JavaScript simples. Le jeu en ligne passe par une connexion directe entre navigateurs (PeerJS).

## Parties classées

Les comptes, la recherche d'adversaire, les pendules et l'Elo passent par Supabase (projet `blockey`).
Toute la base se trouve dans [supabase/schema.sql](supabase/schema.sql) : à relancer dans le SQL Editor après chaque modification.
Le serveur vérifie lui-même chaque coup, il faut donc garder ses règles identiques à celles de `js/engine.js`.
