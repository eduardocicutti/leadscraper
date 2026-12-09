import base64
import binascii
import re
import zipfile
from io import BytesIO

from defusedxml.ElementTree import fromstring
from defusedxml.common import DefusedXmlException
from fastapi import HTTPException
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from xml.etree.ElementTree import ParseError

LIMITE_BYTES = 8 * 1024 * 1024
TIPO_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def validarArquivo(nome: str, codificado: str) -> tuple[str, bytes]:
    try:
        conteudo = base64.b64decode(codificado, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(422, "O conteúdo do arquivo é inválido.")
    if not conteudo or len(conteudo) > LIMITE_BYTES:
        raise HTTPException(413, "Escolha um arquivo de até 8 MB.")
    if re.search(r'[/\\:\x00-\x1f\x7f]', nome):
        raise HTTPException(422, "O nome do arquivo é inválido.")
    extensao = nome.lower().rsplit(".", 1)[-1]
    try:
        if extensao == "pdf" and conteudo.startswith(b"%PDF-") and b"%%EOF" in conteudo[-1024:]:
            leitor = PdfReader(BytesIO(conteudo), strict=True)
            if not leitor.is_encrypted and leitor.trailer["/Root"].get("/Pages"):
                return "application/pdf", conteudo
        if extensao == "docx":
            with zipfile.ZipFile(BytesIO(conteudo)) as pacote:
                partes = pacote.infolist()
                if len(partes) > 4096 or sum(p.file_size for p in partes) > 64 * 1024 * 1024:
                    raise HTTPException(422, "O documento excede o limite de conteúdo descompactado.")
                if len(partes) != len(set(p.filename for p in partes)):
                    raise ValueError("Partes duplicadas")
                tipos = fromstring(pacote.read("[Content_Types].xml"))
                relacoes = fromstring(pacote.read("_rels/.rels"))
                principal = any(r.get("Type","").endswith("/officeDocument") and r.get("Target","").lstrip("/") == "word/document.xml" for r in relacoes)
                valido = any(p.get("PartName")=="/word/document.xml" and p.get("ContentType")==TIPO_DOCX+".main+xml" for p in tipos)
                if principal and valido and fromstring(pacote.read("word/document.xml")).tag == "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}document":
                    return TIPO_DOCX, conteudo
    except (ValueError, KeyError, PdfReadError, ParseError, DefusedXmlException, zipfile.BadZipFile, RuntimeError, OSError, NotImplementedError):
        pass
    raise HTTPException(422, "Selecione um PDF sem senha ou um DOCX válido.")
