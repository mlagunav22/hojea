"""Genera los archivos de ejemplo de las pruebas (python-docx, openpyxl, python-pptx, reportlab)."""
import pathlib
from docx import Document
from openpyxl import Workbook
from pptx import Presentation
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

out = pathlib.Path(__file__).parent

doc = Document()
doc.add_heading("Informe trimestral", 0)
doc.add_paragraph("El cliente Pepito Pérez solicitó una revisión del contrato de mantenimiento.")
doc.add_paragraph("Se acordó una reunión con Ana García el próximo lunes.")
table = doc.add_table(rows=2, cols=2)
table.cell(0, 0).text = "Responsable"
table.cell(0, 1).text = "Estado"
table.cell(1, 0).text = "Lucía Fernández"
table.cell(1, 1).text = "Pendiente"
doc.sections[0].header.paragraphs[0].text = "Confidencial Indra"
doc.sections[0].footer.paragraphs[0].text = "Pie de página interno"
doc.save(out / "informe.docx")

wb = Workbook()
ws = wb.active
ws.title = "Clientes"
ws.append(["Nombre", "Ciudad", "Importe"])
ws.append(["Pepito Gómez", "Ciudad Real", 1250.5])
ws.append(["María López", "Madrid", 987654])
second = wb.create_sheet("Facturas")
second.append(["Factura", "Concepto"])
second.append(["F-2026-0042", "Licencias Jira"])
wb.save(out / "datos.xlsx")

prs = Presentation()
slide = prs.slides.add_slide(prs.slide_layouts[1])
slide.shapes.title.text = "Plan de migración"
slide.placeholders[1].text = "Responsable: Pepito Martín"
slide.notes_slide.notes_text_frame.text = "Recordar la migración a Confluence Cloud"
prs.save(out / "presentacion.pptx")

c = canvas.Canvas(str(out / "contrato.pdf"), pagesize=A4)
c.setFont("Helvetica", 12)
c.drawString(72, 780, "Contrato de servicios")
c.drawString(72, 760, "Firmado por Pepito Ramirez en Argamasilla de Calatrava.")
c.showPage()
c.drawString(72, 780, "Anexo: condiciones de pago a treinta dias.")
c.save()

(out / "notas.txt").write_text("Lista de la compra\nPepito trae el pan y el café\n", encoding="utf-8")
(out / "antiguo.txt").write_bytes("Reunión con Pepito Núñez\n".encode("latin-1"))
(out / "pagina.html").write_text(
    "<html><head><style>p{color:red}</style></head><body><p>Hola Pepito &amp; compañía</p>"
    "<script>var oculto='nadie';</script></body></html>",
    encoding="utf-8",
)

import shutil
import subprocess

if shutil.which("soffice"):
    subprocess.run(
        ["soffice", "--headless", "--convert-to", "odt", "--outdir", str(out), str(out / "informe.docx")],
        check=True,
        capture_output=True,
    )

# PDF escaneado: solo contiene una imagen con texto (no hay capa de texto), para probar el OCR.
from PIL import Image, ImageDraw, ImageFont

font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 44)
page = Image.new("L", (1240, 1754), 255)
draw = ImageDraw.Draw(page)
for i, line in enumerate([
    "Factura emitida a Pepito Ramirez",
    "por servicios de consultoria",
    "en Ciudad Real el 12 de marzo.",
]):
    draw.text((100, 200 + i * 90), line, fill=0, font=font)
scan = out / "escaneado-tmp.png"
page.save(scan)
pdf = canvas.Canvas(str(out / "escaneado.pdf"), pagesize=A4)
pdf.drawImage(str(scan), 0, 0, width=A4[0], height=A4[1])
pdf.save()
scan.unlink()

# Imágenes para probar el OCR: una captura de pantalla, la foto de un cartel (JPG y WebP) y una imagen sin texto.
import random

sans = lambda size: ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", size)
shot = Image.new("RGB", (1280, 720), (30, 32, 40))
draw = ImageDraw.Draw(shot)
draw.rectangle((0, 0, 1280, 60), fill=(60, 64, 80))
draw.text((24, 14), "Terminal - soporte", fill=(230, 230, 230), font=sans(28))
for i, line in enumerate([
    "Incidencia resuelta para Pepito Ramirez",
    "Migracion de Confluence completada",
    "Jira 11 validado en Ciudad Real",
]):
    draw.text((60, 140 + i * 80), line, fill=(235, 235, 235), font=sans(40))
