# Changelog

Todas as mudanças relevantes do Peguei. Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/), versões em [semver](https://semver.org/lang/pt-BR/). O build number é automático (EAS, veja `docs/release.md`).

## [1.5.5] - 2026-12-31

### Mudado

- Status da câmera mais informativo: mostra "Guardando" enquanto enche, "Pronto · N s" quando completo, e "+N s antes do toque" embaixo do relógio durante a gravação quando o buffer estava cheio no toque (mantendo a leitura de acessibilidade coerente).
- Feedback não visual: vibração e anúncio de acessibilidade distintos ao iniciar ("Gravando. O vídeo já inclui os segundos antes do toque."), parar ("Gravação parada, salvando…"), salvar ("Vídeo salvo", com vibração curta dupla) e em falhas (vibração longa, sem disparar a vibração de parada quando o salvamento falha).
- Contraste e legibilidade na câmera: rótulo inativo do zoom em branco sobre o fundo escuro, e fundo unificado (`scrim` + borda sutil) nos controles sobre o vídeo.
- Suporte a Reduzir Movimento (`useReduceMotion`): desativa pulsos contínuos no botão de gravar e no selo de status, e remove animação de rolagem no onboarding e nas Configurações.
- Onboarding mais direto: removido o slide genérico de outros esportes; última tela agora com "Quase lá" e passo da paginação anunciado como "Passo X de Y".
- Textos e acessibilidade: "vídeo" no lugar de "clipe" na galeria vazia, reticências tipográficas (`…`), espaço antes da unidade (`60 s`), cabeçalhos marcados para leitores de tela, rótulos nos campos da Exportação e nos estados do perfil (27 UFs), estado selecionado nas miniaturas da galeria, trilha visível nos switches desligados e `maxFontSizeMultiplier` ampliado para `1.5`.

## [1.5.4] - 2026-12-24

### Mudado

- Textos do app mais claros (revisão de UX writing): erros da câmera dizem o que fazer em vez de mostrar a mensagem técnica; "vídeo" no lugar de "clipe", "Apagar" no lugar de "Excluir" e "você" em todo o app, inclusive no Suporte (agora "Apoie o Peguei"). Status da câmera "Pronto" / "Sem gravar"; na Exportação, "Peixe e peso (opcional)". Textos de permissão (Info.plist), notificações do Android e frase do Atalhos revisados.
- Acessibilidade (revisão de design): botões e controles com pelo menos 44 pt (zoom, botões sobre o vídeo, espécies, confirmação de apagar, permissões); com fonte grande, os botões da Exportação rolam com o formulário, as linhas das Configurações empilham e "Que peixe foi?" ganha linha própria; lixeira e rótulos do zoom em branco, placeholders e duração das miniaturas mais legíveis; rótulos de acessibilidade no aviso de erro, nos avisos e na prévia.

## [1.5.3] - 2026-12-23

### Corrigido

- Exportar: em vídeo horizontal, a legenda com espécie e peso ficava grande e no meio da altura da imagem. Agora tem o mesmo tamanho e a mesma distância da base que no vídeo vertical, e só sobe se um nome comprido fosse encostar na marca do canto. O vídeo vertical não muda.

## [1.5.2] - 2026-12-22

### Adicionado

- iPhone: todo vídeo gravado sai com a marca "Gravado com PegueiApp", pequena e translúcida, no canto inferior direito. Entra na hora da gravação, não aparece na imagem ao vivo da câmera e não muda o tempo de gravação. Vídeos antigos ficam como estão.

### Mudado

- Atualização das bibliotecas principais exigida pela Apple: React Native 0.89.1, React 19.3, React Native Firebase 27.2 (Firebase iOS 13) e as demais libs nativas. Android com compileSdk 37 e Gradle 9.4. Builds de iOS prontos para o SDK do iOS 27.
- Exportar: no iPhone, o vídeo já tem a marca, então a exportação não põe outra por cima. A marca do Android (`brand_watermark_url`, ainda desligada no Remote Config) segue o mesmo visual "Gravado com PegueiApp".
- Cartão de espécie e peso um pouco mais alto, para não cobrir a marca quando o nome da espécie é longo.

### Corrigido

- Dependências com falhas de segurança conhecidas atualizadas.
- Android: na primeira abertura, a notificação "Peguei está gravando" só aparecia depois de reabrir o app. Agora a câmera espera a resposta ao pedido de notificações (até 10 s) antes de começar.
- "Pular" na tela "Como você pesca?" não fica mais embaixo da barra de status.
- Configurações → "Compartilhar espécie e isca" usa "você", como o resto do app.

### O que testar

- Gravar em 720p, 1080p e 4K, a 30 e a 60 fps, com zoom 0,5x: a marca aparece no canto inferior direito, em pé, discreta, do começo ao fim do vídeo, inclusive em vídeos longos (10 min ou mais).
- A imagem ao vivo da câmera não mostra a marca; o vídeo salvo e o compartilhado mostram.
- Exportar em 9:16 com uma espécie de nome longo: o cartão não cobre a marca, e só há uma marca.
- Tudo o que já existia (o roteiro completo de QA cobre o app inteiro por causa da atualização das libs): buffer, gatilhos de volume e voz, modo bolso, galeria, compartilhar, gorjeta, Configurações, Firebase.

## [1.5.1] - 2026-12-22

### Adicionado

- Bipe "Máx." (Configurações → Som), mais alto e agudo, para motor e água, nas duas plataformas.
- Android: linha "Volume de mídia" em Som, com "Aumentar". O bipe segue o volume de mídia, e na câmera as teclas de volume gravam.
- Dicas na tela, uma por vez e uma por tela a cada sessão: gravar sem tocar (depois do primeiro vídeo), modo bolso, a engrenagem das Configurações, seleção na galeria, marcação e exportação na prévia. Somem com "Entendi" ou quando o recurso é usado. Remote Config `hints_enabled` desliga tudo.
- Tour de 4 passos nas Configurações na primeira visita ("Próxima", "Pular"). "Rever dicas na tela" mostra tudo de novo.
- Android: opção "Pausar fora da tela" (desligada por padrão). Ligada, para de guardar o vídeo em segundo plano após 1 h sem gravar (15 min na economia de bateria) ou com bateria em 15% ou menos, nunca durante uma gravação nem carregando, e avisa com a notificação "Peguei pausado".
- "Desligar a câmera sem uso": aviso com vibração 5 min antes, e o botão de volume ou o controle Bluetooth religam a câmera depois que ela desligou.
- Eventos `buffer_background_stopped`, `media_volume_raised`, `hint_shown`, `hint_dismissed` (`via`), `hints_reset`, `settings_tour_step`.

### Mudado

- Nada para de gravar sozinho por padrão: "Desligar a câmera sem uso" continua "Nunca" e "Pausar fora da tela" vem desligada. Perder uma fisgada custa mais que bateria.
- Relógio da gravação atualiza 1 vez por segundo (era 4), e a consulta do estado do buffer para com o app fora da tela.
- Miniaturas da galeria menores (360 px) e guardadas em disco, no máximo 2 geradas ao mesmo tempo.
- Android: o bipe fica pronto ao abrir a câmera, com um respiro de 80 ms, para não sair cortado no começo.

### Corrigido

- Avisos de parada em segundo plano esperam o usuário voltar à câmera para contar os 10 s.
- Rótulos de acessibilidade do play/pause e da barra de posição na prévia.

### O que testar

- Som: Baixo, Normal, Alto e Máx. com "Testar" e numa gravação, com motor ligado. Android com o toque no silencioso e mídia baixa: "Aumentar" sobe o volume.
- Instalação limpa: 1ª abertura sem dica; depois do 1º vídeo, a dica de gravar sem tocar; na 2ª abertura, o modo bolso; depois, a engrenagem. Configurações: tour de 4 passos.
- Nenhuma dica cobre o botão de gravar nem aparece gravando ou no modo bolso.
- "Desligar a câmera sem uso" em 30 min: aviso aos 25 min, toque esconde e reinicia; depois de desligar, o botão de volume religa.
- Android, "Pausar fora da tela" ligada: bateria ≤ 15% em segundo plano para e notifica; tocar na notificação volta e retoma. Desligada (padrão): continua guardando com a tela bloqueada.

## [1.5.0] - 2026-12-21

### Adicionado

- Marcação de peixe e isca na prévia do vídeo, em 2 toques, sem atrapalhar assistir, compartilhar ou exportar. Fica guardada no celular.
- Configurações → Privacidade → "Compartilhar espécie e isca", para desligar só esse envio.
- iPhone: "Apoiar o Peguei" nas Configurações, com três valores de apoio pela compra dentro do app da Apple. Não desbloqueia nada. Aparece quando `apoio_ativo` estiver ligado no Remote Config.
- Eventos de apoio (`apoio_visto`, `apoio_clicado`, `apoio_concluido`, `apoio_cancelado`, `apoio_erro`), iguais aos do Pesca Certa, também no Pix do Android.

### Mudado

- Política de privacidade e termos de 21/12/2026: marcação de peixe, apoio voluntário e comando de voz no aparelho.

### Corrigido

- Apagar um vídeo na prévia voltava duas telas e fechava a galeria. Agora volta só para a galeria.
- Um segundo toque em "Excluir" não apaga nem registra o vídeo duas vezes, na prévia e na galeria.
- Se o arquivo não puder ser apagado, o vídeo continua na lista e aparece um aviso.
- A marcação de peixe e isca não leva mais a área aproximada (geohash) de quem abriu o Peguei pelo Pesca Certa. Vai só o estado, como diz a política.
- iPhone: se a Apple não confirmar uma compra de apoio, o app não pede para tentar de novo, porque a cobrança pode já ter sido feita. Cada apoio também é contado uma vez só nas métricas.

### O que testar

- Abra um vídeo da galeria, toque num peixe e numa isca: aparece "Peixe · Isca", e "Mudar" troca a marcação.
- Desligue "Compartilhar espécie e isca" e marque outro vídeo: a marcação fica, mas nenhum `captura_marcada` sai (DebugView).
- Marque um vídeo em modo avião e volte a conexão: o evento chega depois.
- Android: o Pix continua igual nas Configurações.
- iPhone: siga a tabela de casos em `docs/apoio-ios.md`.

## [1.4.2] - 2026-12-21

### O que testar (TestFlight / teste fechado)

- Abra a câmera e olhe o selo no canto: só um ponto amarelo e depois "Pronto", quando os segundos escolhidos nas Configurações estão completos. Já dá para gravar com o ponto amarelo, só com menos segundos de antes.
- Escolha 0,5x ou 2x, espere a câmera desligar por falta de uso e toque em "Retomar": a imagem tem que voltar com o mesmo zoom do botão.
- iPhone com lente ultra-angular (11 ou mais novo, menos os modelos de uma câmera só): alterne 0,5x e 1x antes e durante uma gravação. A troca não pode travar nem cortar o vídeo. Compare a bateria e o calor com a versão anterior em uma pescaria longa.
- Toque na lanterna, à direita do botão de gravar, antes e durante uma gravação. O vídeo não pode ser cortado.
- Com o comando de voz ligado, aparece um microfone no selo. Se a voz falhar, ele fica riscado com "Sem voz".
- Em Configurações, "Som": teste Baixo, Normal e Alto com "Testar". Faça isso com vento e motor.
- Em Configurações, "Relatar um problema": tem que abrir um email com a versão do app e o modelo do celular.
- Android: com a galeria vazia, abra a Galeria, volte pelo botão da tela vazia, comece a gravar e saia do app. Volte: o app não pode fechar, e o vídeo tem que aparecer uma vez só.
- iPhone: bloqueie a tela com a câmera aberta e volte. Aparece um aviso explicando que a câmera parou.
- Android: abra o app, deixe-o em segundo plano por um bom tempo (ou feche pelo "Forçar parada" depois de abrir outros apps pesados) e volte: não pode fechar sozinho.
- Compartilhe um vídeo da galeria pelo WhatsApp: com `share_link_enabled` ligado no Remote Config, a mensagem vem com "Gravado com o Peguei" e o link.
- Exporte um vídeo na vertical ou com o cartão de espécie: com `brand_watermark_enabled` ligado, aparece a marca "Gravado com Peguei" no canto.
- Em Configurações, toque 7 vezes em "Versão": aparece o aviso "Aparelho de teste". Toque 7 vezes de novo para voltar.

### Novo

- Lente 0,5x no iPhone, nos aparelhos com ultra-angular. Se ela não suportar a qualidade e o FPS escolhidos, o botão não aparece.
- O selo da câmera mostra se os segundos de antes já estão completos e se o "Peguei!" está sendo ouvido.
- Lanterna na câmera, antes e durante a gravação. Ela desliga sozinha se o celular esquentar, menos no meio de uma gravação.
- Volume do bipe (Sem som, Baixo, Normal, Alto) com botão de teste.
- Espaço usado pelos vídeos e "Relatar um problema" nas Configurações.
- iPhone: aviso de que a câmera para quando a tela bloqueia ou o app sai da frente.
- Vídeo compartilhado leva o texto "Gravado com o Peguei" com link para baixar o app, e o vídeo exportado (vertical ou com cartão) leva a marca "Gravado com Peguei" quando não há patrocinador. As duas coisas ficam desligadas até ligar no Remote Config (`share_link_enabled`, `brand_watermark_enabled`).

### Corrigido

- Android: o app fechava ao salvar um vídeo depois de abrir a Galeria vazia e tocar em voltar para a câmera (`CreateThumbnailModule.getBitmapAtTime`, Crashlytics na 1.4.0 e 1.4.1). Esse botão abria uma segunda câmera por cima da primeira, e as duas registravam o mesmo vídeo.
- Vídeo repetido na galeria e contado mais de uma vez nas métricas (`video_saved`), pela mesma causa.
- Android: um vídeo corrompido não derruba mais o app ao gerar a miniatura (patch na `react-native-create-thumbnail`).
- Tocar em Configurações ou Galeria durante a gravação encerrava o vídeo. Agora os dois botões somem enquanto grava e salva.
- Depois de "Retomar", a imagem voltava em 1x com o botão marcando 0,5x ou 2x.
- Começar outra gravação enquanto o app ainda salvava uma que ele encerrou sozinho podia deixar a nova presa, sem botão de parar.
- Android: um vídeo sem nenhum som gravado podia falhar ao salvar, e a lanterna podia acender sozinha depois de a câmera ser perdida para outro app.
- iPhone: uma falha ao carregar o comando de voz podia não ser avisada.
- Voltar ao app com a Galeria ou as Configurações abertas não liga mais a câmera por trás.
- Descartar uma gravação iniciada pela voz não mostra mais "Clipe salvo" nem conta como vídeo salvo.
- O botão de gravar mostrava "Clipe salvo" mesmo quando salvar falhava.
- O botão de gravar mudava de lugar ao começar a gravação.
- Hora e bateria do celular ficavam escuras sobre fundo escuro com o sistema no tema claro.
- Android: o app fechava ao voltar depois de o sistema encerrá-lo em segundo plano ("Screen fragments should never be restored", Crashlytics na 1.4.0).

### Mudado

- Configurações reorganizadas em grupos, com textos mais curtos, botões maiores e a seta de voltar centralizada.
- Tela da câmera mais limpa: o selo tem uma linha só, e os avisos somem sozinhos ou com um toque.
- Android: o bipe agora é o mesmo do iPhone e segue o volume de mídia. Antes ele ficava mudo com o celular no silencioso.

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
