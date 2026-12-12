# EPOCH · RTS

Protótipo jogável de estratégia em tempo real para navegador. O Vau da Pedra mantém a mesma geografia enquanto a civilização avança da Era Primitiva à Antiguidade, ao Medieval e ao Renascimento.

## Jogar localmente

Na raiz do repositório, execute:

```sh
npm run dev
```

Abra http://localhost:8000. O jogo usa JavaScript, Canvas 2D e um atlas de pixel art incluído no repositório. O servidor local requer Python 3. O salvamento usa o armazenamento do navegador.

## Controles

| Ação | Controle |
| --- | --- |
| Selecionar unidades | Clique ou arraste no mapa |
| Mover, coletar ou atacar | Clique direito no terreno, recurso ou alvo |
| Construir | Escolha a construção no HUD e clique no terreno |
| Mover a câmera | WASD ou arraste com o botão do meio |
| Aproximar ou afastar | Roda do mouse |
| Agrupar unidades | Ctrl + 1–9, depois 1–9 para selecionar |
| Navegar pelo minimapa | Clique ou arraste no minimapa |
| Alternar trabalhadores livres | F |
| Selecionar unidades do mesmo tipo | Clique duplo |
| Jogar por toque | Toque na unidade e depois no destino. Arraste para mover a câmera |
| Centralizar seleção | Espaço |
| Pausar ou cancelar construção | P ou Esc |

No **Sandbox**, explore o mapa, desenvolva a economia e avance pelas eras. Em **Conquista**, treine guardas e derrube o posto rival. As incursões começam após 90 segundos. Abra o menu ☰, escolha o modo e clique em **Nova partida** para começar.

## Estrutura

- `src/simulation.js` concentra regras de movimento, economia, construções, eras e adversário.
- `src/renderer.js` desenha cenário, unidades, seleção e minimapa.
- `src/main.js` liga os controles, HUD e salvamento.
- `public/assets/` contém o atlas compartilhado das quatro eras. O manifesto inclui os mapas usados como referência visual.

O recorte inicial usa um cenário fixo de 26 × 17 tiles. A [visão do projeto](docs/epoch.md) registra as próximas metas.

## Testes

```sh
npm test
```
