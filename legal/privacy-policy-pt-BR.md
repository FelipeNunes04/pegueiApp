# Política de Privacidade — Peguei

**Última atualização:** 21 de dezembro de 2026

Esta Política de Privacidade descreve como o aplicativo **Peguei** ("o App") trata as informações dos seus usuários.

## 1. Quem somos

O Peguei é desenvolvido por Felipe Nunes. Para dúvidas sobre privacidade, entre em contato pelo e-mail felipennunes04@icloud.com.

## 2. Quais dados o App acessa

O Peguei foi projetado para funcionar **inteiramente no seu aparelho**, sem depender de um servidor para sua função principal. O App acessa:

- **Câmera:** usada para exibir o preview ao vivo e gravar continuamente o buffer de vídeo (a janela deslizante de segundos que permite salvar o que já aconteceu antes de você tocar no botão).
- **Microfone:** usado para gravar a faixa de áudio que acompanha os clipes salvos.
- **Armazenamento / Fotos:** usado para salvar os clipes de vídeo finais no seu dispositivo.

## 3. O que o App NÃO faz

- **Não envia vídeo, áudio ou preview da câmera para nenhum servidor.** Toda a gravação, o buffer e o salvamento de clipes acontecem localmente, no seu aparelho.
- **Não usa serviços de terceiros para processar áudio ou voz.** O áudio captado é gravado apenas na faixa de som do próprio clipe salvo. O comando de voz ("Peguei!"), quando ligado, é reconhecido por um modelo que roda no próprio aparelho: nenhum áudio é enviado para fora do celular.
- **Não exibe anúncios.**
- **Não tem cadastro de conta, login ou coleta de dados pessoais** (nome, e-mail, telefone) para o funcionamento do App.

## 2.1 Analytics

O App usa o **Firebase Analytics** (serviço do Google) para entender, de forma agregada, como o App é usado. Isso nos ajuda a priorizar melhorias e a mostrar a parceiros e patrocinadores números agregados de uso (por exemplo, quantos vídeos com a marca de um patrocinador foram exportados). O que é coletado:

