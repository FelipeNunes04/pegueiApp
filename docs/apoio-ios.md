# Apoio voluntário no iPhone (gorjeta)

O Peguei continua 100% gratuito. No iPhone, quem quiser pode dar uma gorjeta pela compra dentro do app da Apple. No Android, o apoio continua sendo a chave Pix nas Configurações. O apoio **não desbloqueia nada**: nem função, nem selo, nem tema, nem vantagem.

- Código: [ios/TipJar/PegueiTipJar.swift](../ios/TipJar/PegueiTipJar.swift) (StoreKit 2, sem biblioteca nem serviço pago), [src/features/support/](../src/features/support/).
- Teste local: [ios/Peguei/Peguei.storekit](../ios/Peguei/Peguei.storekit), já ligado ao esquema `Peguei` do Xcode.
- Eventos: `apoio_visto`, `apoio_clicado`, `apoio_concluido`, `apoio_cancelado`, `apoio_erro` (consulta 11c de [docs/metricas.md](metricas.md)).
- Flag: `apoio_ativo` no Remote Config. Sem valor no servidor, o Pix do Android aparece e o apoio do iPhone fica escondido.

## Produtos

| Identificador | Tipo | Nome | Preço alvo no Brasil |
|---|---|---|---|
| `apoio_isca` | Consumível | Apoio Isca | R$ 4,90 |
| `apoio_fisgada` | Consumível | Apoio Fisgada | R$ 9,90 |
| `apoio_trofeu` | Consumível | Apoio Troféu | R$ 19,90 |

Os identificadores não levam prefixo do bundle: o projeto não tinha nenhum produto antes, e esses são os do plano. Depois de criado, um identificador não pode ser reaproveitado, então crie exatamente como está acima.

Descrição de cada produto (pt-BR): "Apoio voluntário ao Peguei. Não desbloqueia nada." Em inglês: "Voluntary support for Peguei. Unlocks nothing."

O preço mostrado no app vem sempre da loja, no formato do país. Se um produto não carregar, ele some da tela.

## O que fazer no App Store Connect

Antes, uma vez só:

1. **Acordos, impostos e dados bancários:** em *Business*, aceite o **Paid Apps Agreement** e preencha os dados bancários e fiscais. Sem isso, nenhuma compra dentro do app funciona, nem em teste.
2. **App Store Small Business Program:** se ainda não entrou, faça a inscrição (a comissão da Apple cai de 30% para 15%). Vale a partir da aprovação.

Para cada um dos três produtos:

3. Em *Peguei → Monetização → Compras dentro do app*, clique em **+**, escolha **Consumível**, use o nome de referência e o identificador da tabela.
4. **Preço:** escolha o preço base no Brasil igual ao alvo (R$ 4,90, R$ 9,90, R$ 19,90) e deixe a Apple calcular os outros países.
5. **Localização** pt-BR e inglês, com o nome e a descrição acima.
6. **Informações de revisão:** uma captura da tela "Apoiar o Peguei" (aberta pelo simulador com o arquivo `.storekit`) e a nota curta: "Gorjeta voluntária, não desbloqueia nada." / "Voluntary tip, unlocks nothing."
7. Deixe o produto em **Pronto para envio**.

Na versão do app:

8. Na página da nova versão, em **Compras dentro do app e assinaturas**, adicione os três produtos. **Os primeiros produtos só podem ser enviados junto com uma versão do app.**
9. **Privacidade do app (App Privacy):** acrescente **Compras → Histórico de compras**, não vinculado ao usuário, sem rastreamento, finalidade *Análise*. A marcação de peixe e isca já entra em **Outro conteúdo do usuário** e o estado em **Localização aproximada**, que já estão declarados.
10. **Remote Config:** antes de enviar para revisão, ligue `apoio_ativo = true` com uma condição para iOS (e mantenha `true` para Android). Sem isso, o revisor não vê a tela e a revisão pode recusar dizendo que não achou a compra.
11. Cole as notas de revisão abaixo.

## Notas para a revisão da Apple

**Português**

