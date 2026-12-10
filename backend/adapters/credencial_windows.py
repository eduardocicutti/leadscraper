import ctypes
import os
from ctypes import wintypes


class Bloco(ctypes.Structure):
    _fields_ = [("tamanho", wintypes.DWORD), ("dados", ctypes.POINTER(ctypes.c_ubyte))]


def transformarCredencial(dados: bytes, proteger: bool) -> bytes:
    if os.name != "nt":
        raise OSError("O pareamento requer o Windows.")
    biblioteca = ctypes.WinDLL("crypt32", use_last_error=True)
    memoria = ctypes.WinDLL("kernel32", use_last_error=True)
    memoria.LocalFree.argtypes = [ctypes.c_void_p]
    memoria.LocalFree.restype = ctypes.c_void_p
    buffer = (ctypes.c_ubyte * len(dados)).from_buffer_copy(dados)
    entrada = Bloco(len(dados), buffer)
    saida = Bloco()
    funcao = biblioteca.CryptProtectData if proteger else biblioteca.CryptUnprotectData
    if not funcao(ctypes.byref(entrada), None, None, None, None, 1, ctypes.byref(saida)):
        raise OSError("O Windows não conseguiu acessar a credencial deste usuário.")
    try:
        return ctypes.string_at(saida.dados, saida.tamanho)
    finally:
        memoria.LocalFree(saida.dados)
