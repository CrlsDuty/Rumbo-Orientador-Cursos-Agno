"""Ejecuta este archivo después de guardar la clave y antes de iniciar el agente."""
from configuracion import BASE, comprobar_clave
from conocimiento import crear_conocimiento
from agno.knowledge.content import ContentStatus


def main():
    comprobar_clave()
    conocimiento = crear_conocimiento()
    for archivo in sorted((BASE / "conocimientos").glob("*.md")):
        print(f"Cargando: {archivo.name}")
        conocimiento.insert(
            name=archivo.stem,
            text_content=archivo.read_text(encoding="utf-8"),
            metadata={"archivo": archivo.name, "tipo": "guia_interna"},
            skip_if_exists=True,
        )
        contenidos, _ = conocimiento.get_content(
            limit=100, sort_by="updated_at", sort_order="desc"
        )
        registro = next((c for c in contenidos if c.name == archivo.stem), None)
        if registro is None or registro.status != ContentStatus.COMPLETED:
            raise SystemExit(
                f"No se completó la carga de {archivo.name}. "
                "Revisa los errores, la clave y la cuota de embeddings antes de continuar."
            )
    print("Base de conocimientos cargada correctamente.")


if __name__ == "__main__":
    main()
