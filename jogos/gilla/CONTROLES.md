# Gilla para Aerion XR · 0.54

## Câmera portátil

Abra **Menu → Jogar → Puxar câmera** ou escolha Câmera nos atalhos da palma. Para trazer de volta uma câmera que ficou longe, use o mesmo comando.

- Aponte para a imagem e segure a pinça ou o gatilho. Arraste e solte para posicionar. Com a mão rastreada, aproxime ou afaste a mão para controlar a distância.
- **Fixar** mantém a câmera no cenário. **Seguir** acompanha você. **Virar** alterna a frontal e a traseira, inclusive durante a gravação. Os botões de menos e mais ajustam o zoom.
- **Gravar** inicia o vídeo. Use **Parar e salvar** na câmera, no menu ou nos atalhos. A gravação termina após 3 minutos ou cerca de 80 MB. **Foto** salva a imagem da lente. **Guardar** retira o objeto da cena.
- **Ajustes** permite escolher vídeo vertical ou horizontal, qualidade até HD e microfone opcional. O vídeo usa só a imagem da lente virtual. A interface, o som interno e o áudio dos demais jogadores ficam de fora.
- **Rever** reproduz o último clipe sem som no visor. Se o aparelho permitir armazenamento local, a última gravação continua disponível após reabrir o jogo. Cada nova gravação substitui essa cópia. Para conservar os arquivos, verifique o download ou use **Ajustes → Baixar último vídeo**. No Aerion, a exportação depende da ponte GilaCapture ou do suporte a downloads no WebView. O formato é WebM ou MP4 conforme o codificador disponível.
- Configure os botões em **Menu → Controles → Câmera**. No perfil padrão de teclado, C chama a câmera, V grava ou para, X vira a lente e P alterna entre fixar e seguir.

## Primeira partida

1. Pareie o controle nas configurações Bluetooth do aparelho. Abra o jogo pelo Aerion e aperte um botão para o controle aparecer.
2. Nos painéis, mire e solte o gatilho para selecionar. Para rolar, segure e arraste. Também dá para usar pinça. Em Salas, use Explorar para entrar no jogo.
3. Abra **Menu → Controles**. O botão superior esquerdo alterna entre os dispositivos. A linha E / D mostra o rastreamento de cada mão.
4. Escolha Mãos, Jogo, Andar ou Mira. Selecione a ação, solte os botões, deixe o analógico no centro e pressione a nova entrada em até 10 segundos. Também dá para inclinar o analógico na direção desejada.
5. A entrada sai da função antiga e substitui os comandos da ação escolhida. Para remover uma associação, escolha Desvincular e toque na ação. Para voltar ao perfil original do dispositivo, selecione Restaurar padrão e confirme. O jogo guarda os ajustes neste aparelho por perfil. Dois controles com identificação e disposição idênticas compartilham o perfil.

## Comandos iniciais

| Controle | Fechar a mão | Pinça | Abrir menu |
| --- | --- | --- | --- |
| PS4 com mapeamento padrão | L2 / R2 | L1 / R1 | Options |
| Joy-Con em par | ZL / ZR | L / R | + |
| Gamepad padrão | LT / RT | LB / RB | Start |
| VR Box simples em modo gamepad | B0 | B1 | B2, se houver |
| Controle em modo teclado | Q / Enter | E / Espaço | M ou Esc |
| Controle em modo mouse | Clique esquerdo | Clique direito | Clique do meio |

Solte o gatilho para abrir a mão. Em gamepads de dois analógicos, o esquerdo move o personagem e o direito ajusta a mira e a posição das mãos virtuais. O clique do analógico esquerdo permite correr. Em modo teclado, use as setas ou WASD. Se o controle simples não tiver Menu, olhe para baixo para ver os atalhos. Também dá para levantar a palma esquerda ou abrir as configurações pelo launcher.

Alguns controles enviam números de botão diferentes. Use a indicação de entrada na aba Controles para descobrir qual sinal chegou. Se só o volume do aparelho mudar, escolha o modo gamepad, teclado ou mouse do controle. Comandos consumidos pelo sistema não chegam ao jogo.

## Fora da câmera

**Fora da câmera** começa ligado. A troca é independente para cada braço. Enquanto a câmera vê a mão, ela define a posição e a rotação. Os gatilhos continuam funcionando. Ao perder a mão, o jogo aguarda uma pausa curta para evitar oscilações e usa a melhor informação disponível.

- **6DoF** usa posição e rotação recebidas do controle.
- **3DoF** usa rotação e estima a posição em torno do cotovelo. Mover o controle sem girar não mede deslocamento.
- **Virtual** usa a direção da cabeça e os analógicos. É o modo para controles que enviam só botões ou eixos.
- **—** indica que a mão não está disponível. Ao desligar Fora da câmera, a posição depende do rastreamento da câmera. Ainda é possível navegar nos painéis com a cabeça e os botões.

Em Mira, escolha Cabeça para manter o ponteiro de menu no olhar. No modo automático, o controle rastreado fora da câmera pode apontar para o painel. Se os dois estiverem disponíveis, o direito tem prioridade.

## Giroscópio do Joy-Con original

Se o ambiente oferecer WebHID, abra **Autorizar Joy-Con**, toque na tela quando solicitado e selecione o dispositivo no diálogo do sistema. Repita para o outro lado, se necessário. Com os botões voltados para cima e os gatilhos apontados para a frente, mantenha o controle parado por um instante. Aponte para a frente e use **Centralizar**. Repita se a mira desviar. O sensor inercial sozinho permite 3DoF. A leitura é experimental e pode variar por sistema e driver.

Se o botão de autorização não aparecer, o launcher precisa fornecer a rotação para usar 3DoF. O pareamento Bluetooth por si só não entrega dados de movimento ao jogo. A aba mostra o que efetivamente chegou.

## Integração opcional com o launcher

Este ZIP contém o jogo web. O aplicativo nativo do Aerion não está incluído. As pontes antigas continuam aceitando os pacotes originais. O jogo consulta a Gamepad API e aceita eventos de teclado e mouse. Para um launcher que também exponha sensores, o quarto argumento de aerionFrame na ponte v2 aceita o campo opcional gamepads, ou controllers, com o estado atual completo a cada quadro. Uma lista não vazia substitui a lista do navegador.

Exemplo de um controle da mão direita com posição relativa à câmera

```json
{
  "gamepads": [
    {
      "id": "Controle VR direito",
      "handedness": "right",
      "mapping": "xr-standard",
      "buttons": [0.85, 0, 0, 0],
      "axes": [0, 0, 0, 0],
      "pose": {
        "space": "camera",
        "orientation": [0, 0, 0, 1],
        "position": [0.22, -0.18, -0.47]
      }
    }
  ]
}
```

Use left ou right. Os botões variam de 0 a 1 e os eixos de −1 a 1. A pose usa quatérnio [x,y,z,w] normalizado e posição em metros. X aponta para a direita, Y para cima e −Z para a frente. O espaço local usa o referencial de head do Aerion. Para um sensor relativo, use relative e envie apenas orientation. Sem posição real, omita position ou marque emulatedPosition. Quando perder o rastreamento, omita pose ou envie lost dentro dela. Retire o dispositivo da lista ao desconectar.

Validação em navegador com entradas e visor simulados. A precisão dos sensores e o acesso ao Bluetooth precisam de verificação no aparelho.