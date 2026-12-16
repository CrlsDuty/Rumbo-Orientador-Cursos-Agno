"""Carga las guías de conocimientos/ en PGVector (Supabase).

Uso:  python -m scripts.cargar_conocimiento          (reemplaza la colección)
      python -m scripts.cargar_conocimiento --probar "consulta"
"""
import sys
from collections import Counter

from app import config, db, rag


def main():
    config.comprobar()
    fragmentos = rag.cargar_carpeta(config.BASE / "conocimientos")
    por_archivo = Counter(f.metadata["fuente"] for f in fragmentos)
    for archivo, n in sorted(por_archivo.items()):
        print(f"  {archivo}: {n} fragmentos")
    largos = [len(f.page_content) for f in fragmentos]
    print(f"Total: {len(fragmentos)} fragmentos · tamaño medio {sum(largos) // len(largos)} "
          f"· máximo {max(largos)} caracteres (límite {rag.TAMANO_CHUNK}, solape {rag.SOLAPAMIENTO})")

    vs = rag.vectorstore()
    vs.delete_collection()          # recarga limpia: sin fragmentos huérfanos
    vs.create_collection()
    vs.add_documents(fragmentos, ids=[rag.id_fragmento(f) for f in fragmentos])
    db.preparar()                   # RLS y revocación también sobre las tablas de PGVector
    print("Embeddings guardados en Supabase (colección", config.COLECCION + ").")


def probar(consulta: str):
    texto, fuentes = rag.formatear_resultados(
        rag.vectorstore().similarity_search_with_score(consulta, k=rag.K_RESULTADOS))
    for f in fuentes:
        print(f"[{f['n']}] {f['fuente']} · similitud {f['similitud']}\n    {f['extracto'][:120]}…")


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--probar":
        probar(" ".join(sys.argv[2:]))
    else:
        main()
