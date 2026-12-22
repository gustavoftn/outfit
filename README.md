# Outfit

Montador de looks com fotos reais das suas roupas: setas para trocar cada peça, recorte de fundo com IA, cor detectada automaticamente, looks salvos, planejador da semana e estatísticas do guarda-roupa.

No ar em https://outfit-xi-amber.vercel.app

## Como rodar

```bash
npm install
npm run dev
```

Em `http://localhost:5173/?demo` o app abre com dados de demonstração na memória.

## Recorte de fundo

O modo principal usa `@imgly/background-removal` com ONNX Runtime Web. A IA roda no próprio navegador: as fotos não são enviadas para nenhum serviço de recorte, e não é necessária chave de API. Na primeira utilização, o navegador baixa o modelo (aproximadamente 80 MB) e depois pode reutilizá-lo pelo cache. A velocidade depende do computador e do navegador; GPU/WebGPU é usada quando disponível, com fallback para CPU.

Instale as dependências com `npm install`. Os modos **Fundo liso** e **Sem recorte** continuam disponíveis como alternativas locais.

**Licença:** `@imgly/background-removal` é distribuído sob AGPL. Antes de usar o Outfit comercialmente ou distribuir versões modificadas, confira as obrigações da licença e as condições aplicáveis ao seu projeto.

## Instalar no celular e usar offline

O app é um PWA: no celular, "Adicionar à tela inicial" instala o Outfit (o manifest e os ícones vêm do PR da logo). O service worker (`public/sw.js`) guarda a página, o JS, o CSS e as fontes. A última cópia do guarda-roupa fica no IndexedDB do aparelho, por conta, e é apagada ao sair. As fotos são guardadas à parte: a lista abre primeiro e as fotos chegam em lotes. Com a coluna `img_rev` (`db/2026-12-22-img-rev.sql`), só baixa de novo a foto que mudou. Sem internet, o app abre essa cópia só para leitura; ao voltar a conexão, recarrega do banco.

O service worker só é registrado no build (`npm run build && npm run preview`), não no `npm run dev`.

## Segurança

- Cada tabela (`pieces`, `looks`, `wears`, `plans`) tem RLS ligado com a política `user_id = auth.user_id()` para o papel `authenticated`, e o papel `anonymous` não tem acesso. `user_id` é preenchido pelo próprio banco.
- "Esqueci minha senha" manda um link pelo Neon Auth; o link volta para o site com `?token=` e abre a tela de senha nova. O endereço precisa estar nas origens confiáveis do Neon Auth.

- "Entrar com Google" usa por enquanto as chaves compartilhadas do Neon, que servem só para teste. Antes de abrir o app para outras pessoas, cadastre as suas em Neon > Settings > Auth.
- No Perfil dá para trocar a senha, baixar os dados (JSON com as fotos) e excluir a conta.

## Tecnologias

- Vite e JavaScript
- Neon: autenticação e banco de dados
- `@imgly/background-removal` e ONNX Runtime Web: remoção de fundo com IA no próprio navegador
- Detecção de cor e sugestões de looks executadas localmente
