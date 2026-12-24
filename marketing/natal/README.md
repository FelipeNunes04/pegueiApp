# Gorro de Natal (temporário, 24/12/2026)

Ícone com gorro na landing (`site/img/icon-192.png`) e no ícone da listagem do Google Play.
Remover depois do Natal (26/12):

- Landing: `cp marketing/natal/site-icon-192-original.png site/img/icon-192.png`
- Google Play: subir `marketing/natal/play-icon-original.png` como ícone pt-BR (é o ícone que estava no ar).
- Depois, apagar esta pasta.

`gorro.mjs` gera o ícone: `node marketing/natal/gorro.mjs <icone-1024.png> <saida.png> [tamanho]`.
