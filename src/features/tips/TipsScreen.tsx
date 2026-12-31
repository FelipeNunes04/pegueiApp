import React from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { styles } from './TipsScreen.styles';

interface Tip {
  key: string;
  title: string;
  body: string;
}

const TIPS: Tip[] = [
  {
    key: 'app',
    title: 'Deixe o app rodando',
    body: 'O Peguei já guarda os últimos segundos assim que a câmera abre. Não precisa apertar nada antes de o momento acontecer.',
  },
  ...(Platform.OS === 'ios'
    ? [
        {
          key: 'ios-screen',
          title: 'Não bloqueie a tela',
          body: 'No iPhone, não bloqueie a tela nem saia do app: a câmera para. Para poupar bateria, use o modo bolso, que deixa a tela preta e continua gravando.',
        },
      ]
    : []),
  {
    key: 'hands-free',
    title: 'Grave sem tocar na tela',
    body:
      Platform.OS === 'ios'
        ? 'Aperte um botão de volume ou o Controle da Câmera para começar, e de novo para parar (iOS 17.2 ou mais novo).'
        : 'Aperte um botão de volume, ou o de um controle Bluetooth, para começar, e de novo para parar.',
  },
  {
    key: 'voice',
    title: 'Grave falando "Peguei!"',
    body: 'Ligue o comando de voz em Configurações e diga "Peguei!" para começar e para terminar. Vem desligado porque usa o microfone o tempo todo.',
  },
  {
    key: 'pocket',
    title: 'Modo bolso',
    body: 'O ícone do celular com a lua deixa a tela preta e continua gravando. Ele também liga sozinho quando o celular fica parado.',
  },
  {
    key: 'zoom',
    title: 'Zoom com dois dedos',
    body: 'Além dos botões de zoom, dá para afastar ou aproximar com o gesto de pinça na tela.',
  },
  {
    key: 'tag',
    title: 'Marque o peixe e a isca',
    body: 'Abra o vídeo na galeria e toque no peixe e na isca, logo abaixo do vídeo.',
  },
  {
    key: 'export',
    title: 'Vídeo para Reels e Status',
    body: 'Na prévia do vídeo, Exportar cria uma versão vertical com o peixe e o peso na tela.',
  },
  {
    key: 'select',
    title: 'Vários vídeos de uma vez',
    body: 'Na galeria, segure um vídeo para selecionar vários e apagar ou compartilhar juntos.',
  },
  {
    key: 'beep',
    title: 'Bipe mais alto',
    body: 'Com motor ou água por perto, escolha "Máx." em Configurações > Som.',
  },
  {
    key: 'battery',
    title: 'Leve uma bateria extra',
    body: 'Gravação contínua consome mais bateria que uma câmera parada. Em pescarias ou trilhas longas, um carregador portátil (power bank) resolve.',
  },
  {
    key: 'storage',
    title: 'De olho no armazenamento',
    body: 'Vídeos em 4K ocupam mais espaço. Se o celular estiver cheio, baixe a qualidade de vídeo nas configurações.',
  },
];

export function TipsScreen() {
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="tips-screen"
    >
      <Text style={styles.intro}>
        Dicas rápidas para aproveitar melhor o Peguei.
      </Text>
      {TIPS.map(tip => (
        <View key={tip.key} style={styles.card} testID={`tip-${tip.key}`}>
          <Text style={styles.title} accessibilityRole="header">{tip.title}</Text>
          <Text style={styles.body}>{tip.body}</Text>
        </View>
      ))}
    </ScrollView>
  );
}
