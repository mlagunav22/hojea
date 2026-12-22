# Hojea

Buscador de documentos por contenido para **Windows y Ubuntu (Linux)**. Escribes una palabra, por ejemplo un nombre, y te dice en qué archivos aparece **por dentro**: Word, Excel, PowerPoint, PDF y más. Todo ocurre en tu ordenador, sin subir nada a ninguna parte.

> *Hojea*: de hojear, echar un vistazo rápido al interior de algo.

![Hojea buscando «garantia» en modo oscuro: resultados con fragmentos a la izquierda y vista previa del documento a la derecha](docs/busqueda-oscuro.png)

## Cómo se ve

Una ventana de tres paneles, como un explorador de archivos: **carpetas** a la izquierda, **contenido** en el centro con el buscador arriba, y la **vista previa** del documento a la derecha. Sigue el tema claro u oscuro del sistema.

![Explorando una carpeta indexada en modo claro, con el documento seleccionado en la vista previa](docs/explorador-claro.png)

Cada archivo tiene un menú de tres puntos (también con clic derecho) con **Abrir**, **Mostrar en carpeta**, **Copiar ruta** y **Vista previa**.

![Menú de tres puntos de un archivo](docs/menu-claro.png)

Los **filtros** (tipo de archivo, fecha de modificación y tamaño) están en un desplegable; los activos aparecen como etiquetas que se quitan con la ×.

![Desplegable de filtros con los filtros Word y Último año activos](docs/filtros-oscuro.png)

El **+** del panel de carpetas abre el cuadro de **indexado**: propone las carpetas habituales del equipo, permite indicar otra y activar el OCR.

![Cuadro para indexar carpetas, en modo oscuro](docs/indexar-oscuro.png)

El **engranaje** abre los **ajustes**: tema, densidad de la lista, OCR, las carpetas indexadas (reindexar o quitar cada una) y los datos de la aplicación.

![Panel de ajustes en modo oscuro](docs/ajustes-oscuro.png)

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

- Lee **Word, Excel y PowerPoint** (`.docx/.xlsx/.pptx` y también los antiguos `.doc/.xls/.ppt`), **OpenDocument** (`.odt/.ods/.odp`), **PDF**, **libros electrónicos** (`.epub`, con los capítulos en su orden), **RTF**, **correos** (`.eml` y `.msg` de Outlook), el contenido de los **`.zip`** y texto (`.txt`, `.md`, `.csv`, `.html`, `.json`, `.log`).
- En Word incluye tablas, cabeceras, pies y notas; en Excel, todas las hojas con textos y números; en PowerPoint, diapositivas y notas del orador.
- Busca también por el **nombre del archivo y de sus carpetas**, de cualquier formato (también imágenes, vídeos o programas, de los que solo guarda el nombre).
- Busca **sin importar tildes ni mayúsculas**: `perez` encuentra "Pérez".
- Acepta el **comienzo de una palabra** (`migrac` encuentra "migración") y **frases exactas** entre comillas.
- **Tolera erratas**: si una palabra no existe en ningún documento, propone las del índice que se le parecen (`pepit0` → "Pepito", `migracon` → "migración") y te dice qué ha corregido.
- Ordena por relevancia (BM25) y muestra el fragmento con la coincidencia marcada.
- **Indexado incremental**: la segunda vez solo lee lo que ha cambiado y quita del índice lo que has borrado.
- **Vigilante de carpetas** (`hojea watch`, y automático en `hojea ui`): al guardar, crear, renombrar o borrar un archivo, el índice se actualiza solo, sin volver a recorrer la carpeta.
- Si un archivo está corrupto, lo anota y sigue con el resto.
- **Ventana tipo explorador** (`hojea ui` en el navegador, o la aplicación de escritorio): árbol de carpetas, lista ordenable, búsqueda en vivo con fragmentos resaltados y vista previa fija, en claro u oscuro.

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

Funciona en Windows y en Linux. El índice vive en `%APPDATA%\Hojea\index.db` en Windows y en `~/.local/share/hojea/index.db` en Linux. Se puede cambiar con `--db` o con la variable `HOJEA_DB`. Si venías de cuando la aplicación se llamaba Peek (`%APPDATA%\Peek` o `~/.local/share/peek`), la primera vez que se abre Hojea copia ese índice a la ruta nueva; el original no se toca y se puede borrar a mano cuando quieras.

