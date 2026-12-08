# Hojea

Buscador de documentos por contenido para Windows. Escribes una palabra, por ejemplo un nombre, y te dice en qué archivos aparece **por dentro**: Word, Excel, PowerPoint, PDF y más. Todo ocurre en tu ordenador, sin subir nada a ninguna parte.

> *Hojea*: de hojear, echar un vistazo rápido al interior de algo.

## Para qué sirve

El buscador de Windows localiza archivos por nombre y falla a menudo con el contenido. Hojea lee el texto de tus documentos, lo guarda en un índice local y responde en milisegundos.

```
$ hojea search pepito perez

informe.docx
  C:\Documentos\informe.docx
  El cliente [Pepito] [Pérez] solicitó una revisión del contrato de mantenimiento…

1 resultado
```

## Qué hace hoy

- Lee **Word, Excel y PowerPoint** (`.docx/.xlsx/.pptx` y también los antiguos `.doc/.xls/.ppt`), **OpenDocument** (`.odt/.ods/.odp`), **PDF**, **correos** (`.eml` y `.msg` de Outlook), el contenido de los **`.zip`** y texto (`.txt`, `.md`, `.csv`, `.html`, `.json`, `.log`).
- En Word incluye tablas, cabeceras, pies y notas; en Excel, todas las hojas con textos y números; en PowerPoint, diapositivas y notas del orador.
- Busca también por el **nombre del archivo y de sus carpetas**, de cualquier formato (también imágenes, vídeos o programas, de los que solo guarda el nombre).
- Busca **sin importar tildes ni mayúsculas**: `perez` encuentra "Pérez".
- Acepta el **comienzo de una palabra** (`migrac` encuentra "migración") y **frases exactas** entre comillas.
- **Tolera erratas**: si una palabra no existe en ningún documento, propone las del índice que se le parecen (`pepit0` → "Pepito", `migracon` → "migración") y te dice qué ha corregido.
- Ordena por relevancia (BM25) y muestra el fragmento con la coincidencia marcada.
- **Indexado incremental**: la segunda vez solo lee lo que ha cambiado y quita del índice lo que has borrado.
- **Vigilante de carpetas** (`hojea watch`, y automático en `hojea ui`): al guardar, crear, renombrar o borrar un archivo, el índice se actualiza solo, sin volver a recorrer la carpeta.
- Si un archivo está corrupto, lo anota y sigue con el resto.
- **Interfaz en el navegador** (`hojea ui`): búsqueda en vivo, filtros por tipo y fragmentos resaltados, en claro u oscuro.

## Cómo funciona

```
carpetas ──► scanner ──► extractores ──► SQLite FTS5 ◄── búsqueda
             (mtime y      (un lector       (índice de       (BM25, prefijos,
              tamaño)       por formato)     texto completo)   fragmentos)
```

- `src/extractors`: un lector por formato. Los formatos de Office son archivos zip con XML, así que se leen sin Office instalado.
- `src/index`: recorrido de carpetas, base de datos, búsqueda y corrección de erratas.
- `src/watch.ts`: vigilante de carpetas que actualiza solo lo que cambia.
- `src/ui` y `ui/`: servidor local y página de la interfaz (HTML, CSS y JS sin dependencias).
- `src/desktop`: ventana de escritorio (Electron) que reutiliza esa misma página.
- `src/cli.ts`: línea de comandos para usarlo ya.

El índice vive en `%APPDATA%\Hojea\index.db` en Windows y en `~/.local/share/hojea/index.db` en Linux. Se puede cambiar con `--db` o con la variable `HOJEA_DB`. Si ya tenías un índice de cuando la aplicación se llamaba Peek (`%APPDATA%\Peek` o `~/.local/share/peek`), se sigue usando.

## Uso

Requiere Node.js 22 o superior.

