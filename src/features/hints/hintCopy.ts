import { Platform } from 'react-native';

/** Volume/Camera Control triggers need AVCaptureEventInteraction: iOS 17.2+. */
export function hardwareTriggersSupported(): boolean {
  if (Platform.OS !== 'ios') return true;
  return parseFloat(String(Platform.Version)) >= 17.2;
}

export function handsFreeHint({ offerVoice }: { offerVoice: boolean }): string {
  const button = Platform.OS === 'ios' ? 'um botão de volume' : 'um botão de volume (ou o do controle Bluetooth)';
  const voice = offerVoice ? ' Ou diga "Peguei!" (ative em Configurações).' : '';
  return `Mãos ocupadas? Aperte ${button} para gravar, e de novo para parar.${voice}`;
}

export function pocketModeHint({ auto, delaySeconds }: { auto: boolean; delaySeconds: number }): string {
  const when = auto ? ` Liga sozinho após ${delaySeconds} s sem tocar na tela.` : '';
  return `Modo bolso: deixa a tela preta e continua gravando.${when}`;
}

export const CAMERA_SETTINGS_HINT =
  'Em Configurações tem mais: bipe Máx. para o barulho do motor, gravar pela voz e quanto tempo antes do toque entra no vídeo.';

/** The Settings tour, one step per group, in screen order. */
export function settingsTourSteps(): readonly string[] {
  const buttons = Platform.OS === 'ios' ? 'o botão de volume' : 'o botão de volume ou um controle Bluetooth';
  return [
    'Tempo antes do toque: quanto do que já passou entra no vídeo quando você aperta gravar. Com 30 s, a fisgada fica inteira.',
    `Grave sem tocar na tela, com ${buttons}. Aqui também liga o comando de voz "Peguei!".`,
    'Com motor ou água, escolha Máx. e toque em Testar para ouvir o bipe.',
    'Modo bolso escurece a tela e continua gravando: poupa bateria sem perder o peixe.',
  ];
}

export const GALLERY_MULTISELECT_HINT = 'Toque e segure um vídeo para selecionar vários e apagar ou compartilhar de uma vez.';

export const PREVIEW_TAG_HINT = 'Que peixe foi? Marque o peixe e a isca deste vídeo aqui embaixo.';

export const PREVIEW_EXPORT_HINT = 'Exportar: vídeo vertical com o peixe e o peso na tela, pronto para Reels e Status.';
