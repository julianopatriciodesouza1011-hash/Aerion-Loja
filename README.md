# Aerion Loja

[Catálogo do launcher](https://julianopatriciodesouza1011-hash.github.io/Aerion-Loja/catalog.json)

**[Helios](https://julianopatriciodesouza1011-hash.github.io/Aerion-Loja/jogos/helios/)** · Para usar a câmera e os ponteiros do Aerion, [instale o Aerion Android 4.22.3](https://github.com/julianopatriciodesouza1011-hash/Aerion-Loja/releases/download/v4.22.3/Aerion-Helios-4.22.3.apk) e abra Loja → Jogos → Helios.

**Gilla** · Criado por Tpbrr_dev. No Aerion, abra **Menu → Jogar → Puxar câmera** para gravar. Veja como [configurar os controles e usar a câmera](jogos/gilla/CONTROLES.md).

## Publicar um jogo

1. Adicione a versão web compilada em `jogos/nome-do-jogo/index.html` com caminhos relativos. Use letras minúsculas, hífens e números na pasta.
2. Inclua `icon.png` e, se quiser, `creator.jpg` e `jogo.json`.

```json
{"title":"Meu jogo","creator":"Tpbrr_dev","online":true,"order":10}
```

3. Envie à branch main. Aguarde a publicação em Actions e reabra a loja.

Os jogos locais recebem o rastreamento quando implementam `window.aerionFrame`. O campo online identifica jogos com rede. Cada jogo implementa suas salas. Publique somente arquivos públicos e código confiável. Links externos abrem fora do launcher.

## Controle opcional

Para jogos hospedados aqui, inclua `"controller": true` no objeto de `jogo.json`. O padrão é desligado. O Gilla tem integração própria com o controle e a câmera VR. Nos demais jogos, a publicação carrega o script AerionPad antes do jogo. Não inclua outra cópia do script.

Exemplo de jogo com controle em `jogos/corrida/jogo.json`

```json
{"title":"Corrida","controller":true,"online":false}
```

O jogo pode consultar `window.AerionPad?.state` em cada quadro ou definir `window.onAerionPad = estado => { ... }`. Leia o estado para definir as velocidades e as ações do seu motor. O launcher não simula teclado. Um jogo sem código de movimento ou tiro precisa implementar as ações que vai usar.

```js
window.AerionPad?.configure({shoot:"RT", aim:"LT", jump:"A", interact:"Y"});
function entrada() {
  const pad = window.AerionPad?.state;
  return {
    lateral: pad?.moveX ?? 0,
    frente: -(pad?.moveY ?? 0),
    miraX: pad?.lookX ?? 0,
    miraY: pad?.lookY ?? 0,
    tiro: (pad?.actions.shoot ?? 0) > 0.5,
    mirar: (pad?.actions.aim ?? 0) > 0.5
  };
}
```

- Os analógicos vão de -1 a 1, com Y negativo para cima. A zona morta é de 15%. Gatilhos e botões vão de 0 a 1. Confira `connected` e use o delta de tempo do jogo para mover o personagem.
- `move` e `look` aceitam L, R, DPad ou Off. Outras ações aceitam LT, RT, A, B, X, Y, LB, RB, L3, R3, Up, Down, Left, Right, Start, Select ou Off. Os nomes dos botões seguem as posições do Xbox. `state.buttons` também expõe LX, LY, RX e RY.
- O jogador pode segurar o canto superior direito por 0,85 segundo ou o jogo pode chamar `window.AerionPad?.open()`. Salvar guarda a escolha por jogo neste aparelho. Restaurar recupera os padrões do jogo. Ao abrir o painel os comandos ficam neutros.
- Emparelhe nas configurações do celular. Use o modo gamepad do controle. A leitura depende dos perfis que Android ou iOS reconhecem. Um controle por vez. Remotos em modo teclado ou mouse não têm suporte garantido.
