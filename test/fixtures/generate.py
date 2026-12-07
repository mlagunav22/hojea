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

# Los demás ejemplos se generan aparte:
# - informe-antiguo.doc, datos-antiguo.xls, presentacion-antiguo.ppt, datos.ods y presentacion.odp:
#   soffice --headless --convert-to <doc|xls|ppt|ods|odp> informe.docx / datos.xlsx / presentacion.pptx
# - correo.msg: node test/fixtures/make-msg.mjs
# - correo.eml y archivos.zip: a mano (un correo MIME con adjunto; un zip con un docx, un txt, una imagen,
#   un zip anidado y una ruta con "../" para comprobar que no se sale de la carpeta temporal).
