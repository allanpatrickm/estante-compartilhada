# Estante Compartilhada

Sistema de estante virtual colaborativa para compartilhar com amigos, criar livros e HQs juntos (enviando páginas em JPG, PNG ou WebP) e guardar vídeos (MP4/WebM).

Sem dependências externas — usa apenas recursos nativos do Node.js.
No **Render Free**, os arquivos e dados ficam salvos permanentemente no **Supabase** (banco Postgres + Storage CDN grátis).

## Passo a passo para colocar no ar (100% grátis)

### 1. Configurar o Supabase

1. Crie uma conta grátis em [supabase.com](https://supabase.com) e clique em **New Project**.
2. Abra o **SQL Editor** do projeto, cole o conteúdo do arquivo [`supabase.sql`](supabase.sql) e clique em **Run**.
   - Isso cria a tabela privada `estante_state` (com RLS ativado) e o bucket público `estante` para as imagens e vídeos.
3. Vá em **Project Settings → API** (ou **API Keys**) e copie:
   - `SUPABASE_URL` (URL do projeto, ex.: `https://xxxx.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` (chave secreta `service_role` — **nunca coloque essa chave no GitHub**)

> **Limites do plano grátis do Supabase:**
> - **1 GB** de espaço total no Storage e **500 MB** no banco.
> - **50 MB** por arquivo individual (ótimo para JPGs e vídeos curtos; se o vídeo for maior, comprima antes).
> - Projetos sem acesso por **7 dias** pausam automaticamente e voltam com 1 clique no painel.

### 2. Subir para o GitHub

Crie um repositório vazio no GitHub (ex.: `estante-compartilhada`) e, dentro desta pasta, rode:

```bash
git remote add origin https://github.com/SEU_USUARIO/estante-compartilhada.git
git push -u origin main
```

### 3. Publicar no Render

1. Acesse [render.com](https://render.com) e clique em **New +** → **Blueprint** (ou **Web Service**).
2. Conecte o repositório `estante-compartilhada`.
3. Preencha as variáveis de ambiente:
   - `SUPABASE_URL` = URL do seu projeto Supabase
   - `SUPABASE_SERVICE_ROLE_KEY` = chave secreta `service_role`
   - `SUPABASE_BUCKET` = `estante`
4. Clique em **Deploy**.

Quando terminar, o Render vai gerar um link público (`https://estante-compartilhada.onrender.com`) para você compartilhar com seus amigos!

## Uso local (opcional)

Se você rodar `npm start` sem as variáveis do Supabase, o servidor usa armazenamento local automático em `data/db.json` e `uploads/`.