## Uso

Para usarlo desde el código fuente hace falta Node.js 22 o superior (consulta más abajo cómo instalarlo y cómo generar el instalador).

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

### Progreso y cancelar al indexar

Mientras indexa, el diálogo (y el de Ajustes al reindexar) enseña una barra con los archivos revisados, los nuevos, los actualizados y los que han dado error, y el archivo que se está leyendo ahora. El botón **Cancelar** termina el archivo en curso y se detiene: cada archivo se guarda entero o no se toca, así que el índice nunca queda a medias, y no se borra nada de lo que aún no se había revisado. Al volver a indexar, sigue donde se quedó, porque solo procesa lo que falta o ha cambiado. En la línea de comandos hace lo mismo `Ctrl+C`.

### Sintaxis de búsqueda

| Escribes | Encuentra |
| --- | --- |
| `informe ventas` | documentos con las dos palabras |
| `"informe anual"` | la frase exacta |
| `gato OR perro` | documentos con una u otra (`OR` en mayúsculas) |
| `informe -borrador` | con «informe» pero sin «borrador» |
| `informe NOT borrador` | lo mismo que el guion (`NOT` en mayúsculas) |
| `"informe anual" -borrador` | la frase, sin esa palabra |
| `-"versión antigua"` | excluye una frase |

El «y» se aplica antes que el «o»: `a b OR c` significa «(a y b) o c». Una búsqueda necesita al menos una palabra que sí deba aparecer; con solo exclusiones, Hojea te lo indica en lugar de devolver todo. La corrección de erratas sigue funcionando con los operadores. En la interfaz, el botón `?` junto al buscador enseña estos ejemplos.

### Búsquedas guardadas e historial

Con la búsqueda escrita, el icono del marcador junto al buscador la guarda con un nombre. Se guardan la consulta y también los filtros que tenías (tipo, fecha, tamaño y carpeta), y aparecen en el panel izquierdo, bajo las carpetas: un clic las restaura tal cual, el lápiz cambia el nombre y la cruz la elimina. Puedes guardar hasta 100.

Al hacer clic en el buscador vacío se despliegan tus últimas 20 búsquedas. Entran las que lanzas con `Intro`, las que abres desde una lista guardada o el historial, y las que dejan resultados en pantalla un momento; una búsqueda igual a la anterior no se repite. En los ajustes (Búsqueda) puedes desactivar el historial o borrarlo. Todo se guarda en el índice local, en tu equipo, y no sale de él.

### Vista previa

Al seleccionar un archivo (con un clic, o con las flechas del teclado), el panel de la derecha muestra el texto que Hojea ha indexado de él, con tus palabras marcadas. Puedes saltar entre coincidencias con las flechas ▲ ▼ del panel (o con `Intro` y `Mayús+Intro` dentro del texto) y abrir el archivo o su carpeta desde ahí. Funciona igual con Word, Excel, PDF, correos, zips e imágenes leídas con OCR, y también con las palabras corregidas cuando hay una errata. En documentos muy largos se muestra la parte donde está la primera coincidencia. El botón de la barra superior oculta o muestra el panel, y se recuerda al cerrar; el ancho del panel de carpetas y del de vista previa se ajusta arrastrando las barras de separación.

### Filtrar por fecha, carpeta y tamaño

Además del tipo de archivo, los resultados se pueden acotar por cuándo se modificaron, por la carpeta (incluidas sus subcarpetas) y por el tamaño. En la interfaz están en el botón **Filtros** de la barra superior (los activos se ven como etiquetas, y la carpeta es la que tengas elegida en el árbol); en la línea de comandos:

- `--since` y `--before`: `2025-03-31`, `2025-03` (todo el mes), `hoy` o relativas hacia atrás como `7d`, `2w`, `3m`, `1y`. `--before` incluye el día entero que indiques.
- `--in <carpeta>`: solo archivos de esa carpeta y las de dentro.
- `--min-size` y `--max-size`: `500KB`, `2MB`, `1,5GB`.

Los filtros se combinan entre sí y con el tipo de archivo, y también valen cuando Hojea corrige una errata.

### Indexar el equipo con un clic