```bash
npm install
npm run hojea -- index "C:\Users\tu-usuario\Documents"
npm run hojea -- index --auto
npm run hojea -- search pepito
npm run hojea -- search "ciudad real" --ext docx,xlsx
npm run hojea -- search contrato --since 3m --min-size 1MB --in "C:\Users\tu-usuario\Documents\Clientes"
npm run hojea -- stats
npm run hojea -- watch "C:\Users\tu-usuario\Documents"
npm run hojea -- ui
```

Comandos: `index <carpeta...>`, `search <texto>`, `forget <carpeta>`, `stats`, `watch [carpeta...]`, `ui`. Opciones de búsqueda: `--since`, `--before`, `--in`, `--min-size`, `--max-size`. Otras opciones: `--auto` (indexa Documentos, Escritorio, Descargas y OneDrive si existen), `--db`, `--limit`, `--ext`, `--exact` (no corrige erratas), `--verbose`, `--port`, `--no-open`, `--no-watch`, `--ocr`.

### Vista previa

En la interfaz, el botón **Vista previa** de cada resultado (o un clic en su nombre) abre el texto que Hojea ha indexado del archivo, con tus palabras marcadas. Puedes saltar entre coincidencias con **Anterior** y **Siguiente** (o con `Intro` y `Mayús+Intro` dentro del texto) y abrir el archivo o su carpeta desde ahí. Funciona igual con Word, Excel, PDF, correos, zips e imágenes leídas con OCR, y también con las palabras corregidas cuando hay una errata. En documentos muy largos se muestra la parte donde está la primera coincidencia.

### Filtrar por fecha, carpeta y tamaño

Además del tipo de archivo, los resultados se pueden acotar por cuándo se modificaron, por la carpeta (incluidas sus subcarpetas) y por el tamaño. En la interfaz son los tres desplegables bajo los tipos; en la línea de comandos:

- `--since` y `--before`: `2025-03-31`, `2025-03` (todo el mes), `hoy` o relativas hacia atrás como `7d`, `2w`, `3m`, `1y`. `--before` incluye el día entero que indiques.
- `--in <carpeta>`: solo archivos de esa carpeta y las de dentro.
- `--min-size` y `--max-size`: `500KB`, `2MB`, `1,5GB`.

Los filtros se combinan entre sí y con el tipo de archivo, y también valen cuando Hojea corrige una errata.

### Indexar el equipo con un clic

En la interfaz, el botón **Indexar mi equipo** (y el cuadro «Indexar carpetas») detecta las carpetas donde se suelen guardar documentos (Documentos, Escritorio, Descargas y OneDrive, o las equivalentes en Linux), te deja marcar cuáles quieres y las indexa una detrás de otra mostrando cuántos archivos lleva. Si una carpeta está dentro de otra (OneDrive suele contener a Documentos), solo se propone la de fuera. Hojea nunca indexa tu carpeta personal entera y se salta `AppData`, `Program Files`, `ProgramData`, `node_modules` y otras carpetas de sistema o de programación.

### Imágenes y PDF escaneados (OCR)

