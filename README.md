# Estante Compartilhada

Sistema de estante virtual para compartilhar com amigos, ler livros e HQs folheando páginas em 3D e assistir vídeos (MP4/WebM) direto no navegador.

Sem dependências externas — usa apenas recursos nativos do Node.js.
No **Render Free**, os arquivos colocados na pasta [`obras/`](obras/) ficam **salvos permanentemente no GitHub** e nunca somem quando o servidor reinicia.

## Como adicionar obras pelo GitHub

1. Dentro da pasta `obras/`, crie uma subpasta com o nome da obra (ex.: `obras/minha-hq/`).
2. Jogue os arquivos lá dentro:
   - **Livros/HQs:** imagens `.jpg`, `.jpeg`, `.png` ou `.webp` (`01.jpg`, `02.jpg`, ... — a primeira vira a capa!).
   - **Vídeos:** arquivo `.mp4` ou `.webm`.
   - *(Opcional)* Um `info.json` com `title`, `author`, `desc` e `type` (`"livro"`, `"hq"` ou `"video"`). Veja o exemplo em [`obras/LEIA-ME.md`](obras/LEIA-ME.md).
3. Faça commit / `git push` para o GitHub. O Render atualiza o site automaticamente e a obra aparece na estante!

## Colaborando com amigos

Adicione seus amigos como colaboradores do repositório no GitHub (**Settings → Collaborators**). Eles podem subir novas páginas JPG direto pelo navegador na pasta da HQ/livro!

## Deploy no Render

- **Runtime**: `Node`
- **Build Command**: deixe vazio
- **Start Command**: `npm start`
- **Health Check Path**: `/health`

*(Nenhuma chave de API ou banco de dados externo é necessário.)*