En la interfaz, el botón **Indexar mi equipo** (que aparece cuando aún no hay nada indexado), el **+** del panel de carpetas y el botón «Añadir carpetas» de los ajustes abren el cuadro «Indexar carpetas», que detecta las carpetas donde se suelen guardar documentos (Documentos, Escritorio, Descargas y OneDrive, o las equivalentes en Linux), te deja marcar cuáles quieres y las indexa una detrás de otra mostrando cuántos archivos lleva. Si una carpeta está dentro de otra (OneDrive suele contener a Documentos), solo se propone la de fuera. Hojea nunca indexa tu carpeta personal entera y se salta `AppData`, `Program Files`, `ProgramData` y otras carpetas de sistema. También se salta por defecto las carpetas de dependencias de programación (`node_modules`, `site-packages` y `__pycache__`); si quieres que entren, actívalo en los ajustes (más abajo).

### Imágenes y PDF escaneados (OCR)

Un PDF escaneado, una captura de pantalla o la foto de un cartel son solo imágenes, así que no tienen texto que leer. Con `--ocr` (o la casilla del cuadro de indexado en la interfaz) Hojea lee las imágenes (PNG, JPG, WebP, BMP, GIF y TIFF) y dibuja las páginas sin texto de los PDF y las lee con [Tesseract](https://github.com/naptha/tesseract.js) en español e inglés. Todo ocurre en tu equipo: los datos de idioma vienen en las dependencias y no se descarga nada.

```bash
npm run hojea -- index "C:\Users\tu-usuario\Escaneos" --ocr
```

Es lento (de uno a varios segundos por página), por eso es opcional. Si indexaste una carpeta sin OCR, las imágenes y los PDF escaneados se encuentran por el nombre y se leen la próxima vez que indexes con `--ocr`; lo ya leído no se repite. Se saltan las imágenes de menos de 8 KB (iconos) y de más de 30 MB, y se descartan las líneas sin letras ni números de verdad, para que una foto sin texto no llene el índice de basura.

### Interfaz

`hojea ui` arranca un servidor local y abre la página en tu navegador.

- **Carpetas (izquierda):** «Todo el índice» y las carpetas indexadas, con el número de archivos de cada una. Se despliegan para ver las subcarpetas.
- **Contenido (centro):** la ruta como migas de pan, las subcarpetas y los archivos de la carpeta elegida, y columnas (nombre, tipo, tamaño, modificado) que se ordenan con un clic. Doble clic en una carpeta entra en ella y en un archivo lo abre; `Retroceso` sube un nivel.
- **Buscador (arriba):** busca en el contenido de la carpeta elegida (con un enlace para ampliar a todo el índice) y muestra los resultados con su fragmento. Pulsa `/` para ir a él y `Esc` para borrarlo.
- **Vista previa (derecha)** y **menú de tres puntos** por archivo, como se ve arriba.
- **Ajustes (engranaje):** se guardan en tu equipo y se aplican al momento.
  - *Apariencia:* tema (como el sistema, claro u oscuro), lista cómoda o compacta y mostrar u ocultar la vista previa.
  - *Búsqueda:* resultados por búsqueda (30, 50 o 100) y corrección de erratas, que se puede apagar.
  - *Indexado:* OCR por defecto; indexar también las carpetas de programación (`node_modules`, `site-packages`, `__pycache__`), que se ignoran por defecto; cada carpeta indexada con sus archivos y si está vigilada, con **Reindexar** y **Quitar**; **Reindexar todo** y **Vaciar el índice** (ambos botones piden una segunda pulsación para confirmar). Quitar una carpeta no borra ningún archivo de tu equipo, solo la olvida el índice.
  - *Acerca de:* versión, sistema, dónde está el índice y cuánto ocupa, y los atajos de teclado.

Es solo para ti: el servidor escucha únicamente en `127.0.0.1`, exige un token distinto en cada arranque, comprueba la cabecera `Host` (contra DNS rebinding) y aplica una política CSP estricta. Solo abre archivos que están en el índice, nunca una ruta cualquiera.

### Ventana de escritorio

Hojea también funciona como aplicación de escritorio, sin abrir el navegador: es la misma interfaz dentro de una ventana propia, con el vigilante de carpetas activo mientras está abierta.

```bash
npm install
npm run desktop
```

Si tienes `ignore-scripts=true` en tu configuración de npm, el binario de Electron no se descarga solo; ejecuta una vez `node node_modules/electron/install.js`.

## Instalar y generar los instaladores

Los instaladores se construyen **en el sistema donde se van a usar**: Windows para el `.exe`, Ubuntu para el `.deb` y el AppImage. Así los módulos nativos (SQLite) quedan compilados para ese sistema.

### Windows

Necesitas [Node.js](https://nodejs.org) 22 o superior y Git.

```powershell
git clone https://github.com/mlagunav22/hojea.git
cd hojea
npm install
npm test
npm run dist:win
```

(`npm run dist` hace lo mismo.) Genera `release\Hojea Setup <versión>.exe`: un instalador NSIS sin permisos de administrador y con elección de carpeta. No está firmado, así que Windows SmartScreen avisará la primera vez: «Más información» → «Ejecutar de todas formas». Si `npm install` o `npm run dist` se quejan de módulos que no encuentran, vuelve a ejecutar `npm install`.

### Ubuntu y otras distribuciones Linux

```bash
sudo apt install -y git build-essential python3
git clone https://github.com/mlagunav22/hojea.git
cd hojea
npm install
npm test
npm run dist:linux
```

Necesitas Node.js 22 o superior (por ejemplo desde [nodejs.org](https://nodejs.org) o con `nvm`). Genera en `release/`:

- `Hojea-<versión>-linux-amd64.deb`, para Ubuntu y Debian: `sudo apt install ./release/Hojea-<versión>-linux-amd64.deb`. Queda en el menú de aplicaciones, se abre también con el comando `hojea` y se desinstala con `sudo apt remove hojea`.
- `Hojea-<versión>-linux-x86_64.AppImage`, que no instala nada: `chmod +x release/Hojea-*.AppImage` y se ejecuta con doble clic o desde la terminal. Si falla por FUSE: `sudo apt install libfuse2` (en Ubuntu 24.04, `libfuse2t64`). Este formato arranca sin el sandbox de Chromium del sistema, porque Ubuntu reciente lo bloquea para los AppImage; la ventana solo carga la página local de Hojea.

En Linux el índice se guarda en `~/.local/share/hojea/index.db`, las carpetas que se proponen indexar salen de las carpetas de usuario del sistema (`Documentos`, `Escritorio`, `Descargas`) y «Abrir» y «Mostrar en carpeta» usan `xdg-open`.

### Publicar una versión en GitHub

`docs/release-workflow.yml` es una plantilla de GitHub Actions que, al subir una etiqueta `v*` (`git tag v0.2.0 && git push --tags`), construye el instalador de Windows y los paquetes de Linux y los adjunta a una release. Cópiala a `.github/workflows/release.yml` para activarla.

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
- [x] Instalador para Windows (`npm run dist:win`)
- [x] Paquetes para Ubuntu y Linux (`npm run dist:linux`: `.deb` y AppImage)
- [x] Filtros por fecha, carpeta y tamaño
- [x] Vista previa del documento dentro de la ventana
- [x] Ventana de tres paneles tipo explorador de archivos: árbol de carpetas, lista ordenable, vista previa fija, menú de tres puntos y filtros en desplegable
- [x] Operadores de búsqueda: `OR`, `NOT` y `-palabra`
- [x] Libros `.epub` y documentos `.rtf`
- [x] Barra de progreso y botón para cancelar al indexar
- [x] Búsquedas guardadas e historial reciente
- [x] Ajustes tras el engranaje: tema, densidad, OCR, reindexar y quitar carpetas, vaciar el índice y datos de la aplicación

## Límites conocidos

- Dentro de un `.zip` solo se leen los formatos que Hojea ya entiende (sin entrar en zips anidados, con un tope de 500 archivos y 200 MB descomprimidos) y nunca se usa OCR (tampoco en sus imágenes).
- Los archivos cifrados con contraseña no se pueden leer y se anotan como error.
- Las imágenes y los PDF que son solo imágenes solo se leen con `--ocr`; la calidad depende de la nitidez, y un texto a mano o muy pequeño suele salir mal.
- De los archivos de más de 100 MB solo se guarda el nombre: no se lee su contenido.

## Licencia

MIT
