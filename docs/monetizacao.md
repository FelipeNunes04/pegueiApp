# Peguei Pro (Onda 1)

Assinatura do Peguei, primeira onda do plano de monetização: cobrar pelo que já existe, medir e só depois lançar novidades.

## O que é grátis e o que é Pro

| Recurso | Grátis | Pro |
| --- | --- | --- |
| Buffer | 15 a 60 s, como antes | igual |
| Qualidade | 720p e 1080p | + 4K |
| Taxa de quadros | 24 e 30 fps | + 60 fps |
| Salvar, compartilhar, exportar | liberado | liberado |
| Comando de voz "Peguei!" | liberado (já saiu na 1.4.0) | liberado |

- **Quem já gravava em 4K ou 60 fps continua grátis.** Na primeira abertura da 1.5.0, um usuário antigo (onboarding feito) com 4K ou 60 fps salvos é marcado como "grandfathered" e mantém o acesso (`src/features/billing/captureGrandfather.ts`).
- Sem Pro, a escolha de 4K/60 fps fica salva; a câmera só grava em 1080p/30 até o usuário assinar. Nada é apagado.
- Uma mudança de plano (compra, renovação, expiração) nunca reinicia o buffer no meio de uma gravação: só vale quando a câmera não está gravando nem salvando.
- Offline: o último estado do Pro fica salvo no aparelho e vale até 3 dias depois da data de expiração conhecida, para o assinante não perder o Pro no rio sem sinal.

## Como funciona no código

- `src/features/billing/billing.ts` é o único arquivo que fala com o RevenueCat (`react-native-purchases` 11.1.x; a 12.x exige RN 0.88).
- `src/features/billing/entitlementsStore.ts` responde "é Pro?" para todas as telas (`useIsPro`, `useProCapture`).
- `src/features/billing/PaywallScreen.tsx`: preços vindos da loja, mensal e anual, teste grátis só para quem ainda tem direito (no iOS checado com `checkTrialOrIntroductoryPriceEligibility`), restaurar compra, texto de renovação e cancelamento, links de termos e privacidade.
- Se a loja conclui a compra mas o Pro não libera, o paywall não diz "nada foi cobrado": manda tocar em Restaurar compra.
- Offline, uma resposta antiga do cache do RevenueCat não tira o Pro de quem era Pro: vale a carência de 3 dias.
- O paywall abre (1) ao tocar em 4K ou 60 fps nas Configurações, explicando aquele recurso, (2) pela seção "Peguei Pro" nas Configurações e (3) uma vez só, ao abrir a galeria depois do 2º vídeo salvo. Nunca na primeira abertura do app (nem na primeira depois de atualizar) e nunca por cima da câmera. A oferta só conta como usada quando o paywall abre de fato.

## Flags (Firebase Remote Config)

Tudo começa desligado. Com as flags no padrão, o app se comporta como a 1.4.0, sem paywall e sem limite.

| Chave | Padrão | Efeito |
| --- | --- | --- |
| `paywall_enabled` | `false` | Mostra a seção Pro e deixa o paywall abrir |
| `pro_gate_capture_enabled` | `false` | 4K e 60 fps passam a exigir Pro (precisa de `paywall_enabled`) |
| `paywall_after_saves` | `2` | Oferta única na galeria depois de N vídeos salvos; `0` desliga |

Além das flags, o RevenueCat só liga com as chaves em `src/features/billing/config.ts` preenchidas.

## Eventos (Firebase Analytics)

`paywall_view` (`recurso`, `origem`), `plan_selected`, `purchase_started`, `purchase_success`, `purchase_failed` (`motivo`: `cancelado`, `pendente`, `sem_entitlement` ou código da loja), `restore` (`resultado`). User property `plano`: `gratis`, `pro_mensal`, `pro_anual`.

## Checklist para ligar

1. App Store Connect: grupo de assinatura "Peguei Pro" com `peguei_pro_mensal` (R$ 7,90) e `peguei_pro_anual` (R$ 59,90), oferta introdutória grátis de 7 dias.
2. Google Play: assinatura `peguei_pro` com base plans `mensal` e `anual` e oferta de teste de 7 dias (ou ajuste `PRODUCT_IDS` em `config.ts`).
3. RevenueCat: projeto com os dois apps, entitlement `pro` ligado aos produtos e offering `default` com os pacotes Mensal e Anual. Copie as chaves públicas (iOS `appl_...`, Android `goog_...`) para `REVENUECAT_API_KEYS`.
4. **Bloqueia o rollout:** atualizar os Termos e a Política de Privacidade (`legal/`, `site/`). Hoje eles dizem que o app não tem compras e ainda têm trechos `[...]`, e o paywall abre esses links. Incluir os dados de compra tratados pelo RevenueCat e pelas lojas, e atualizar o App Privacy / Data Safety ("Purchases").
5. Testar compra, restaurar e cancelar em aparelho real (sandbox da Apple e testador de licença do Play).
6. Publicar a versão e ligar `paywall_enabled`; depois `pro_gate_capture_enabled`.

## Fora desta onda

- **Combo com o Pesca Certa:** as lojas não deixam uma assinatura liberar outro app sem uma conta comum aos dois. Fica para quando existir login (RevenueCat com o mesmo App User ID nos dois apps).
- Buffer acima de 60 s: a gravação inteira fica na RAM; passar de 60 s exige gravar em disco no nativo.
- Marca d'água do Peguei no grátis, backup na nuvem e histórico ilimitado: ainda não existem para vender.