- **Visualizações de tela** (qual tela do App foi aberta).
- **Eventos de uso**, sem o conteúdo dos vídeos: buffer ligado e desligado (duração e lente), gravação iniciada, vídeo salvo (duração, resolução, quadros por segundo e lente), falhas de gravação (código do erro, sem nomes de arquivo), vídeo exportado (com ou sem marca d'água e legenda), para qual app o vídeo foi compartilhado (WhatsApp, Instagram, TikTok, YouTube, Facebook ou outro), pedido de avaliação exibido, se a área de apoio foi vista ou tocada, se a chave Pix de doação foi copiada (Android) e o resultado de um apoio pelo iPhone (veja a Seção 2.3).
- **Respostas opcionais do início do App**: tipo de pesca e estado (UF). Você pode pular essa etapa.
- **Legenda do vídeo exportado**: o nome da espécie que você digitar e se informou o peso (o valor do peso não é enviado).
- **Marcação de peixe e isca**: quando você marca, na prévia de um vídeo, a espécie e a isca, enviamos essas duas escolhas junto com o estado (UF) que você informou no início, se informou. Não vai a localização do aparelho, nem o vídeo. A marcação fica guardada no seu aparelho. Os números são consultados só de forma agregada, e um grupo (por exemplo, uma espécie em um estado numa semana) só aparece quando tem pelo menos 20 capturas. Dá para desligar só esse envio em **Configurações → Privacidade → Compartilhar espécie e isca**.
- **Sessões de pesca e estado do aparelho**: quanto tempo o buffer ficou ligado, quantos vídeos foram salvos na sessão, nível da bateria, estado de temperatura do aparelho (normal, elevado, alto ou crítico), memória usada pelo App, quadros perdidos e o tipo de conexão (Wi-Fi, dados móveis ou sem internet). No Android também é enviada a faixa de espaço livre (por exemplo, "2 a 5 GB"); no iPhone o espaço livre só é usado no próprio aparelho, para avisar quando está acabando.
- **Diagnóstico**: relatórios de falha (crash) e erros pelo **Firebase Crashlytics**, e tempos de abertura da câmera, de salvar e de exportar vídeos pelo **Firebase Performance Monitoring**. Os relatórios trazem as configurações de gravação (duração do buffer, lente, resolução) e o estado de temperatura, nunca vídeos ou nomes de arquivo.
- **Integração com o Pesca Certa**: se o Pesca Certa abrir o Peguei, ou se você enviar uma captura para o diário do Pesca Certa, registramos que isso aconteceu e a espécie enviada. O link leva só a espécie, a data e, quando conhecida, uma área aproximada (geohash de cerca de 5 km), nunca o local exato.
- Identificadores técnicos padrão do Firebase (ID de instalação do App, modelo do aparelho, versão do sistema operacional e versão do App). Não coletamos nome, e-mail, telefone, localização do aparelho nem o identificador de publicidade (Ad ID).

Você pode desligar o envio a qualquer momento em **Configurações → Privacidade → Enviar dados de uso**. Isso desliga também o Crashlytics, o Performance Monitoring e a marcação de peixe e isca. A escolha fica guardada só no seu aparelho.

Esses dados são processados pelo Google como operador, conforme a [Política de Privacidade do Google](https://policies.google.com/privacy) e os [Termos do Firebase](https://firebase.google.com/terms). Nenhum vídeo, áudio ou imagem é enviado, apenas os eventos e metadados descritos acima.

## 2.2 Patrocínio

Quando há um patrocinador ativo, o App baixa a imagem da marca dele (pelo Firebase Remote Config e por um endereço https) e a aplica **no seu aparelho** ao vídeo que você exportar. Seus vídeos não são enviados ao patrocinador nem a nós.

## 2.3 Apoio voluntário

O App é gratuito e o apoio não desbloqueia nada. No Android, a área de apoio mostra uma chave Pix para você copiar; o pagamento acontece no app do seu banco, fora do Peguei. No iPhone, o apoio é uma compra dentro do app feita e cobrada pela **Apple**: não recebemos seu nome, e-mail, Apple ID nem dados de cartão. Registramos só o evento de uso descrito na Seção 2.1 (qual apoio foi escolhido e se foi concluído, cancelado ou deu erro, com um código curto). Não guardamos quem apoiou, nem no aparelho nem em servidor. Reembolsos são pedidos à Apple.

## 4. Onde seus dados ficam armazenados

Os clipes de vídeo que você salva ficam armazenados **localmente, no armazenamento do seu próprio aparelho** (na pasta de mídia do sistema operacional). O Peguei não mantém cópia desses arquivos em nenhum servidor próprio ou de terceiros. Se você excluir um clipe pelo App ou desinstalar o App, os arquivos deixam de existir (respeitando o comportamento padrão do seu sistema operacional para desinstalação de apps).

## 5. Permissões do sistema operacional

O App solicita as seguintes permissões, sempre com uma explicação prévia na tela de permissões antes do pedido do sistema:

| Permissão | Por que é necessária |
|---|---|
| Câmera | Gravar o preview e o buffer de vídeo contínuo |
| Microfone | Gravar a faixa de áudio incluída nos clipes salvos |
| Armazenamento / Fotos | Salvar os clipes de vídeo finais no dispositivo |

Você pode revogar qualquer permissão a qualquer momento nas configurações do seu sistema operacional. Sem a permissão de câmera, o App não consegue executar sua função principal.

## 6. Seus direitos (LGPD e legislações equivalentes)

Como o Peguei não coleta dados pessoais identificáveis em um servidor próprio (os únicos dados enviados a um servidor são os eventos de analytics agregados descritos na Seção 2.1), a maior parte dos direitos garantidos pela LGPD (acesso, correção, exclusão, portabilidade) já pode ser exercida diretamente por você, no próprio aparelho: os clipes e configurações estão sob seu controle local. Ainda assim, se você tiver qualquer dúvida ou solicitação relacionada a privacidade — incluindo sobre os dados de analytics — entre em contato pelo e-mail informado na Seção 1.

Se você estiver localizado no Espaço Econômico Europeu, Reino Unido ou Califórnia, você pode ter direitos adicionais previstos no GDPR ou no CCPA, respectivamente — entre em contato conosco para exercê-los.

## 7. Crianças

O App não é direcionado a crianças menores de 13 anos e não coleta intencionalmente dados de crianças.

## 8. Alterações nesta política

Podemos atualizar esta Política de Privacidade. Caso o App passe a coletar novos dados ou adicione qualquer recurso que mude o tratamento de dados descrito aqui, esta política será atualizada antes da mudança entrar em vigor.

## 9. Contato

Dúvidas sobre esta política: felipennunes04@icloud.com.
