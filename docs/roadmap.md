# Planejamento do Peguei: agora e depois

Data: 20/12/2026. Base: telas de dois concorrentes (ReCapture e Fisgou Câmera) e três análises: marketing, UI/UX e pescador.

A visão do pescador é uma simulação, não pesquisa. Antes de investir em qualquer item grande da lista "Depois", valide com 8 a 10 pescadores de verdade.

## O que os concorrentes ensinam

| Concorrente | Preço | O que faz bem | Onde o Peguei já ganha |
| --- | --- | --- | --- |
| ReCapture (iOS) | R$ 9,90 por mês, R$ 79,90 por ano | Muitos ajustes: nível, grade, volume do bipe, lanterna, espaço usado | Não cobra para salvar nem compartilhar. Funciona no Android, com a tela bloqueada. |
| Fisgou Câmera | R$ 9,90 por mês, R$ 94,90 por ano | Palavra de voz personalizada, foto por voz | Voz grátis, cartão de espécie, botão de volume e controle Bluetooth. |

O pescador não quer mais ajustes. Ele quer ter certeza de que está gravando, com a mão molhada e sem olhar para o celular. Por isso os itens de agora são quase todos sobre confiança.

## Agora (feito nesta entrega)

| Item | Por que agora | Quem pediu |
| --- | --- | --- |
| Selo com ponto amarelo ou "Pronto" e estado da voz | Responde "está gravando?" e "ele está me ouvindo?" | Os três |
| Lanterna manual | Pesca noturna e de madrugada. Muito valor para pouco trabalho. | Os três |
| Volume do bipe, com teste | Com vento e motor, o bipe atual some | Os três |
| Relatar um problema e espaço usado | Ouvir a reclamação antes de ela virar avaliação ruim | Os três |
| Aviso de que o iPhone para a câmera com a tela bloqueada | Evita a pior surpresa possível | Marketing e pescador |
| Lente 0,5x no iPhone, nos aparelhos compatíveis | Pedido do Felipe. O Android já tinha. Dá para desligar no Remote Config (`ultra_wide_enabled`) se gastar bateria. | Felipe |
| Correções: toque que encerrava a gravação, "Clipe salvo" em falha, botão que mudava de lugar | Sem isso, o resto não passa confiança | UI/UX |

## Depois, em ordem

### Próxima versão: não perder vídeo

1. **Gravação longa segura.** Hoje a gravação inteira fica na memória até o usuário parar. Se o sistema fecha o app, ela se perde. Fazer nesta ordem:
   - salvar o que já foi gravado quando o iPhone sai do app;
   - avisar antes do limite de memória, com um bipe diferente;
   - gravar em disco aos poucos.
2. **Teste antes da pescaria.** Uma tela que confere voz, bipe, bateria, espaço e permissões, e termina com "Pode pescar".
3. **Espaço por minuto** ao lado de cada qualidade de vídeo.

### Em seguida: mais valor depois da captura

4. **Foto a partir do vídeo.** O pescador para no melhor quadro e salva. Vem antes da foto ao vivo, porque não mexe na câmera.
5. **Comprimento e "Solto" no cartão.** Fala com quem pratica pesque e solte.
6. **Dica de pouca luz** ("Está escuro. Ligar a lanterna?") e opção de acender só durante a gravação.
7. **Recordes por espécie**, com os dados que o cartão já pede. Bom candidato para o Pro.

### Precisa de teste em aparelho antes de prometer

8. **Controle Bluetooth com a tela apagada** no Android.
9. **Palavra separada para parar** a gravação por voz. Exige treinar outro modelo.

### Só se os pescadores pedirem

10. Câmera frontal, foto ao vivo, modo torneio, prévia em 16:9, escolha do microfone.

## Em aberto

- **Medir o peixe com a câmera.** O marketing vê como destaque do Pro. O pescador duvida da precisão, e medida errada queima a confiança. Decidir só depois de um protótipo comparado com régua.

## O que não vamos fazer

| Ideia | Motivo |
| --- | --- |
| Cobrar para salvar ou compartilhar | É a maior vantagem sobre os concorrentes, e cada vídeo compartilhado divulga o app |
| Frase de voz livre | O motor gratuito precisa de um modelo treinado por palavra |
| Lanterna automática enquanto espera | Gasta bateria, esquenta e espanta o peixe |
| Nível, grade, escolha do som, transições, unidades, idioma da voz, 4x e 8x | Enchem a tela e não ajudam a pegar o momento |

## Sem programar nada

Itens de loja e configuração. Os dois primeiros são urgentes.

1. **Lente 0,5x na página do iPhone** (pt-BR e en-US). A versão que está na loja (1.4.1) não tem isso no iOS, e a Apple pode recusar por descrição incorreta (regra 2.3). Tirar agora, ou publicar logo a versão nova. A frase "nos celulares com câmera ultra-angular" continua certa depois.
2. **Incluir o comando de voz na descrição** das duas lojas. Hoje ele só aparece nas novidades da versão.
3. **Trocar "Grátis, sem assinatura"** antes de lançar o Peguei Pro.
4. **Rever "Nunca mais perca a fisgada"**, que é uma promessa absoluta, e as palavras-chave "tiktok" e "reels", que podem ferir a regra 2.3.7.
5. **Ligar no Remote Config** `brand_watermark_enabled` e `share_link_enabled`, que já existem desde a 1.4.2. Avisar o usuário antes, na página da loja ou na tela de exportar.

## Como saber se deu certo

| Pergunta | Onde olhar |
| --- | --- |
| A lanterna é usada, e quando? | `torch_toggled` |
| As pessoas pedem ajuda pelo app? | `problem_report_opened` |
| A voz é mais usada agora que o selo mostra o estado? | `voice_command_detected` antes e depois da versão |
| Menos vídeos perdidos? | `capture_failed` e `capture_discarded` antes e depois da versão |