shot.save(out / "captura.png")
sign = Image.new("RGB", (1000, 600), (200, 190, 170))
draw = ImageDraw.Draw(sign)
draw.text((80, 200), "Almacen de Calatrava", fill=(20, 20, 20), font=sans(64))
draw.text((80, 330), "Abierto de lunes a viernes", fill=(20, 20, 20), font=sans(44))
sign.save(out / "cartel.jpg", quality=85)
sign.save(out / "rotulo.webp")
random.seed(3)
blank = Image.new("RGB", (800, 500))
pixels = blank.load()
for x in range(800):
    for y in range(500):
        pixels[x, y] = (int(x / 800 * 255), int(y / 500 * 255), (x * y) % 255)
blank.save(out / "paisaje.png")

# Los demás ejemplos se generan aparte:
# - informe-antiguo.doc, datos-antiguo.xls, presentacion-antiguo.ppt, datos.ods y presentacion.odp:
#   soffice --headless --convert-to <doc|xls|ppt|ods|odp> informe.docx / datos.xlsx / presentacion.pptx
# - correo.msg: node test/fixtures/make-msg.mjs
# - correo.eml y archivos.zip: a mano (un correo MIME con adjunto; un zip con un docx, un txt, una imagen,
#   un zip anidado y una ruta con "../" para comprobar que no se sale de la carpeta temporal).

# libro.epub y nota.rtf (solo biblioteca estándar): un libro con los capítulos fuera de orden en el zip
# para comprobar que se lee el orden del spine, y un RTF con tildes, Unicode, tabla y destinos ocultos.
import zipfile

CONTAINER = (
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
    '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
)
OPF = (
    '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
    '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>La casa del faro</dc:title>'
    "<dc:creator>Ana Ruiz</dc:creator></metadata><manifest>"
    '<item id="c1" href="Text/uno.xhtml" media-type="application/xhtml+xml"/>'
    '<item id="c2" href="Text/dos.xhtml" media-type="application/xhtml+xml"/>'
    '<item id="c3" href="Text/cap%20tres.xhtml" media-type="application/xhtml+xml"/>'
    '<item id="css" href="style.css" media-type="text/css"/></manifest>'
    '<spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>'
)


def chapter(title, body):
    return (
        '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head>'
        f"<title>Cabecera oculta {title}</title></head><body><h1>{title}</h1>{body}</body></html>"
    )


with zipfile.ZipFile(out / "libro.epub", "w") as epub:
    epub.writestr("mimetype", "application/epub+zip", compress_type=zipfile.ZIP_STORED)
    epub.writestr("META-INF/container.xml", CONTAINER, compress_type=zipfile.ZIP_DEFLATED)
    epub.writestr("OEBPS/content.opf", OPF, compress_type=zipfile.ZIP_DEFLATED)
    # Orden alfabético distinto al de lectura: dos, uno, cap tres.
    epub.writestr("OEBPS/Text/dos.xhtml", chapter("Capítulo dos", "<p>El farero Saturnino encendi&#243; la luz.</p>"), compress_type=zipfile.ZIP_DEFLATED)
    epub.writestr("OEBPS/Text/uno.xhtml", chapter("Capítulo uno", "<p>Llegaron a Ciudad Real en tren.</p><p>Todo empez&#243; aquel invierno.</p>"), compress_type=zipfile.ZIP_DEFLATED)
    epub.writestr("OEBPS/Text/cap tres.xhtml", chapter("Capítulo tres", "<p>Y la tormenta lo cambi&#243; todo.</p>"), compress_type=zipfile.ZIP_DEFLATED)
    epub.writestr("OEBPS/style.css", "p { color: red }", compress_type=zipfile.ZIP_DEFLATED)

RTF = (
    "{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Arial;}}{\\colortbl;\\red255\\green0\\blue0;}"
    "{\\info{\\title Titulo secreto}}{\\*\\generator Escritor oculto;}\r\n"
    "\\pard Informe de Adelaida Mar\\'edn: Pepito P\\'e9rez gan\\'f3 \\u8364? 500 en Ciudad Real.\\par\r\n"
    "Una l\\'ednea con {\\b negrita} y una \\u241?andu\\par\r\n"
    "\\trowd\\cellx3000\\cellx6000\\pard\\intbl Producto\\cell Cantidad\\cell\\row\r\n"
    "\\trowd\\cellx3000\\cellx6000\\pard\\intbl Licencias\\cell 42\\cell\\row\r\n"
    "\\pard Texto final del documento.\\par}"
)
(out / "nota.rtf").write_bytes(RTF.encode("latin-1"))