> O Peguei é um app gratuito e completo. Esta versão adiciona um apoio voluntário ao desenvolvedor por compra dentro do app: três itens consumíveis (Apoio Isca, Apoio Fisgada e Apoio Troféu), que podem ser comprados mais de uma vez. O apoio não desbloqueia nenhuma função, conteúdo ou vantagem: quem não apoia usa o app exatamente igual. A tela fica em Configurações → Apoie o Peguei → Apoiar o Peguei. Não há link externo de pagamento nem de doação no iOS. Também não há conta, assinatura ou anúncio.

**English**

> Peguei is a free, fully featured app. This version adds voluntary support for the developer through In-App Purchase: three consumable items (Apoio Isca, Apoio Fisgada and Apoio Troféu) that can be bought more than once. Supporting does not unlock any feature, content or perk: users who do not support get exactly the same app. The screen is in Settings → Apoie o Peguei → Apoiar o Peguei. There is no external payment or donation link on iOS. There is also no account, subscription or advertising.

## Como testar

### No simulador, sem conta (arquivo `.storekit`)

1. Abra `ios/Peguei.xcworkspace` no Xcode 26.5 e rode o esquema `Peguei` num simulador iOS 26.5. O arquivo `Peguei.storekit` já está ligado em *Edit Scheme → Run → Options → StoreKit Configuration*.
2. Ligue `apoio_ativo` no Remote Config (condição de iOS) ou, só em teste, troque o retorno de `supportEnabled()` localmente.
3. Em Configurações, toque em **Apoiar o Peguei**. No Xcode, *Debug → StoreKit → Manage Transactions* mostra as compras.

Casos, todos pelo menu do arquivo `.storekit` (*Editor*):

| Caso | Como provocar | O que tem que acontecer |
|---|---|---|
| Produtos carregando | Abrir a tela | Indicador de carregando, depois três botões com nome e preço |
| Produto indisponível | Apagar um produto do `.storekit` | O botão dele some, os outros funcionam |
| Compra aprovada | Tocar num valor e confirmar | Folha de obrigado, igual para os três valores |
| Compra repetida | Comprar o mesmo valor de novo | Compra normal, sem bloqueio |
| Cancelamento | Cancelar a folha da Apple | Volta para a tela, sem mensagem |
| Erro de rede | *Editor → Fail Transactions* (ou *Load Products*) com erro de rede | "Não deu certo agora..." ou "Não deu pra carregar..." com "Tentar de novo" |
| Compra pendente | *Editor → Enable Ask to Buy*, comprar, e aprovar em *Manage Transactions* | Mensagem de espera; ao aprovar, a compra é concluída sozinha (evento `apoio_concluido` com `concluido_depois = 1`) |
| Sem permissão de pagamento | No simulador: Ajustes → Tempo de Uso → Restrições → Compras dentro do app: Não permitir | Mensagem de aparelho não liberado, sem botões |

### No iPhone, ambiente de teste da Apple (sandbox)

1. No App Store Connect, em *Usuários e acesso → Sandbox*, crie um testador com um e-mail que não seja Apple ID.
2. Instale pelo TestFlight (ou pelo Xcode, sem o `.storekit`, que só vale no Xcode).
3. No iPhone, em *Ajustes → App Store → Conta de sandbox*, entre com o testador.
4. Abra Configurações → Apoiar o Peguei e repita compra, compra repetida, cancelamento e erro. Compras de sandbox não cobram nada.
5. Pelo TestFlight, as compras também são grátis e usam a conta real do testador.

## Por que assim

- **StoreKit nativo, sem RevenueCat ou outro serviço:** gorjeta consumível não precisa de recibo no servidor nem de controle de assinante. Não tem custo extra.
- **Sem backend:** não há servidor no projeto. Só o evento é registrado, sem id de transação, Apple ID ou dado de pagamento. A deduplicação e o valor em reais ficam no relatório de vendas da Apple.
- **Sem link externo no iOS:** a Apple recusou o Pix no iOS em 2026 (diretriz 3.1.1, veja [DECISIONS.md](../DECISIONS.md)).
- **Nunca no meio do uso:** o apoio só aparece nas Configurações. Não aparece ao gravar, ao salvar, ao compartilhar nem ao abrir o app.
