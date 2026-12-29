# Como adicionar livros, HQs e vídeos fixos pelo GitHub

Crie **uma subpasta para cada obra** dentro de `obras/`:

```text
obras/
  minha-hq/
    01.jpg        <- primeira imagem vira a capa!
    02.jpg
    03.jpg
    info.json     <- opcional (título, autor, sinopse, tipo)
  meu-video/
    video.mp4
    info.json     <- opcional
```

## Dicas rápidas
- **Ordem das páginas:** os arquivos são ordenados naturalmente pelo nome (`01.jpg`, `02.jpg`, ..., `10.jpg`).
- **Formatos aceitos:**
  - Livros e HQs: `.jpg`, `.jpeg`, `.png`, `.webp`
  - Vídeos: `.mp4`, `.webm`
- **Sem `info.json` também funciona!** O nome da pasta vira o título automaticamente (ex.: `minha-hq` → `minha hq`, detectado como HQ; se só tiver vídeo, vira Vídeo).
- **Exemplo de `info.json` (opcional):**

```json
{
  "title": "Aventuras na Galáxia",
  "author": "Ana e Lucas",
  "desc": "HQ feita em conjunto pela turma.",
  "type": "hq"
}
```

Valores aceitos para `"type"`: `"livro"`, `"hq"` ou `"video"`.
