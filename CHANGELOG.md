# Changelog

Todas as mudanças relevantes do Peguei. Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/), versões em [semver](https://semver.org/lang/pt-BR/). O build number é automático (EAS, veja `docs/release.md`).

## [1.4.2] - 2026-12-17

### O que testar (TestFlight / teste fechado)

- Android: abra o app, deixe-o em segundo plano por um bom tempo (ou feche pelo "Forçar parada" depois de abrir outros apps pesados) e volte: não pode fechar sozinho.
- Compartilhe um vídeo da galeria pelo WhatsApp: com `share_link_enabled` ligado no Remote Config, a mensagem vem com "Gravado com o Peguei" e o link.
- Exporte um vídeo na vertical ou com o cartão de espécie: com `brand_watermark_enabled` ligado, aparece a marca "Gravado com Peguei" no canto.
- Em Configurações, toque 7 vezes em "Versão": aparece o aviso "Aparelho de teste". Toque 7 vezes de novo para voltar.


### Novo

- Vídeo compartilhado leva o texto "Gravado com o Peguei" com link para baixar o app, e o vídeo exportado (vertical ou com cartão) leva a marca "Gravado com Peguei" quando não há patrocinador. As duas coisas ficam desligadas até ligar no Remote Config (`share_link_enabled`, `brand_watermark_enabled`).

### Corrigido

- Android: o app fechava ao voltar depois de o sistema encerrá-lo em segundo plano ("Screen fragments should never be restored", Crashlytics na 1.4.0).

### Interno

- `capture_failed` agora diz o tipo (`falha`, `camera_ocupada`, `permissao`, `uso`, `armazenamento`), a resolução, o fps, a lente e a plataforma. Falhas reais também vão para o Crashlytics como erro não fatal.
- Aparelhos de teste marcados nas métricas (`usuario_interno`): builds de desenvolvimento e aparelhos marcados com 7 toques em "Versão" nas Configurações.

## [1.4.1] - 2026-12-15

### O que testar (TestFlight / teste fechado)

- Com o comando de voz ligado, fale normalmente durante a pescaria ("peixe", "pesquei", "peeee", conversa com o barco ligado) e anote se o app começou a gravar sozinho.
- Diga "Peguei!" com a câmera aberta, de perto e a 1 metro do celular: tem que começar a gravar.
- Quando a gravação for iniciada pela voz, aparece o aviso "Gravação iniciada por voz" com "Descartar": toque e veja que o vídeo some.
- Em Configurações, teste a sensibilidade Baixa, Média e Alta do comando de voz.

### Corrigido

- Comando de voz: bem menos gravações iniciadas sozinhas por palavras parecidas com "Peguei!" (modelo novo, treinado com esses sons, e confirmação em mais quadros de áudio).

### Novo

- Aviso "Gravação iniciada por voz" com o botão "Descartar", para apagar na hora um vídeo iniciado sem querer.

## [1.4.0] - 2026-12-04

### O que testar (TestFlight / teste fechado)

- Em Configurações, ligue o comando de voz e diga "Peguei!" com a câmera aberta: o vídeo é salvo como se você tivesse tocado no botão.
- Teste com vento, motor ligado e conversa por perto, e anote se o app salvou sem você falar.
- Android: com o modo bolso, deixe o celular parado por 5 minutos ou mais e use o volume ou o controle Bluetooth para gravar sem desbloquear.

### Novo

- Comando de voz "Peguei!": fale e o app salva o vídeo, sem tocar na tela. Funciona sem internet, e o áudio não sai do aparelho.

### Corrigido

- Android: os botões de volume e o controle Bluetooth paravam de gravar depois que a tela bloqueava no modo bolso. Agora o modo bolso mantém a tela ligada (escurecida).

## [1.3.1] - 2026-11-29

### O que testar (TestFlight / teste fechado)

- Os textos do sistema no iPhone (compartilhar, permissões, menus) aparecem em português.

### Mudado

- Idioma base do app no iOS passa a ser português do Brasil (antes era inglês, embora o app seja todo em português).
- Página da App Store ganha a versão em português do Brasil.

## [1.3.0] - 2026-11-28

### O que testar (TestFlight / teste fechado)

- Uma pescaria longa (1 hora, buffer de 60 s), com o aparelho no sol e em modo avião.
- Ligação recebida e troca de lente com o buffer ligado.
- O roteiro completo está em `docs/release.md`.

### Novo

- Link `peguei://` também no iPhone: o Pesca Certa pode abrir a câmera do Peguei.
- Botão "Registrar no diário do Pesca Certa" no export, que leva espécie e data para o diário (desligado até ligarmos no Remote Config).
- Aviso de pouco espaço livre na câmera (desligado até ligarmos no Remote Config).
- O aviso de patrocínio do export pode abrir o site do patrocinador (quando houver link).

### Analytics e diagnóstico

- Sessão de pesca: início e fim, duração, capturas, bateria gasta, temperatura máxima e motivo do fim (inclusive quando o app fecha sozinho).
- Amostra da saúde do buffer a cada 5 min no máximo: quadros perdidos, memória e temperatura, lidas fora da thread da câmera.
- Novos eventos de captura, galeria, compartilhamento, permissões, falhas de câmera e export, e do ecossistema com o Pesca Certa.
- Parâmetros comuns `uf`, `region_geohash5` e `connection`, iguais aos do Pesca Certa, e as user properties do plano (`has_pesca_certa`, `install_source`, `cohort_week`, faixas de vídeos e de espaço livre, preferências de buffer e lente).
- Firebase Crashlytics (falhas, erros e chaves de contexto) e Performance Monitoring (traces `camera_cold_start`, `buffer_start`, `capture_save` e `export_9_16`).
- Flags novas no Remote Config, todas com padrão local para funcionar offline.
- `docs/metricas.md` com as consultas do BigQuery para as 10 métricas do Peguei.

### Privacidade

- Novos dados declarados: relatórios de falha, dados de desempenho, bateria, temperatura e espaço livre. Rótulos da App Store e Segurança dos dados da Play em `docs/privacidade.md`; política de privacidade atualizada.
- No iPhone o espaço livre nunca sai do aparelho (regra da Apple para a API de espaço em disco).
- Continua sem rastreamento entre apps, sem ID de publicidade e com o opt-out em Configurações → Privacidade, que agora também desliga o Crashlytics e o Performance.

### Build e release

- Perfis `dev`, `staging` e `prod` no `eas.json`, com build number automático.
- `yarn release:ios:testflight` e `yarn release:android:closed`.
- `scripts/preflight.sh`: tsc, lint, testes, busca de segredos no repositório e no bundle, arquivos do Firebase e permissões declaradas x usadas.
- `scripts/bump-version.sh` para a versão semântica.
- Regras do R8 para o release Android e upload do mapping para o Crashlytics.

## [1.2.0] - 2026-11-26

- Camada de analytics tipada (`src/analytics`) com opt-out local e ponte nativa `PegueiAnalytics`.
- Remote Config de patrocínio, marca d'água e export 9:16 com legenda de espécie e peso (`PegueiVideoExport`).
- Pedido de avaliação nativo depois do 3º vídeo salvo.
- `docs/analytics.md` e `docs/privacidade.md`.

## [1.1.2]

- Correções do QA da 1.1.2.

## [1.1.1]

- Confiabilidade do buffer, economia de bateria e gatilhos por botão de volume e controle Bluetooth.
- Som e vibração ao iniciar e parar a gravação.
- Gravação em segundo plano no Android.
