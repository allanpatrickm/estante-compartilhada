# Estante Compartilhada

Sistema de estante virtual colaborativa para compartilhar com amigos, criar livros e HQs juntos (enviando páginas em JPG, PNG ou WebP) e guardar vídeos (MP4/WebM).

Sem dependências externas — usa apenas recursos nativos do Node.js.

## Subir no GitHub e publicar no Render

### 1. Subir para o GitHub

Crie um repositório vazio no GitHub (por exemplo, `estante-compartilhada`) e, dentro desta pasta, rode:

```bash
git remote add origin https://github.com/SEU_USUARIO/estante-compartilhada.git
git branch -M main
git push -u origin main
```

### 2. Publicar no Render

1. Acesse [render.com](https://render.com) e clique em **New +** → **Web Service** (ou **Blueprint** para usar o `render.yaml` automaticamente).
2. Conecte seu repositório `estante-compartilhada` do GitHub.
3. Configurações (já preenchidas se usar Blueprint):
   - **Runtime**: `Node`
   - **Build Command**: deixe vazio (ou `npm install`)
   - **Start Command**: `npm start`
   - **Health Check Path**: `/health`
4. Clique em **Deploy**. O Render vai gerar um link público (`https://estante-compartilhada.onrender.com`) para você enviar aos seus amigos.

> **Importante sobre armazenamento no Render:**
> No plano **Free**, o disco do Render é **efêmero** — os livros, páginas e vídeos enviados podem ser apagados quando o servidor reiniciar ou houver um novo deploy.
> Para manter os arquivos salvos permanentemente no Render:
> - No painel do serviço, vá em **Disks** e adicione um **Persistent Disk** (disponível a partir do plano Starter) montado em `/var/data`.
> - Depois, em **Environment**, altere:
>   - `DATA_DIR` = `/var/data/data`
>   - `UPLOADS_DIR` = `/var/data/uploads`

## Recursos

- **Livros e HQs colaborativos**: qualquer amigo pode adicionar páginas JPG/PNG/WebP em obras existentes pelo botão **+ Páginas / Gerenciar**.
- **Reordenação e capa**: arraste as miniaturas ou use `←`/`→`, `★` para definir a capa e `✕` para remover.
- **Vídeos MP4/WebM**: player com suporte a avançar/voltar (HTTP `Range`).
- **Múltiplas estantes**: crie estantes separadas e proteja com **PIN opcional**.
- **Leitor flipbook 3D**: efeito de folhear páginas, 1 ou 2 páginas, tema claro/escuro e busca.