Un PDF escaneado, una captura de pantalla o la foto de un cartel son solo imágenes, así que no tienen texto que leer. Con `--ocr` (o la casilla del cuadro de indexado en la interfaz) Hojea lee las imágenes (PNG, JPG, WebP, BMP, GIF y TIFF) y dibuja las páginas sin texto de los PDF y las lee con [Tesseract](https://github.com/naptha/tesseract.js) en español e inglés. Todo ocurre en tu equipo: los datos de idioma vienen en las dependencias y no se descarga nada.

```bash
npm run hojea -- index "C:\Users\tu-usuario\Escaneos" --ocr
```

Es lento (de uno a varios segundos por página), por eso es opcional. Si indexaste una carpeta sin OCR, las imágenes y los PDF escaneados se encuentran por el nombre y se leen la próxima vez que indexes con `--ocr`; lo ya leído no se repite. Se saltan las imágenes de menos de 8 KB (iconos) y de más de 30 MB, y se descartan las líneas sin letras ni números de verdad, para que una foto sin texto no llene el índice de basura.

![Resultados de buscar «pepit0»: Hojea corrige la errata y resalta la coincidencia](docs/light-resultados.png)

### Interfaz

`hojea ui` arranca un servidor local y abre la página en tu navegador. Desde ahí puedes buscar, filtrar por tipo (Word, Excel, PowerPoint, PDF, texto) e indexar una carpeta escribiendo su ruta. Cada resultado tiene **Abrir** (con el programa que uses para ese tipo de archivo), **Mostrar en carpeta** y **Copiar ruta**. Pulsa `/` para ir al cuadro de búsqueda y `Esc` para borrarlo.

Es solo para ti: el servidor escucha únicamente en `127.0.0.1`, exige un token distinto en cada arranque, comprueba la cabecera `Host` (contra DNS rebinding) y aplica una política CSP estricta. Solo abre archivos que están en el índice, nunca una ruta cualquiera.

### Ventana de escritorio

Hojea también funciona como aplicación de escritorio, sin abrir el navegador: es la misma interfaz dentro de una ventana propia, con el vigilante de carpetas activo mientras está abierta.

```bash
npm install
npm run desktop
```

Si tienes `ignore-scripts=true` en tu configuración de npm, el binario de Electron no se descarga solo; ejecuta una vez `node node_modules/electron/install.js`.

![Cuadro para indexar una carpeta, en modo oscuro](docs/dark-dialogo.png)

### Instalador para Windows

```bash
npm run dist
```

Genera `release/Hojea Setup <versión>.exe` (instalador NSIS, sin permisos de administrador, con elección de carpeta). `docs/release-workflow.yml` es una plantilla de GitHub Actions que construye el instalador en Windows y lo adjunta a una release cuando subes una etiqueta `v*`: cópiala a `.github/workflows/release.yml` para activarla. El instalador no está firmado, así que Windows SmartScreen avisará la primera vez.

## Pruebas

```bash
npm test
```

Cubren cada lector sobre archivos reales de ejemplo (`test/fixtures`), la búsqueda sin tildes, el indexado incremental, los archivos corruptos y las carpetas que se ignoran. En GitHub se ejecutan en Windows y Linux.

## Hoja de ruta

Se sigue en el tablero de GitHub Projects del repositorio.

- [x] Lectores de texto para Office, PDF y texto plano
- [x] Índice SQLite FTS5 con ranking
- [x] Búsqueda sin tildes ni mayúsculas
- [x] Vigilante de carpetas que reindexa al guardar un archivo
- [x] Tolerancia a erratas (`pepit0` → "Pepito")
- [x] Interfaz local en el navegador (`hojea ui`)
- [x] Ventana de escritorio propia (Electron)
- [x] Abrir el archivo o su carpeta desde el resultado
- [x] Buscar también por nombre de archivo y de carpeta
- [x] Indexar el equipo entero con un clic
- [x] OCR para PDF escaneados
- [x] OCR en imágenes y capturas
- [x] Instalador para Windows (`npm run dist`)
- [x] Filtros por fecha, carpeta y tamaño
- [x] Vista previa del documento dentro de la ventana

## Límites conocidos

- Dentro de un `.zip` solo se leen los formatos que Hojea ya entiende (sin entrar en zips anidados, con un tope de 500 archivos y 200 MB descomprimidos) y nunca se usa OCR (tampoco en sus imágenes).
- Los archivos cifrados con contraseña no se pueden leer y se anotan como error.
- Las imágenes y los PDF que son solo imágenes solo se leen con `--ocr`; la calidad depende de la nitidez, y un texto a mano o muy pequeño suele salir mal.
- De los archivos de más de 100 MB solo se guarda el nombre: no se lee su contenido.

## Licencia

MIT
