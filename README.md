# Outfit

Montador de looks com fotos reais das suas roupas: setas para trocar cada peça, recorte de fundo com IA, cor detectada automaticamente, looks salvos, planejador da semana e estatísticas do guarda-roupa.

No ar em https://outfit-montador.vercel.app

## Como rodar

```bash
npm install
npm run dev
```

Em `http://localhost:5173/?demo` o app abre com dados de demonstração na memória.

## Recorte de fundo

O modo principal usa `@imgly/background-removal` com ONNX Runtime Web. A IA roda no próprio navegador: as fotos não são enviadas para remove.bg nem para uma API paga, e não é necessária chave de API. Na primeira utilização, o navegador baixa o modelo (aproximadamente 80 MB) e depois pode reutilizá-lo pelo cache. A velocidade depende do computador e do navegador; GPU/WebGPU é usada quando disponível, com fallback para CPU.

Instale as dependências com `npm install`. Os modos **Fundo liso** e **Sem recorte** continuam disponíveis como alternativas locais.

**Licença:** `@imgly/background-removal` é distribuído sob AGPL. Antes de usar o Outfit comercialmente ou distribuir versões modificadas, confira as obrigações da licença e as condições aplicáveis ao seu projeto.

## Tecnologias

- Vite e JavaScript
- Neon: autenticação e banco de dados
- remove.bg API: remoção de fundo com IA via backend serverless
- Detecção de cor e sugestões de looks executadas localmente
