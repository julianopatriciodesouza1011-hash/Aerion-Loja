# Aerion Loja

[Catálogo do launcher](https://julianopatriciodesouza1011-hash.github.io/Aerion-Loja/catalog.json)

**Gilla** · Criado por Tpbrr_dev. Abra pelo Aerion para usar o rastreamento das mãos e os controles de voz.

## Publicar um jogo

1. Adicione a versão web compilada em `jogos/nome-do-jogo/index.html` com caminhos relativos. Use letras minúsculas, hífens e números na pasta.
2. Inclua `icon.png` e, se quiser, `creator.jpg` e `jogo.json`.

```json
{"title":"Meu jogo","creator":"Tpbrr_dev","online":true,"order":10}
```

3. Envie à branch main. Aguarde a publicação em Actions e reabra a loja.

Os jogos locais recebem o rastreamento quando implementam `window.aerionFrame`. O campo online identifica jogos com rede. Cada jogo implementa suas salas. Publique somente arquivos públicos e código confiável. Links externos abrem fora do launcher.
